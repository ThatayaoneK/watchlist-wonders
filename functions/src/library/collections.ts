import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { onDocumentDeleted } from "firebase-functions/v2/firestore";

/** Takes a deleted collection off every item that was in it. The items stay saved. */
export async function removeCollectionFromBookmarks(uid: string, collectionId: string): Promise<number> {
  const db = getFirestore();
  const bookmarks = db.collection(`users/${uid}/bookmarks`);
  let changed = 0;
  for (const [field, update] of [
    ["library.collectionIds", () => ({ updatedAt: Timestamp.now() })],
    ["collection_ids", () => ({ updated_at: new Date().toISOString() })],
  ] as const) {
    for (;;) {
      const page = await bookmarks.where(field, "array-contains", collectionId).limit(200).get();
      if (page.empty) break;
      const batch = db.batch();
      page.docs.forEach((item) => batch.update(item.ref, { [field]: FieldValue.arrayRemove(collectionId), ...update() }));
      await batch.commit();
      changed += page.size;
    }
  }
  return changed;
}

export const onCollectionDeleted = onDocumentDeleted(
  { document: "users/{uid}/bookmarkCollections/{collectionId}", retry: true, timeoutSeconds: 120 },
  async (event) => { await removeCollectionFromBookmarks(event.params.uid, event.params.collectionId); },
);
