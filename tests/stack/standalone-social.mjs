// Sends signed Instagram and TikTok events to the backend outside Firebase, and looks for the saved titles.
// firebase emulators:exec --only auth,firestore --project demo-watchmarks "node tests/stack/standalone-social.mjs"
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
require("./fake-tmdb.cjs");
Object.assign(process.env, {
  GCLOUD_PROJECT: "demo-watchmarks", TMDB_API_KEY: "test", YOUTUBE_API_KEY: "test", APP_URL: "https://app.example",
  META_INTEGRATION_ENABLED: "true", META_APP_ID: "meta", META_APP_SECRET: "igs", META_INSTAGRAM_CONFIG_ID: "conf", META_WEBHOOK_VERIFY_TOKEN: "check-me",
  TIKTOK_INTEGRATION_ENABLED: "true", TIKTOK_APP_ID: "tt", TIKTOK_APP_SECRET: "tts",
  SOCIAL_TOKEN_KEY: Buffer.alloc(32, 3).toString("base64"), SOCIAL_OAUTH_REDIRECT_URI: "https://backend.example/socialOAuthCallback",
});
// The platforms themselves are made up here.
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { hostname } = new URL(String(url?.url ?? url));
  if (hostname !== "graph.facebook.com" && hostname !== "business-api.tiktok.com") return realFetch(url, init);
  if (init?.body) sent.push({ hostname, body: JSON.parse(init.body) });
  return Response.json(hostname === "graph.facebook.com" ? { username: "ann" } : { code: 0, data: {} });
};
const lib = "../../.firebase/backend-stage/lib/";
const { createStandaloneApp } = require(`${lib}standalone.js`);
const background = [];
const app = await createStandaloneApp({ runInBackground: (work) => background.push(work), retryDelaysMs: [200, 500] });
const settle = async () => { while (background.length) await background.shift(); };
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const { getFirestore, Timestamp } = createRequire(new URL(`${lib}standalone.js`, import.meta.url))("firebase-admin/firestore");
const { sealToken } = require(`${lib}social/tokens.js`);
const db = getFirestore();
for (const platform of ["instagram", "tiktok"]) {
  await db.doc(`socialAccounts/${platform}`).set({
    platform, accountId: "acct", username: "watchmarks", sealedToken: sealToken("token", process.env.SOCIAL_TOKEN_KEY, `${platform}:acct`),
    tokenExpiresAt: Timestamp.fromMillis(Date.now() + 90 * 86_400_000), updatedAt: Timestamp.now(),
  });
}
const account = await (await realFetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=t", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${randomUUID()}@example.com`, password: "testing123", returnSecureToken: true }),
})).json();
const call = async (name, data = {}) => (await (await realFetch(`${base}/${name}`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${account.idToken}` }, body: JSON.stringify({ data }),
})).json());
const post = async (path, body, headers) => (await realFetch(`${base}/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).status;
const instagram = (message, secret = "igs") => {
  const body = JSON.stringify({ object: "instagram", entry: [{ id: "acct", messaging: [{ sender: { id: "ann-ig" }, message: { mid: randomUUID(), ...message } }] }] });
  return post("metaWebhook", body, { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` });
};
const tiktok = (content, secret = "tts") => {
  const body = JSON.stringify({ event: "im_receive_msg", user_openid: "acct", content: JSON.stringify({ message_id: randomUUID(), conversation_id: "conv", from: "ann", from_user: { id: "ann-tt" }, ...content }) });
  const t = Math.floor(Date.now() / 1000);
  return post("tiktokWebhook", body, { "tiktok-signature": `t=${t},s=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}` });
};
const library = async () => (await db.collection(`users/${account.localId}/bookmarks`).get()).docs.map((item) => item.data());

// Meta checks the address first.
const check = (token) => realFetch(`${base}/metaWebhook?hub.mode=subscribe&hub.challenge=42&hub.verify_token=${token}`);
assert.equal(await (await check("check-me")).text(), "42");
assert.equal((await check("wrong")).status, 403);
assert.equal(await instagram({ text: "HELP" }, "wrong"), 401);
assert.equal(await tiktok({ type: "text", text: { body: "HELP" } }, "wrong"), 401);
assert.equal(background.length, 0);
assert.equal((await call("startSocialConnection", { platform: "instagram" })).error.status, "PERMISSION_DENIED");
assert.deepEqual((await call("getSocialStatus")).result.connections.map((item) => [item.platform, item.available, item.linked]), [["instagram", true, false], ["facebook", false, false], ["tiktok", true, false]]);

for (const [platform, send, save] of [
  ["instagram", (text) => instagram({ text }), () => instagram({ attachments: [{ type: "ig_reel", payload: { url: "https://lookaside.fbsbx.com/x", title: "You have to watch Dune (2021)" } }] })],
  ["tiktok", (body) => tiktok({ type: "text", text: { body } }), () => tiktok({ type: "text", text: { body: "SAVE Heat (1995)" } })],
]) {
  const code = (await call("createSocialLinkCode", { platform })).result;
  assert.equal(await send(code.message), 200);
  await settle();
  assert.equal(await save(), 200);
  await settle();
}
assert.deepEqual((await library()).map((item) => item.media.title).sort(), ["Dune", "Heat"]);
assert.ok(sent.some((item) => item.hostname === "graph.facebook.com" && item.body.message.text.startsWith("Saved to Watchmarks.")));
assert.ok(sent.some((item) => item.hostname === "business-api.tiktok.com" && item.body.text?.body.startsWith("Saved to Watchmarks.")));
assert.ok((await call("getSocialStatus")).result.connections.filter((item) => item.available).every((item) => item.linked && item.linkedUsername === "ann"));

assert.equal((await realFetch(`${base}/keepSocialConnected`)).status, 200);
server.close();
console.log("Instagram and TikTok messages are saved outside Firebase.");
process.exit(0);
