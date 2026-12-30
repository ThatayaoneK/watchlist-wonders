// Shares into the installed app the way other apps do, then checks what reached the backend.
// Needs: scripts/start-test-backend.sh, one running Android emulator, and a test build of the app.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const APP = "com.watchmarks.app";
const OUT = process.env.SHARE_TEST_OUTPUT ?? "share-test";
const EMAIL = `share${Date.now()}@example.com`;
const PASSWORD = "testing123";
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 32e6 });
const shell = (command) => adb("shell", command);
const quote = (value) => `'${value.replace(/'/g, "'\\''")}'`;
const share = ({ text, subject }) => shell(
  `am start -a android.intent.action.SEND -t text/plain ${text === undefined ? "" : `--es android.intent.extra.TEXT ${quote(text)}`} ${subject ? `--es android.intent.extra.SUBJECT ${quote(subject)}` : ""} -n ${APP}/.MainActivity`);
const open = () => shell(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${APP}/.MainActivity`);

async function until(what, check, seconds = 40) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try { last = await check(); if (last) return last; } catch (error) { last = error; }
    await sleep(700);
  }
  throw new Error(`Timed out waiting for: ${what}. Last: ${last instanceof Error ? last.message : JSON.stringify(last)}`);
}

function screen() {
  shell("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1");
  return [...shell("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map(([node]) => {
    const value = (name) => node.match(new RegExp(` ${name}="([^"]*)"`))?.[1].replace(/&#10;/g, " ").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&") ?? "";
    const [x1, y1, x2, y2] = (value("bounds").match(/\d+/g) ?? [0, 0, 0, 0]).map(Number);
    return { text: `${value("text")} ${value("content-desc")} ${value("hint")}`, x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
  });
}
/**
 * What is on screen. On a slow test machine another app, such as the home screen, can stop responding and
 * its system dialog then covers Watchmarks. That dialog is closed. One about Watchmarks is a real failure.
 */
function nodes() {
  const found = screen();
  const dialog = found.find((node) => node.text.includes("isn't responding"));
  if (!dialog) return found;
  if (dialog.text.includes("Watchmarks")) throw new Error("Watchmarks isn't responding");
  const wait = found.find((node) => node.text.trim() === "Wait");
  if (wait) { console.log(`  closed: ${dialog.text.trim()}`); shell(`input tap ${wait.x} ${wait.y}`); }
  return [];
}
const see = (words, seconds) => until(`"${words}" on screen`, () => nodes().find((node) => node.text.includes(words)), seconds);
const tap = async (words) => { const node = await see(words); shell(`input tap ${node.x} ${node.y}`); await sleep(600); };

const documents = "http://127.0.0.1:8080/v1/projects/demo-watchmarks/databases/(default)/documents";
async function list(path) {
  const response = await fetch(`${documents}/${path}?pageSize=100`, { headers: { Authorization: "Bearer owner" } });
  return ((await response.json()).documents ?? []).map((item) => ({ id: item.name.split("/").pop(), ...item.fields }));
}
let uid;
const captures = () => list(`users/${uid}/captures`);
const captured = (url) => async () => (await captures()).filter((item) => item.raw.mapValue.fields.url?.stringValue === url);
/** Resolves with the finished captures of one address. */
const finished = (url, count = 1) => until(`${count} finished capture(s) of ${url}`, async () => {
  const found = (await captured(url)()).filter((item) => item.status.stringValue !== "processing");
  return found.length >= count && found;
});

