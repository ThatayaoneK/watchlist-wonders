// One-off: repeats the upgrade that crashed on a phone. Usage: node android-upgrade.mjs old.apk bad.apk new.apk
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [oldApk, badApk, newApk] = process.argv.slice(2);
const APP = "com.watchmarks.app", OUT = "share-test", EMAIL = `up${Date.now()}@example.com`, PASSWORD = "testing123";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64e6 });
const shell = (c) => adb("shell", c);
// The function is not deployed: every call answers 404, as Google does.
createServer((_q, s) => { s.writeHead(404, { "content-type": "text/html" }); s.end("<html>404</html>"); }).listen(5001, "0.0.0.0");
const picture = readFileSync("apps/mobile/assets/icon.png");
createServer((_q, s) => { s.writeHead(200, { "content-type": "image/png" }); s.end(picture); }).listen(5002, "0.0.0.0");
let shots = 0;
const shot = (n) => writeFileSync(`${OUT}/${String(++shots).padStart(2, "0")}-${n}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64e6 }));
const nodes = () => { shell("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1"); return [...shell("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map(([n]) => {
  const v = (k) => n.match(new RegExp(` ${k}="([^"]*)"`))?.[1].replace(/&apos;/g, "'").replace(/&#10;/g, " ") ?? ""; const [a, b, c, d] = (v("bounds").match(/\d+/g) ?? [0, 0, 0, 0]).map(Number);
  return { text: `${v("text")} ${v("content-desc")} ${v("hint")}`, x: (a + c) >> 1, y: (b + d) >> 1 }; }); };
const words = () => { try { return nodes().map((n) => n.text.trim()).filter(Boolean).slice(0, 60).join(" | "); } catch (e) { return `no screen: ${e.message.slice(0, 80)}`; } };
async function see(t, s = 60) { const end = Date.now() + s * 1000; while (Date.now() < end) { try { const f = nodes(); const w = f.find((n) => n.text.trim() === "Wait"); if (w) shell(`input tap ${w.x} ${w.y}`); const n = f.find((x) => x.text.includes(t)); if (n) return n; } catch { /* again */ } await sleep(800); } throw new Error(`Never saw "${t}". Screen: ${words()}`); }
const tap = async (t) => { const n = await see(t); shell(`input tap ${n.x} ${n.y}`); await sleep(800); };
const open = () => { shell(`am force-stop ${APP}`); adb("logcat", "-b", "all", "-c"); shell(`am start -n ${APP}/.MainActivity`); };
const pid = () => shell(`pidof ${APP} || true`).trim();
const crash = () => adb("logcat", "-b", "crash", "-d", "-v", "brief").split("\n").slice(0, 45).join("\n");

const { localId: uid } = await (await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=t", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, returnSecureToken: true }) })).json();
const enc = (v) => v === null ? { nullValue: null } : typeof v === "boolean" ? { booleanValue: v } : typeof v === "number" ? { integerValue: String(v) } : typeof v === "string" ? { stringValue: v } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
async function put(id, extra) {
  const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-watchmarks/databases/(default)/documents/users/${uid}/bookmarks?documentId=${id}`, { method: "POST", headers: { Authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify({ fields: enc({ user_id: uid, title: id, provider: "instagram", type: "video", status: "backlog", created_at: "2026-05-01T10:00:00.000Z", ...extra }).mapValue.fields }) });
  if (!r.ok) throw new Error(await r.text());
}
const pic = "http://10.0.2.2:5002/a.png";
// First a library where every site is known, so a crash there has another cause.
for (let i = 0; i < 40; i++) await put(`Known ${i}`, { provider: ["instagram", "facebook", "tiktok", "youtube", "imdb", "netflix", "x", "reddit"][i % 8], type: i % 3 ? "video" : "movie", status: ["backlog", "scheduled", "watching", "done"][i % 4], poster_url: i % 5 ? pic : null, enriched: i % 2 === 0, release_year: 2026, metadata: { resolution_status: i % 2 ? "unresolved" : "matched" } });

adb("install", "-r", oldApk);
open(); await tap("Email"); shell(`input text ${EMAIL}`); await tap("Password"); shell(`input text ${PASSWORD}`); shell("input keyevent 66");
await see("Known"); console.log("OLD opened the library"); shot("old");
shell(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'https://www.instagram.com/reel/ABC123/' -n ${APP}/.MainActivity`);
await see("could not accept this one"); console.log("OLD refused the link, as on the phone"); shot("old-refused");

async function check(name, wait) {
  open(); await sleep(wait);
  const alive = pid(); const text = words();
  console.log(`${name}: ${alive && text.includes("All saved") ? "OPENS" : "DOES NOT OPEN"} (pid ${alive || "none"})\n  screen: ${text.slice(0, 700)}`);
  if (!alive || !text.includes("All saved")) console.log(crash());
  shot(name.replace(/\W+/g, "-"));
}
adb("install", "-r", badApk);
await check("BUILD 18, only known sites", 25_000);
await put("Odd site", { provider: "unknown", created_at: "2026-06-01T10:00:00.000Z" });
await check("BUILD 18, one unknown site", 25_000);
adb("install", "-r", newApk);
await check("FIXED, one unknown site", 25_000);
await see("Not saved yet"); console.log("FIXED brought the refused link back"); shot("fixed-queue");
for (const [t, w] of [["Collections", "New collection name"], ["History", "Everything you shared"], ["Settings", "Daily digest"], ["Library", "All saved"]]) { await tap(t); await see(w); console.log(`FIXED ${t} opens`); shot(t); }
await tap("Odd site"); await sleep(3000); console.log(`FIXED item page, pid ${pid() || "none"}: ${words().slice(0, 400)}`); shot("item");
process.exit(0);
