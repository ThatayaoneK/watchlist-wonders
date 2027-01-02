export type Stored = Record<string, unknown>;
export type Docs = ReadonlyMap<string, Stored>;
export interface Edit { collection: string; id: string; kind: "set" | "update" | "delete"; data: Stored }

const TIME = "$time";

/** Firestore data as text. Times become dates again, which the rest of the app reads the same way. */
export function pack(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const date = value instanceof Date ? value : typeof (value as { toDate?: unknown }).toDate === "function" ? (value as { toDate: () => Date }).toDate() : null;
  if (date) return { [TIME]: date.getTime() };
  if (Array.isArray(value)) return value.map(pack);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pack(item)]));
}
export function unpack(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(unpack);
  const time = (value as Stored)[TIME];
  if (typeof time === "number") return new Date(time);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unpack(item)]));
}

function put(target: Stored, [key, ...rest]: string[], value: unknown): Stored {
  const inner = target[key];
  return { ...target, [key]: rest.length ? put(inner && typeof inner === "object" && !Array.isArray(inner) ? inner as Stored : {}, rest, value) : value };
}

/** What the items look like with these changes, the way Firestore would apply them. */
export function applyEdits(docs: Docs, edits: readonly Edit[]): Docs {
  const next = new Map(docs);
  for (const { id, kind, data } of edits) {
    const old = next.get(id);
    if (kind === "delete") next.delete(id);
    else if (kind === "set") next.set(id, data);
    else if (old) next.set(id, Object.entries(data).reduce((doc, [path, value]) => put(doc, path.split("."), value), old));
  }
  return next;
}

interface Storage { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void> }

/**
 * Changes that the server has not confirmed. Firestore sends them once there is a connection, but on a phone it
 * forgets them when the app is closed, so they are also kept here and sent again at the next start.
 */
export class Outbox {
  private entries: Edit[] = [];
  private listeners = new Set<(edit: Edit) => void>();
  private opened: Promise<void> | null = null;
  private sending = new Set<Promise<void>>();
  private saving: Promise<void> = Promise.resolve();

  constructor(private key: string, private storage: Storage, private write: (edit: Edit) => Promise<void>, private onCount: (count: number) => void = () => {}) {}

  /** Reads what an earlier run left and sends it, once. */
  open(): Promise<void> {
    return this.opened ??= this.storage.getItem(this.key).then((text) => unpack(JSON.parse(text ?? "[]")) as Edit[]).catch(() => []).then((left) => {
      const sent = this.entries;
      this.entries = [...left, ...sent];
      // An item that was deleted elsewhere in the meantime refuses its change, which is then dropped.
      for (const edit of left) this.send(edit).catch((error) => console.warn("A change from an earlier visit could not be saved", error));
      this.onCount(this.entries.length);
    });
  }

  pending(collection: string): Edit[] { return this.entries.filter((edit) => edit.collection === collection); }
  onEdit(listener: (edit: Edit) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  /** Settles when the server answers, which can be long after the change shows. */
  add(edit: Edit): Promise<void> {
    this.entries = [...this.entries, edit];
    this.save();
    const sent = this.send(edit);
    this.listeners.forEach((listener) => listener(edit));
    return sent;
  }

  /** Resolves once the server answered everything, also what an earlier run left. */
  async settled(): Promise<void> {
    await this.open();
    while (this.sending.size) await Promise.allSettled(this.sending);
    await this.saving;
  }

  private send(edit: Edit): Promise<void> {
    const sent = (async () => this.write(edit))().finally(() => {
      this.entries = this.entries.filter((entry) => entry !== edit);
      this.sending.delete(sent);
      this.save();
    });
    this.sending.add(sent);
    return sent;
  }

  private save(): void {
    if (this.opened) this.onCount(this.entries.length);
    // Opening comes first, so that what an earlier run left is never written over.
    this.saving = this.saving.then(() => this.open()).then(() => this.storage.setItem(this.key, JSON.stringify(pack(this.entries)))).catch((error) => console.warn("A change could not be kept on this phone", error));
  }
}