/** Prints what the phone showed and logged, so a failure can be understood from the job log alone. */
function explain() {
  const attempt = (what, run) => { try { console.log(`  ${what}: ${run()}`); } catch (error) { console.log(`  ${what}: ${error.message}`); } };
  attempt("focus", () => shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'").trim());
  attempt("process", () => shell(`pidof ${APP} || echo not running`).trim());
  attempt("screen", () => screen().map((node) => node.text.trim()).filter(Boolean).slice(0, 40).join(" | "));
  attempt("crashes", () => adb("logcat", "-b", "crash", "-d", "-v", "brief").split("\n").slice(-120).join("\n"));
  attempt("why it last stopped", () => shell(`dumpsys activity exit-info ${APP} | head -40`).trim());
  attempt("starts", () => shell("logcat -d -b events,system -v brief | grep -E 'com.watchmarks.app' | head -40"));
  attempt("log", () => adb("logcat", "-d", "-v", "brief").split("\n").filter((line) => !/^[DI]\/(AndroidRuntime|Gms)/.test(line) && /ReactNative|AndroidRuntime|hermes|Expo|unknown:|DEBUG|shareinbox/i.test(line)).slice(-60).join("\n"));
}

const results = [];
async function step(name, run) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  try {
    await run();
    results.push(`PASS  ${name}`);
  } catch (error) {
    results.push(`FAIL  ${name}: ${error.message}`);
    process.exitCode = 1;
    explain();
  }
  console.log(results.at(-1));
  writeFileSync(`${OUT}/${String(results.length).padStart(2, "0")}-${slug}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 32e6 }));
}
const online = (on) => { shell(`svc wifi ${on ? "enable" : "disable"}`); shell(`svc data ${on ? "enable" : "disable"}`); };

const account = await (await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, returnSecureToken: true }),
})).json();
uid = account.localId;
assert.ok(uid, "The test account was not created");
// What a library from the first versions can hold. The app must open with it.
for (const [id, fields] of Object.entries({
  "old-unknown-site": { title: "Old reel", provider: "unknown", type: "clip", enriched: false },
  "old-other-site": { title: "Old series", provider: "disneyplus", type: "series", status: "scheduled" },
  "old-link": { title: "Heat (1995) Official Trailer", provider: "generic", type: "video", source_url: "https://watchmarks.invalid/old-link", enriched: false },
  "old-bare": { title: "", provider: "" },
})) {
  const response = await fetch(`${documents}/users/${uid}/bookmarks?documentId=${id}`, {
    method: "POST", headers: { Authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries({ user_id: uid, created_at: "2026-01-15T10:00:00.000Z", ...fields })
      .map(([key, value]) => [key, typeof value === "boolean" ? { booleanValue: value } : { stringValue: value }])) }),
  });
  assert.ok(response.ok, `Could not add the old item ${id}: ${response.status}`);
}
shell("input keyevent KEYCODE_HOME");
await until("the home screen to settle", () => nodes().length > 0, 120);
adb("logcat", "-b", "all", "-c");
const at = (path) => `https://watchmarks.invalid/${path}`;

await step("Android offers Watchmarks for shared text", () => {
  assert.match(shell("cmd package query-activities --brief -a android.intent.action.SEND -t text/plain"), new RegExp(APP.replaceAll(".", "\\.")));
});
await step("A share that starts the app while signed out is kept", async () => {
  shell(`am force-stop ${APP}`);
  console.log(share({ text: at("signed-out"), subject: "Arrival (2016) trailer" }).trim());
  await see("Sign in to finish saving the item you shared", 90);
});
await step("A share while the sign-in screen is open is kept too", async () => {
  share({ text: at("signed-out-again") });
  await see("Sign in to finish saving the 2 items you shared");
});
// The emulator has no Google Play services, so this covers the failure only. A real sign-in needs a phone.
await step("Google sign-in without Google Play services explains itself", async () => {
  await tap("Continue with Google");
  await see("Google sign-in isn't available on this phone");
  await see("Sign in to finish saving the 2 items you shared");
});
// Every later step needs the app on screen, so there is nothing to learn from running them.
if (process.exitCode) process.exit(1);
await step("Signing in saves it with its title", async () => {
  await tap("Email");
  shell(`input text ${quote(EMAIL)}`);
  await tap("Password");
  shell(`input text ${PASSWORD}`);
  shell("input keyevent 66");
  const [capture] = await finished(at("signed-out"));
  assert.equal(capture.surface.stringValue, "android_share");
  assert.equal(capture.raw.mapValue.fields.sharedTitle.stringValue, "Arrival (2016) trailer");
  assert.equal(capture.status.stringValue, "saved");
  assert.ok((await list(`users/${uid}/bookmarks`)).some((item) => item.media?.mapValue.fields.title.stringValue === "Arrival"));
  assert.equal((await finished(at("signed-out-again"))).length, 1);
  await see("Arrival");
});
await step("A share while the app is in the background is saved", async () => {
  shell("input keyevent KEYCODE_HOME");
  await sleep(1500);
  share({ text: `Look at this ${at("warm")}`, subject: "Dune (2021) official trailer" });
  const [capture] = await finished(at("warm"));
  assert.equal(capture.status.stringValue, "saved");
});
await step("Back-to-back shares are all saved", async () => {
  for (const name of ["one", "two", "three"]) share({ text: at(name) });
  for (const name of ["one", "two", "three"]) assert.equal((await finished(at(name))).length, 1);
});
await step("A share that starts the app while signed in is saved", async () => {
  shell(`am force-stop ${APP}`);
  share({ text: at("cold") });
  assert.equal((await finished(at("cold"))).length, 1);
});
await step("Sharing the same link again reports a duplicate", async () => {
  const before = (await list(`users/${uid}/bookmarks`)).length;
  share({ text: `${at("cold")}?utm_source=test` });
  await until("the duplicate", async () => (await captures()).some((item) => item.status.stringValue === "duplicate"));
  assert.equal((await list(`users/${uid}/bookmarks`)).length, before);
  await see("Already saved");
});
await step("A share without text explains itself and saves nothing", async () => {
  const before = (await captures()).length;
  share({});
  await see("nothing to save");
  assert.equal((await captures()).length, before);
  await tap("Dismiss");
});
await step("A share without a connection waits on the phone", async () => {
  online(false);
  await sleep(3000);
  share({ text: at("offline") });
  await see("It is safe on this phone", 60);
  assert.equal((await captured(at("offline"))()).length, 0);
});
await step("It is sent after the app was closed and the connection is back", async () => {
  shell(`am force-stop ${APP}`);
  online(true);
  await sleep(4000);
  open();
  assert.equal((await finished(at("offline"))).length, 1);
});
await step("Reopening the app does not repeat earlier shares", async () => {
  const before = (await captures()).length;
  shell("input keyevent KEYCODE_HOME");
  await sleep(1000);
  open();
  await sleep(6000);
  assert.equal((await captures()).length, before);
});

for (const [tab, words] of [["Collections", "New collection name"], ["History", "Everything you shared or added"], ["Settings", "Daily digest"], ["Library", "Search your library"], ["Add", "Paste a link or type a title"]]) {
  await step(`The ${tab} button opens its screen`, async () => { await tap(tab); await see(words); });
}

await step("Adding from Collections ends in the library", async () => {
  // The first Back can close only the keyboard.
  for (let tries = 0; tries < 2 && nodes().some((node) => node.text.includes("Paste a link or type a title")); tries += 1) {
    shell("input keyevent KEYCODE_BACK");
    await sleep(1500);
  }
  await tap("Collections");
  await see("New collection name");
  await tap("Add");
  await tap("Paste a link or type a title");
  shell("input text 'My%sown%sfilm'");
  shell("input keyevent 66");
  await see("Search your library");
  await until("the new item", async () => (await list(`users/${uid}/bookmarks`)).some((item) => item.media?.mapValue.fields.title.stringValue === "My own film"));
});
await step("Find missing details fills in an old link", async () => {
  await tap("Find missing details");
  await see("Checked", 60);
  await until("the old item to be filled in", async () => {
    const old = (await list(`users/${uid}/bookmarks`)).find((item) => item.id === "old-link");
    return old?.media?.mapValue.fields.genres?.arrayValue.values?.length > 0;
  });
});

writeFileSync(`${OUT}/results.txt`, `${results.join("\n")}\n`);
writeFileSync(`${OUT}/logcat.txt`, adb("logcat", "-d", "-t", "4000"));
