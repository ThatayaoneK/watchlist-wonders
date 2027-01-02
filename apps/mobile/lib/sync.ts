import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";
import { collection, deleteDoc, doc, onSnapshot, setDoc, updateDoc, type DocumentData, type Query, type UpdateData } from "firebase/firestore";
import { auth, db } from "./firebase";
import { applyEdits, Outbox, pack, unpack, type Docs, type Edit, type Stored } from "./outbox";

/** Saved posts are kept on the phone too, for searching their words. Only the server changes them. */
const COLLECTIONS = ["bookmarks", "bookmarkCollections", "schedules", "posts"] as const;
type Name = (typeof COLLECTIONS)[number];
type Editable = Exclude<Name, "posts">;
const SAVE_AFTER_MS = 1_500;

export function uid(): string {
  if (!auth.currentUser) throw new Error("Sign in first.");
  return auth.currentUser.uid;
}
export const mine = (name: string) => collection(db, "users", uid(), name);

const outboxes = new Map<string, Outbox>();
let tellUnsent: (owner: string, count: number) => void = () => {};
/** Hears how many changes the server has not confirmed. */
export const onUnsent = (listener: typeof tellUnsent): void => { tellUnsent = listener; };
function outbox(owner: string): Outbox {
  let box = outboxes.get(owner);
  if (!box) {
    box = new Outbox(`unsent-changes:${owner}`, AsyncStorage, ({ collection: name, id, kind, data }) => {
      const ref = doc(db, "users", owner, name, id);
      return kind === "delete" ? deleteDoc(ref) : kind === "set" ? setDoc(ref, data) : updateDoc(ref, data as UpdateData<DocumentData>);
    }, (count) => tellUnsent(owner, count));
    outboxes.set(owner, box);
  }
  return box;
}
/** Sends what an earlier run of the app left, and resolves once the server has all of it. */
export const sendUnsent = (owner: string): Promise<void> => outbox(owner).settled();
/** Every change to the library goes through here, so that none is lost when the app closes without a connection. */
export const change = (name: Editable, id: string, kind: Edit["kind"], data: Stored = {}): Promise<void> => outbox(uid()).add({ collection: name, id, kind, data });
export const newId = (name: Editable): string => doc(mine(name)).id;

/** Whether someone's library is kept on this phone. It is, unless they turned it off. */
const keeping = new Map<string, Promise<boolean>>();
const keepKey = (owner: string) => `keep-library:${owner}`;
export function keepsCopies(owner = uid()): Promise<boolean> {
  let answer = keeping.get(owner);
  if (!answer) keeping.set(owner, answer = AsyncStorage.getItem(keepKey(owner)).then((value) => value !== "no", () => true));
  return answer;
}
/** What the server last said, so that turning it on works at once. */
const latest = new Map<string, Docs>();
export async function setKeepsCopies(keep: boolean): Promise<void> {
  const owner = uid();
  await AsyncStorage.setItem(keepKey(owner), keep ? "yes" : "no");
  keeping.set(owner, Promise.resolve(keep));
  if (!keep) return removeCopies(owner);
  for (const name of COLLECTIONS) { const docs = latest.get(`${owner}:${name}`); if (docs) saveCopy(owner, name, docs); }
}

const fileFor = (owner: string, name: Name) => new File(Paths.document, `library-${owner}-${name}.json`);
async function readCopy(owner: string, name: Name): Promise<Docs | null> {
  try {
    const file = fileFor(owner, name);
    return file.exists ? new Map(unpack(JSON.parse(await file.text())) as Array<[string, Stored]>) : null;
  } catch { return null; }
}
function saveCopy(owner: string, name: Name, docs: Docs): void {
  try { fileFor(owner, name).write(JSON.stringify(pack([...docs]))); } catch (error) { console.warn("The library could not be kept on this phone", error); }
}
/** For signing out: the next person on this phone must not find this library. */
export function removeCopies(owner: string): void {
  for (const name of COLLECTIONS) try { const file = fileFor(owner, name); if (file.exists) file.delete(); } catch (error) { console.warn("The copy on this phone could not be removed", error); }
}

/** After an account is deleted, nothing of it stays on this phone. */
export async function forgetPerson(owner: string): Promise<void> {
  removeCopies(owner);
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter((key) => key.endsWith(`:${owner}`)));
}

export interface Watcher {
  onDocs: (docs: Docs) => void;
  /** False while what is shown comes from this phone. */
  onLive?: (live: boolean) => void;
  onError: () => void;
}

/** Shows the copy on this phone at once, and the server's version as soon as it arrives. */
export function watch(name: Name, source: Query, { onDocs, onLive, onError }: Watcher): () => void {
  const owner = uid();
  const box = outbox(owner);
  let stopped = false;
  let fromServer = false;
  let copy: Docs | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsaved: Docs | null = null;
  const save = () => {
    clearTimeout(timer);
    const docs = unsaved;
    unsaved = null;
    if (docs) void keepsCopies(owner).then((keep) => { if (keep && auth.currentUser?.uid === owner) saveCopy(owner, name, docs); });
  };
  const keep = (docs: Docs) => { unsaved = docs; clearTimeout(timer); timer = setTimeout(save, SAVE_AFTER_MS); };
  const show = (docs: Docs) => { copy = docs; onDocs(docs); };

  const stopEdits = box.onEdit((edit) => {
    // Firestore shows changes itself once it knows the items.
    if (edit.collection === name && copy && !fromServer) show(applyEdits(copy, [edit]));
  });
  let stopServer = () => {};
  const listen = () => onSnapshot(source, { includeMetadataChanges: true }, (snapshot) => {
    const live = !snapshot.metadata.fromCache;
    onLive?.(live);
    // Without a connection Firestore first reports an empty library, because it has nothing of its own yet.
    if (!fromServer && !live) { if (!copy) onError(); return; }
    if (fromServer && !snapshot.docChanges().length) return;
    fromServer = true;
    const docs: Docs = new Map(snapshot.docs.map((item) => [item.id, item.data()]));
    latest.set(`${owner}:${name}`, docs);
    show(docs);
    keep(docs);
  }, onError);

  void Promise.all([keepsCopies(owner).then((keep) => (keep ? readCopy(owner, name) : null)), box.open()]).then(([saved]) => {
    if (stopped) return;
    if (saved) show(applyEdits(saved, box.pending(name)));
    stopServer = listen();
  });
  return () => { stopped = true; stopEdits(); stopServer(); save(); };
}
