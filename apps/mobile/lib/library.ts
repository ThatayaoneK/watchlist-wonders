import { limit, onSnapshot, orderBy, query, where, type DocumentData } from "firebase/firestore";
import { normalizeBookmark } from "@watchmarks/shared/bookmarkNormalizer";
import { buildBookmarkPatch } from "@watchmarks/shared/bookmarkPatch";
import { parseCaptureRecord, type CaptureRecord } from "@watchmarks/shared/capture";
import type { Bookmark, BookmarkCollection } from "@watchmarks/shared/database";
import { cleanCollectionName } from "@watchmarks/shared/library";
import { buildLifecycleUpdate } from "@watchmarks/shared/lifecycle";
import { parseSourcePost, POST_RECORD, type SourcePost } from "@watchmarks/shared/posts";
import { change, mine, newId, uid, watch, type Watcher } from "./sync";

export interface StoredBookmark { bookmark: Bookmark; stored: DocumentData }

export function watchBookmarks(onItems: (items: StoredBookmark[]) => void, onLive: Watcher["onLive"], onError: () => void): () => void {
  return watch("bookmarks", mine("bookmarks"), { onDocs: (docs) => onItems([...docs].map(([id, stored]) => ({ stored, bookmark: normalizeBookmark(id, stored) }))), onLive, onError });
}

export function watchCollections(onItems: (items: BookmarkCollection[]) => void, onError: () => void): () => void {
  return watch("bookmarkCollections", query(mine("bookmarkCollections"), orderBy("created_at", "asc")), { onDocs: (docs) => onItems([...docs].map(([id, stored]) => ({ ...stored, id } as BookmarkCollection))), onError });
}

/** The posts behind the saved titles, newest first. */
export function watchPosts(onItems: (items: SourcePost[]) => void, onError: () => void): () => void {
  return watch("posts", query(mine("captures"), where("record", "==", POST_RECORD)), {
    onDocs: (docs) => onItems([...docs].flatMap(([id, stored]) => parseSourcePost(id, stored) ?? []).sort((a, b) => (b.capturedAt?.getTime() ?? 0) - (a.capturedAt?.getTime() ?? 0))), onError,
  });
}

export function watchCaptures(onItems: (items: CaptureRecord[], live: boolean) => void, onError: () => void): () => void {
  return onSnapshot(query(mine("captures"), orderBy("createdAt", "desc"), limit(100)), { includeMetadataChanges: true }, (snapshot) => {
    onItems(snapshot.docs.flatMap((item) => parseCaptureRecord(item.id, item.data()) ?? []), !snapshot.metadata.fromCache);
  }, onError);
}

export async function updateBookmark({ bookmark, stored }: StoredBookmark, updates: Partial<Bookmark>): Promise<void> {
  await change("bookmarks", bookmark.id, "update", buildBookmarkPatch(stored, updates));
}
export const updateStatus = (item: StoredBookmark, status: Bookmark["status"], scheduledAt?: Date): Promise<void> =>
  updateBookmark(item, { ...buildLifecycleUpdate(item.bookmark, status, new Date()), ...(scheduledAt ? { scheduled_at: scheduledAt.toISOString() } : {}) });
export const deleteBookmark = (id: string): Promise<void> => change("bookmarks", id, "delete");

function freeName(raw: string, existing: BookmarkCollection[], exceptId?: string): string {
  const name = cleanCollectionName(raw);
  if (existing.some((item) => item.id !== exceptId && item.name.toLowerCase() === name.toLowerCase())) throw new Error(`You already have a collection called "${name}".`);
  return name;
}
/** Gives the id at once, because the server may only hear of it later. */
export async function createCollection(raw: string, existing: BookmarkCollection[]): Promise<string> {
  const now = new Date().toISOString();
  const name = freeName(raw, existing);
  const id = newId("bookmarkCollections");
  change("bookmarkCollections", id, "set", { user_id: uid(), name, created_at: now, updated_at: now }).catch((error) => console.warn("The collection could not be saved", error));
  return id;
}
export async function renameCollection(id: string, raw: string, existing: BookmarkCollection[]): Promise<void> {
  await change("bookmarkCollections", id, "update", { name: freeName(raw, existing, id), updated_at: new Date().toISOString() });
}
/** Its items stay in the library; the server takes the id off them. */
export const deleteCollection = (id: string): Promise<void> => change("bookmarkCollections", id, "delete");
