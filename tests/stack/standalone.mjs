// Checks the backend outside Firebase, against the auth, Firestore and storage emulators and made-up titles.
// firebase emulators:exec --only auth,firestore,storage --project demo-watchmarks "node tests/stack/standalone.mjs"
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(import.meta.url);
require("./fake-tmdb.cjs");
Object.assign(process.env, { GCLOUD_PROJECT: "demo-watchmarks", TMDB_API_KEY: "test", YOUTUBE_API_KEY: "test", FIREBASE_STORAGE_BUCKET: "demo-watchmarks.appspot.com" });
const { createStandaloneApp } = require("../../.firebase/backend-stage/lib/standalone.js");

const background = [];
const app = await createStandaloneApp({ runInBackground: (work) => background.push(work), retryDelaysMs: [200, 500] });
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const post = async (url, data, headers = {}) => {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data) });
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
};
const account = await post("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=t", { email: `${randomUUID()}@example.com`, password: "testing123", returnSecureToken: true });
const { idToken, localId } = account.body;
const call = (name, data) => post(`${base}/${name}`, { data }, { authorization: `Bearer ${idToken}`, origin: "https://watch-wonders.web.app" });

const admin = createRequire(new URL("../../.firebase/backend-stage/lib/standalone.js", import.meta.url));
const { getFirestore } = admin("firebase-admin/firestore");
const files = admin("firebase-admin/storage").getStorage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
const library = async () => (await getFirestore().collection(`users/${localId}/bookmarks`).get()).docs.map((item) => item.data());

