import { addDoc, collection, deleteDoc, doc, getDocs, orderBy, query, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { cleanCollectionName } from "@watchmarks/shared/library";
import type { BookmarkCollection } from "@/types/database";

function getUid(): string {
  const user = auth.currentUser;
  if (!user) throw new Error("Not authenticated");
  return user.uid;
}

function collectionsCol(uid: string) {
  return collection(db, "users", uid, "bookmarkCollections");
}

async function assertNameIsFree(name: string, exceptId?: string): Promise<void> {
  const collections = await collectionService.getCollections();
  if (collections.some((item) => item.id !== exceptId && item.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`You already have a collection called "${name}".`);
  }
}

export const collectionService = {
  async getCollections(): Promise<BookmarkCollection[]> {
    const snapshot = await getDocs(query(collectionsCol(getUid()), orderBy("created_at", "asc")));
    return snapshot.docs.map((item) => ({ ...item.data(), id: item.id } as BookmarkCollection));
  },

  async createCollection(name: string): Promise<BookmarkCollection> {
    const uid = getUid();
    const cleaned = cleanCollectionName(name);
    await assertNameIsFree(cleaned);
    const now = new Date().toISOString();
    const data = { user_id: uid, name: cleaned, created_at: now, updated_at: now };
    const ref = await addDoc(collectionsCol(uid), data);
    return { id: ref.id, ...data };
  },

  async renameCollection(id: string, name: string): Promise<void> {
    const cleaned = cleanCollectionName(name);
    await assertNameIsFree(cleaned, id);
    await updateDoc(doc(collectionsCol(getUid()), id), { name: cleaned, updated_at: new Date().toISOString() });
  },

  /** Removes only the collection. Its items stay in the library; the server takes the id off them. */
  async deleteCollection(id: string): Promise<void> {
    await deleteDoc(doc(collectionsCol(getUid()), id));
  },
};
