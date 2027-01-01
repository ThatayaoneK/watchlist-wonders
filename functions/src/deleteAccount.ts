import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Query } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import * as logger from "firebase-functions/logger";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { redactError } from "./lib/logSafety";

const PAGE = 200;
const FILES_TIMEOUT_MS = 20_000;

/** Deletes everything a query finds, and what `also` names for each document. */
async function deleteAll(query: Query, also: (id: string) => string[] = () => []): Promise<void> {
  const db = getFirestore();
  for (;;) {
    const page = await query.limit(PAGE).get();
    if (page.empty) return;
    const batch = db.batch();
    page.docs.forEach((item) => { batch.delete(item.ref); also(item.id).forEach((path) => batch.delete(db.doc(path))); });
    await batch.commit();
  }
}

async function deleteFiles(uid: string): Promise<void> {
  try {
    const bucket = getStorage().bucket(process.env.FIREBASE_STORAGE_BUCKET || undefined);
    const late = new Promise<never>((_, reject) => { setTimeout(() => reject(new Error("File storage did not answer")), FILES_TIMEOUT_MS).unref(); });
    const work = Promise.all([bucket.deleteFiles({ prefix: `attachments/${uid}/` }), bucket.deleteFiles({ prefix: `avatars/${uid}/` }), bucket.file(`avatars/${uid}`).delete({ ignoreNotFound: true })]);
    await Promise.race([work, late]);
  } catch (error) {
    // A project can be without file storage. The rest must still be deleted, and someone has to look at this.
    logger.error("[deleteAccount] files were not deleted", { uid, error: redactError(error) });
  }
}

/**
 * Deletes a person's library, files and sign-in, and what else is kept about them outside their own folder.
 * The sign-in goes last, so that someone for whom a step failed can still sign in and try again.
 */
export async function deleteAccountData(uid: string): Promise<void> {
  const db = getFirestore();
  // Waiting work goes first, because it would save new items.
  await deleteAll(db.collection("captureJobs").where("uid", "==", uid));

  const ids = async (name: "followers" | "following") => (await db.collection(`users/${uid}/${name}`).select().get()).docs.map((item) => item.id);
  const [followers, following] = await Promise.all([ids("followers"), ids("following")]);
  const mirrors = [...followers.map((other) => `users/${other}/following/${uid}`), ...following.map((other) => `users/${other}/followers/${uid}`)];
  const folder = `users/${uid}/`;
  await Promise.all([
    Promise.all(mirrors.map((path) => db.doc(path).delete())),
    deleteAll(db.collection("publicBookmarkOwners").where("uid", "==", uid), (token) => [`publicBookmarks/${token}`]),
    deleteAll(db.collection("socialLinkCodes").where("uid", "==", uid)),
    deleteAll(db.collection("socialSenders").where("uid", "==", uid)),
    deleteAll(db.collection("errorReports").where("uid", "==", uid)),
    deleteAll(db.collection("resolutionEvents").where("user_id", "==", uid)),
    deleteAll(db.collection("bookmarkMigrationBackups").where("sourcePath", ">=", folder).where("sourcePath", "<", `${folder}\uf8ff`)),
    ...["captureQuotas", "digestRuns", "clientErrorRateLimits"].map((name) => db.doc(`${name}/${uid}`).delete()),
    db.recursiveDelete(db.doc(`feed/${uid}`)),
    deleteFiles(uid),
  ]);
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await getAuth().deleteUser(uid).catch((error: { code?: string }) => { if (error.code !== "auth/user-not-found") throw error; });
}

export const deleteAccount = onCall({ cors: true, timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
  // Nothing should be able to delete an account by calling this by accident.
  if ((request.data as { confirm?: unknown } | null)?.confirm !== "DELETE") throw new HttpsError("invalid-argument", "Type DELETE to confirm.");
  try {
    await deleteAccountData(request.auth.uid);
  } catch (error) {
    logger.error("[deleteAccount] failed", redactError(error));
    throw new HttpsError("unavailable", "Not everything could be deleted. Please try again.");
  }
  return { ok: true };
});