const preflight = await fetch(`${base}/searchTitles`, { method: "OPTIONS", headers: { origin: "https://watch-wonders.web.app", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
assert.ok(preflight.ok && preflight.headers.get("access-control-allow-origin"), "browsers may call it");
assert.equal((await post(`${base}/searchTitles`, { data: { query: "Dune" } })).status, 401);
assert.equal((await post(`${base}/adminSystemHealth`, { data: {} })).status, 404);

const found = await call("searchTitles", { query: "Dune" });
assert.equal(found.body.result.candidates[0].title, "Dune");

const requestId = randomUUID();
const capture = { requestId, surface: "manual", clientCapturedAt: new Date().toISOString(), sharedText: "Dune (2021)", expectedOwnerId: localId };
assert.equal((await call("captureBookmark", capture)).body.result?.status, "processing");
await Promise.all(background);
const [saved] = await library();
assert.equal(saved.media.title, "Dune");
assert.equal((await call("captureBookmark", capture)).body.result.status, "saved");

// A capture that was cut off is finished by the next one.
const { enqueueCapture, setCaptureStarter } = require("../../.firebase/backend-stage/lib/capture/enqueue.js");
setCaptureStarter(() => undefined);
await enqueueCapture(localId, { requestId: randomUUID(), surface: "manual", clientCapturedAt: new Date().toISOString(), sharedText: "Heat (1995)" });
assert.equal((await library()).length, 1);
await createStandaloneApp({ runInBackground: (work) => background.push(work) });
await call("captureBookmark", { ...capture, requestId: randomUUID() });
await Promise.all(background);
assert.deepEqual((await library()).map((item) => item.media.title).sort(), ["Dune", "Heat"]);

// A screenshot is saved as an item of its own, and the picture is not kept.
const { runCaptureJob } = require("../../.firebase/backend-stage/lib/capture/captureBookmark.js");
const image = { mimeType: "image/jpeg", data: "/9j/AAAA" };
setCaptureStarter(() => undefined);
await enqueueCapture(localId, { requestId: randomUUID(), surface: "android_share", clientCapturedAt: new Date().toISOString(), image });
const [job] = (await getFirestore().collection("captureJobs").where("uid", "==", localId).where("state", "==", "queued").get()).docs;
assert.equal(job.get("request.image.data"), image.data);
assert.ok(!JSON.stringify((await getFirestore().collection(`users/${localId}/captures`).get()).docs.map((item) => item.data())).includes(image.data));
await runCaptureJob(job.ref);
assert.equal((await job.ref.get()).get("request.image"), undefined);
assert.equal((await library()).length, 3);

// A post with a list waits for a choice, and each chosen title becomes an item of its own.
setCaptureStarter(() => undefined);
const list = randomUUID();
await enqueueCapture(localId, { requestId: list, surface: "android_share", clientCapturedAt: new Date().toISOString(), sharedText: "Watch these:\n1. Arrival\n2. Dune\n3. Heat" });
await runCaptureJob((await getFirestore().collection("captureJobs").where("uid", "==", localId).where("state", "==", "queued").get()).docs[0].ref);
const shared = (await getFirestore().doc(`users/${localId}/captures/${list}`).get()).data();
assert.equal(shared.status, "needs_review");
assert.deepEqual(shared.response, { status: "processing", captureId: list });
const titlesOf = async () => (await getFirestore().doc(`users/${localId}/captures/${shared.postId}`).get()).get("titles");
assert.deepEqual((await titlesOf()).map((item) => [item.title, item.status]), [["Arrival", "pending"], ["Dune", "saved"], ["Heat", "saved"]]);
assert.deepEqual((await call("reviewPost", { postId: shared.postId, action: "save", titleIds: [(await titlesOf())[0].id] })).body.result, { ok: true, saved: 1, already: 0 });
assert.equal((await library()).length, 4);
assert.equal((await post(`${base}/reviewPost`, { data: { postId: shared.postId, action: "delete" } })).status, 401);
assert.equal((await call("readPost", { postId: shared.postId, method: "transcript", text: "1. Dune\n2. Heat" })).body.result.added, 0);

// Deleting an account leaves nothing of it, and nothing of anyone else is touched.
const db = getFirestore();
const other = "someone-else";
await Promise.all([
  db.doc(`users/${localId}/bookmarkCollections/c`).set({ name: "Films" }), db.doc(`users/${localId}/following/${other}`).set({}), db.doc(`users/${other}/followers/${localId}`).set({}),
  db.doc("publicBookmarkOwners/mine").set({ uid: localId }), db.doc("publicBookmarks/mine").set({ title: "Dune" }), db.doc("socialSenders/mine").set({ uid: localId }),
  db.doc("bookmarkMigrationBackups/mine").set({ sourcePath: `users/${localId}/bookmarks/a` }), db.doc(`feed/${localId}/items/a`).set({}),
  db.doc(`users/${other}/bookmarks/a`).set({ title: "Heat" }), db.doc("publicBookmarkOwners/theirs").set({ uid: other }), db.doc("publicBookmarks/theirs").set({ title: "Heat" }),
  db.doc("bookmarkMigrationBackups/theirs").set({ sourcePath: `users/${other}/bookmarks/a` }),
]);
assert.equal((await post(`${base}/profilePicture`, { data: {} })).status, 401);
const picture = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString("base64")}`;
assert.deepEqual((await call("profilePicture", {})).body.result, { image: null });
for (const image of ["data:image/svg+xml;base64,PHN2Zz4=", "https://example.com/me.jpg", `${picture}${"A".repeat(200_000)}`]) assert.equal((await call("profilePicture", { image })).status, 400);
await call("profilePicture", { image: picture });
assert.deepEqual((await call("profilePicture", {})).body.result, { image: picture });
await call("profilePicture", { image: null });
assert.deepEqual((await call("profilePicture", {})).body.result, { image: null });
// Left in place, so that deleting the account has to take it along.
await call("profilePicture", { image: picture });
const mine = [`avatars/${localId}/1.png`, `attachments/${localId}/a/1.pdf`];
const theirs = [`avatars/${other}/1.png`, `attachments/${other}/a/1.pdf`];
await Promise.all([...mine, ...theirs].map((path) => files.file(path).save("a file")));
assert.equal((await post(`${base}/deleteAccount`, { data: { confirm: "DELETE" } })).status, 401);
assert.equal((await call("deleteAccount", {})).status, 400);
assert.ok((await library()).length > 0);
assert.deepEqual((await call("deleteAccount", { confirm: "DELETE" })).body.result, { ok: true });
assert.deepEqual(await db.doc(`users/${localId}`).listCollections(), []);
assert.ok((await db.collection("captureJobs").where("uid", "==", localId).get()).empty);
const exists = async (path) => (await db.doc(path).get()).exists;
for (const path of [`users/${other}/followers/${localId}`, "publicBookmarkOwners/mine", "publicBookmarks/mine", "socialSenders/mine", "bookmarkMigrationBackups/mine", `feed/${localId}/items/a`, `captureQuotas/${localId}`]) assert.ok(!(await exists(path)), `${path} is left`);
for (const path of [`users/${other}/bookmarks/a`, "publicBookmarkOwners/theirs", "publicBookmarks/theirs", "bookmarkMigrationBackups/theirs"]) assert.ok(await exists(path), `${path} is gone`);
const kept = (await files.getFiles())[0].map((file) => file.name);
for (const path of mine) assert.ok(!kept.includes(path), `${path} is left`);
for (const path of theirs) assert.ok(kept.includes(path), `${path} is gone`);
const signIn = await post("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=t", { email: account.body.email, password: "testing123" });
assert.equal(signIn.status, 400, "the sign-in still works");

server.close();
console.log("The backend works outside Firebase.");
process.exit(0);
