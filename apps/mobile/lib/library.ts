import {
  addDoc, collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, updateDoc, type DocumentData, type UpdateData,
} from "firebase/firestore";
import { normalizeBookmark } from "@watchmarks/shared/bookmarkNormalizer";
import { buildBookmarkPatch } from "@watchmarks/shared/bookmarkPatch";
import { parseCaptureRecord, type CaptureRecord } from "@watchmarks/shared/capture";
import type { Bookmark, BookmarkCollection } from "@watchmarks/shared/database";
import { cleanCollectionName } from "@watchmarks/shared/library";
import { buildLifecycleUpdate } from "@watchmarks/shared/lifecycle";
import { auth, db } from "./firebase";

export interface StoredBookmark { bookmark: Bookmark; stored: DocumentData }

function uid(): string {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in first.");
  return user.uid;
}
const mine = (name: string) => collection(db, "users", uid(), name);

/** Vaulted items are only shown on the web, where the vault can be locked. */
export function watchBookmarks(onItems: (items: StoredBookmark[]) => void, onError: () => void): () => void {
  return onSnapshot(mine("bookmarks"), (snapshot) => {
    onItems(snapshot.docs.map((item) => ({ stored: item.data(), bookmark: normalizeBookmark(item.id, item.data()) })).filter((item) => !item.bookmark.is_vaulted));
  }, onError);
}

export function watchCollections(onItems: (items: BookmarkCollection[]) => void, onError: () => void): () => void {
  return onSnapshot(query(mine("bookmarkCollections"), orderBy("created_at", "asc")), (snapshot) => {
    onItems(snapshot.docs.map((item) => ({ ...item.data(), id: item.id } as BookmarkCollection)));
  }, onError);
}

export function watchCaptures(onItems: (items: CaptureRecord[]) => void, onError: () => void): () => void {
  return onSnapshot(query(mine("captures"), orderBy("createdAt", "desc"), limit(100)), (snapshot) => {
    onItems(snapshot.docs.flatMap((item) => parseCaptureRecord(item.id, item.data()) ?? []));
  }, onError);
}

export async function updateBookmark({ bookmark, stored }: StoredBookmark, updates: Partial<Bookmark>): Promise<void> {
  const patch = buildBookmarkPatch(stored, updates) as UpdateData<DocumentData>;
  await updateDoc(doc(mine("bookmarks"), bookmark.id), patch);
}
export const updateStatus = (item: StoredBookmark, status: Bookmark["status"], scheduledAt?: Date): Promise<void> =>
  updateBookmark(item, { ...buildLifecycleUpdate(item.bookmark, status, new Date()), ...(scheduledAt ? { scheduled_at: scheduledAt.toISOString() } : {}) });
export const deleteBookmark = (id: string): Promise<void> => deleteDoc(doc(mine("bookmarks"), id));

function freeName(raw: string, existing: BookmarkCollection[], exceptId?: string): string {
  const name = cleanCollectionName(raw);
  if (existing.some((item) => item.id !== exceptId && item.name.toLowerCase() === name.toLowerCase())) throw new Error(`You already have a collection called "${name}".`);
  return name;
}
export async function createCollection(raw: string, existing: BookmarkCollection[]): Promise<string> {
  const now = new Date().toISOString();
  return (await addDoc(mine("bookmarkCollections"), { user_id: uid(), name: freeName(raw, existing), created_at: now, updated_at: now })).id;
}
export async function renameCollection(id: string, raw: string, existing: BookmarkCollection[]): Promise<void> {
  await updateDoc(doc(mine("bookmarkCollections"), id), { name: freeName(raw, existing, id), updated_at: new Date().toISOString() });
}
/** Its items stay in the library; the server takes the id off them. */
export const deleteCollection = (id: string): Promise<void> => deleteDoc(doc(mine("bookmarkCollections"), id));
