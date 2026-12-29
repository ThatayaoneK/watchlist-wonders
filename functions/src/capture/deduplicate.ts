import { createHash } from "node:crypto";
import { getFirestore, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";

export function captureBookmarkId(input: {
  url: string | null;
  title: string | null;
  titleKey?: string | null;
}): string {
  if (input.titleKey) return input.titleKey.replace(/:/g, "_");
  const basis = input.url ?? input.title?.trim().toLowerCase() ?? "unresolved";
  return `capture_${createHash("sha256").update(basis).digest("hex").slice(0, 28)}`;
}

/**
 * Finds bookmarks saved before identity keys existed. New saves are protected by
 * the key documents below, which work even when two requests arrive together.
 */
export async function findExistingBookmark(uid: string, urls: string[], tmdbId?: number, mediaType?: string): Promise<string | null> {
  const bookmarks = getFirestore().collection("users").doc(uid).collection("bookmarks");
  const unique = [...new Set(urls)].slice(0, 6);
  const lookups = unique.flatMap((url) => [
    bookmarks.where("source.originalUrl", "==", url).limit(1).get(),
    bookmarks.where("source_url", "==", url).limit(1).get(),
  ]);
  if (tmdbId && (mediaType === "movie" || mediaType === "tv")) {
    const types = mediaType === "tv" ? ["series"] : ["movie", "documentary"];
    for (const type of types) {
      lookups.push(bookmarks.where("resolution.externalId", "==", String(tmdbId)).where("resolution.provider", "==", "tmdb").where("media.type", "==", type).limit(1).get());
    }
    lookups.push(bookmarks.where("metadata.tmdb_id", "==", tmdbId).where("type", "==", mediaType === "tv" ? "series" : "movie").limit(1).get());
  }
  for (const result of await Promise.all(lookups)) if (result.docs[0]) return result.docs[0].id;
  return null;
}

/** One document per known identity of a saved item: its link and its matched title. */
export function identityRef(db: Firestore, uid: string, key: string): DocumentReference {
  return db.doc(`users/${uid}/captureKeys/${createHash("sha256").update(key).digest("hex")}`);
}

/** Returns the bookmark an identity already belongs to. Keys of deleted bookmarks are free again. */
export async function readIdentityOwner(tx: Transaction, db: Firestore, uid: string, keys: string[]): Promise<string | null> {
  if (!keys.length) return null;
  const owners = (await tx.getAll(...keys.map((key) => identityRef(db, uid, key))))
    .map((snapshot) => snapshot.get("bookmarkId")).filter((id): id is string => typeof id === "string");
  if (!owners.length) return null;
  const unique = [...new Set(owners)];
  const bookmarks = await tx.getAll(...unique.map((id) => db.doc(`users/${uid}/bookmarks/${id}`)));
  return bookmarks.find((snapshot) => snapshot.exists)?.id ?? null;
}
