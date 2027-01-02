// Saves two real links through the live backend as a temporary person, then deletes everything it made.
// FIREBASE_SERVICE_ACCOUNT and VITE_FIREBASE_API_KEY must be set. Usage: node scripts/check-live-backend.mjs <backend url>
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(new URL("../.firebase/backend-stage/package.json", import.meta.url));
const { cert, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const base = process.argv[2].replace(/\/$/, "");
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();
const uid = `backend-check-${randomUUID()}`;
let failed = 0;
const report = (good, text) => { if (!good) failed += 1; console.log(`${good ? "PASS" : "FAIL"}  ${text}`); };
const send = async (url, body, headers = {}) => {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
try {
  const health = await fetch(base).then((response) => response.json());
  report(health.ok && health.tmdb, `The backend answers and has a TMDB key (YouTube key: ${health.youtube})`);
  report(health.pictures, "It looks at pictures and videos");
  const customToken = await getAuth().createCustomToken(uid);
  const session = await send(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`, { token: customToken, returnSecureToken: true }, { referer: "https://watch-wonders.web.app/" });
  if (!session.body.idToken) throw new Error(`Sign-in failed: ${session.body.error?.message}`);
  const call = (name, data) => send(`${base}/${name}`, { data }, { authorization: `Bearer ${session.body.idToken}` });

  const search = await call("searchTitles", { query: "Inception" });
  report(search.body.result?.candidates?.some((item) => item.title === "Inception"), `Title search answers ${search.status}`);

  for (const [url, title] of [["https://www.youtube.com/watch?v=HhesaQXLuRY", "Breaking Bad"], ["https://www.imdb.com/title/tt1375666/", "Inception"],
    ["https://www.instagram.com/reel/DgyvqyJz0hF/?gwpx=test", "The Good Daughter"]]) {
    const captureId = randomUUID();
    const accepted = await call("captureBookmark", { requestId: captureId, url, surface: "web_paste", clientCapturedAt: new Date().toISOString() });
    let capture;
    for (let i = 0; i < 30 && (!capture || capture.status === "processing"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      capture = (await db.doc(`users/${uid}/captures/${captureId}`).get()).data();
    }
    const id = capture?.response?.bookmarkId;
    const item = id ? (await db.doc(`users/${uid}/bookmarks/${id}`).get()).data() : null;
    report(item?.media?.title === title && item.media.genres?.length > 0, `${url}: accepted ${accepted.status}, ${capture?.status}, "${item?.media?.title}", ${item?.media?.genres?.join("/")}, ${item?.media?.type} ${item?.media?.releaseYear} ${item?.media?.seasonNumber ?? ""}x${item?.media?.episodeNumber ?? ""}, picture ${Boolean(item?.media?.posterUrl)}`);
  }
  if (health.pictures) {
    // A poster stands in for a screenshot someone shares.
    const data = Buffer.from(await (await fetch("https://image.tmdb.org/t/p/w780/v31MsWhF9WFh7Qooq6xSBbmJxoG.jpg")).arrayBuffer()).toString("base64");
    const captureId = randomUUID();
    const started = Date.now();
    const accepted = await call("captureBookmark", { requestId: captureId, image: { mimeType: "image/jpeg", data }, surface: "android_share", clientCapturedAt: new Date().toISOString() });
    let capture;
    for (let i = 0; i < 60 && (!capture || capture.status === "processing"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      capture = (await db.doc(`users/${uid}/captures/${captureId}`).get()).data();
    }
    const id = capture?.response?.bookmarkId;
    const item = id ? (await db.doc(`users/${uid}/bookmarks/${id}`).get()).data() : null;
    const kept = (await db.collection("captureJobs").where("uid", "==", uid).get()).docs.some((job) => job.get("request.image"));
    report(item?.media?.title === "The Menu" && !kept, `A shared picture: accepted ${accepted.status}, ${capture?.status}, "${item?.media?.title}", ${Math.round((Date.now() - started) / 1000)} s, picture kept ${kept}`);
  }
  if (health.pictures) {
    // TikTok gives no caption, so the person adds a screenshot to what they saved.
    const captureId = randomUUID();
    await call("captureBookmark", { requestId: captureId, url: "https://www.tiktok.com/@netflix/video/7267981440497782058", surface: "web_paste", clientCapturedAt: new Date().toISOString() });
    let capture;
    for (let i = 0; i < 30 && (!capture || capture.status === "processing"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      capture = (await db.doc(`users/${uid}/captures/${captureId}`).get()).data();
    }
    const ref = db.doc(`users/${uid}/bookmarks/${capture?.response?.bookmarkId}`);
    const poster = (await call("searchTitles", { query: "Knives Out", year: 2019 })).body.result?.candidates?.find((item) => item.title === "Knives Out")?.posterUrl;
    const data = Buffer.from(await (await fetch(poster)).arrayBuffer()).toString("base64");
    const answer = await call("retryExtraction", { bookmarkId: ref.id, image: { mimeType: "image/jpeg", data } });
    const item = (await ref.get()).data();
    const names = [item?.media?.title, ...(answer.body.result?.candidates ?? []).map((candidate) => candidate.title)];
    report(names.includes("Knives Out") && item?.source?.platform === "tiktok", `A screenshot added to a TikTok: first ${capture?.status}, then ${answer.status} ${answer.body.result?.status ?? answer.body.error?.message}, "${item?.media?.title}", from ${item?.source?.platform}`);
  }
  // This trailer names no year, and there are several films called Dune, so the person has to choose.
  const unclear = await call("enrich", { url: "https://www.youtube.com/watch?v=n9xhJrPXop4" });
  report(unclear.body.result?.matchCandidates?.some((item) => item.title === "Dune"), `A trailer that fits several titles: ${unclear.body.result?.resolutionStatus}, ${unclear.body.result?.matchCandidates?.length} offered`);
  const old = db.doc(`users/${uid}/bookmarks/old`);
  await old.set({ user_id: uid, title: "letterboxd.com", type: "movie", provider: "letterboxd", source_url: "https://letterboxd.com/film/parasite-2019/", status: "backlog", created_at: "2026-01-15T10:00:00.000Z" });
  const retry = await call("retryExtraction", { bookmarkId: "old" });
  const filled = (await old.get()).data();
  report(filled.media?.title === "Parasite", `Find titles on an old bookmark: ${retry.status} ${retry.body.result?.status ?? retry.body.error?.message}, "${filled.media?.title}"`);
} catch (error) {
  report(false, error instanceof Error ? error.message : "unknown error");
} finally {
  const jobs = await db.collection("captureJobs").where("uid", "==", uid).get();
  await Promise.all(jobs.docs.map((job) => job.ref.delete()));
  const backups = await db.collection("bookmarkMigrationBackups").where("sourcePath", "==", `users/${uid}/bookmarks/old`).get();
  await Promise.all(backups.docs.map((item) => item.ref.delete()));
  await db.doc(`captureQuotas/${uid}`).delete();
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await getAuth().deleteUser(uid).catch(() => undefined);
}
process.exit(failed ? 1 : 0);
