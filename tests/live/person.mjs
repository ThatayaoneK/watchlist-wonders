// A temporary person in the live project. Everything they made is deleted at the end.
// Needs FIREBASE_SERVICE_ACCOUNT and the installed .firebase/backend-stage.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(new URL("../../.firebase/backend-stage/package.json", import.meta.url));
const { cert, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();

export async function temporaryPerson(run) {
  const person = { uid: `live-check-${randomUUID()}`, email: `live-check-${randomUUID()}@example.com`, password: randomUUID().replaceAll("-", "") };
  const { uid } = person;
  const bookmarks = db.collection(`users/${uid}/bookmarks`);
  await getAuth().createUser(person);
  try {
    // Saved long ago, with nothing but its link.
    await bookmarks.doc("old").set({
      user_id: uid, title: "letterboxd.com", type: "movie", provider: "letterboxd", source_url: "https://letterboxd.com/film/parasite-2019/",
      status: "backlog", created_at: "2026-01-15T10:00:00.000Z", updated_at: "2026-01-15T10:00:00.000Z",
    });
    await run({ ...person, library: async () => (await bookmarks.get()).docs.map((item) => ({ id: item.id, ...item.data() })), picture: async () => (await db.doc(`users/${uid}/pictures/profile`).get()).exists, exists: () => getAuth().getUser(uid).then(() => true, () => false) });
  } finally {
    for (const [name, field, value] of [["captureJobs", "uid", uid], ["bookmarkMigrationBackups", "sourcePath", bookmarks.doc("old").path]]) {
      await Promise.all((await db.collection(name).where(field, "==", value).get()).docs.map((item) => item.ref.delete()));
    }
    await db.doc(`captureQuotas/${uid}`).delete();
    await db.recursiveDelete(db.doc(`users/${uid}`));
    // The website check deletes the account itself.
    await getAuth().deleteUser(uid).catch((error) => { if (error.code !== "auth/user-not-found") throw error; });
  }
}

export const withDetails = (items, title) => items.some((item) => item.media?.title === title && item.media.genres?.length > 0);
