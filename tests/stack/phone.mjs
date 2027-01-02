// Drives the app on one running Android emulator, for the tests in this folder and in tests/live.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const APP = "com.watchmarks.app";
const OUT = process.env.SHARE_TEST_OUTPUT ?? "share-test";
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 32e6 });
const shell = (command) => adb("shell", command);
const quote = (value) => `'${value.replace(/'/g, "'\\''")}'`;
const share = ({ text, subject }) => shell(
  `am start -a android.intent.action.SEND -t text/plain ${text === undefined ? "" : `--es android.intent.extra.TEXT ${quote(text)}`} ${subject ? `--es android.intent.extra.SUBJECT ${quote(subject)}` : ""} -n ${APP}/.MainActivity`);
/** Shares a picture that is already on the phone's shared storage, the way a gallery or the screenshot button does. */
const sharePicture = async (path) => {
  shell("content call --method scan_volume --uri content://media --arg external_primary");
  const row = await until(`${path} in the gallery`, () => shell(`content query --uri content://media/external/images/media --projection _id:_data`).split("\n").find((line) => line.trim().endsWith(path.split("/").pop())));
  const uri = `content://media/external/images/media/${row.match(/_id=(\d+)/)[1]}`;
  // A share sheet lets the receiving app read the picture. `am` can only do that for the address in the data field.
  return shell(`am start -a android.intent.action.SEND -d ${uri} -t image/png --eu android.intent.extra.STREAM ${uri} --grant-read-uri-permission -n ${APP}/.MainActivity`);
};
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
    // Android puts a text that has double quotes in it between single ones.
    const value = (name) => node.match(new RegExp(` ${name}=(["'])(.*?)\\1`))?.[2].replace(/&#10;/g, " ").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&") ?? "";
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
const hold = async (words) => { const node = await see(words); shell(`input swipe ${node.x} ${node.y} ${node.x} ${node.y} 1200`); await sleep(600); };

/** Prints what the phone showed and logged, so a failure can be understood from the job log alone. */
function explain() {
  const attempt = (what, run) => { try { console.log(`  ${what}: ${run()}`); } catch (error) { console.log(`  ${what}: ${error.message}`); } };
  attempt("focus", () => shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'").trim());
  attempt("process", () => shell(`pidof ${APP} || echo not running`).trim());
  attempt("screen", () => screen().map((node) => node.text.trim()).filter(Boolean).slice(0, 40).join(" | "));
  attempt("crashes", () => adb("logcat", "-b", "crash", "-d", "-v", "brief").split("\n").slice(-120).join("\n"));
  attempt("why it last stopped", () => shell(`dumpsys activity exit-info ${APP} | head -40`).trim());
  attempt("starts", () => shell("logcat -d -b events,system -v brief | grep -E 'com.watchmarks.app' | head -40"));
  attempt("log", () => adb("logcat", "-d", "-v", "brief").split("\n").filter((line) => !/^[DI]\/(AndroidRuntime|Gms)/.test(line) && /ReactNative|AndroidRuntime|hermes|Expo|DEBUG|shareinbox/i.test(line)).slice(-60).join("\n"));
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

export { adb, APP, hold, nodes, open, OUT, quote, results, see, share, sharePicture, shell, sleep, step, tap, until };
