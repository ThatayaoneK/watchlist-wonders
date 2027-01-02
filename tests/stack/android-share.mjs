// Shares into the installed app the way other apps do, then checks what reached the backend.
// Needs: scripts/start-test-backend.sh, one running Android emulator, and a test build of the app.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { adb, APP, hold, nodes, open, OUT, quote, results, see, share, sharePicture, shell, sleep, step, tap, until } from "./phone.mjs";

const EMAIL = `share${Date.now()}@example.com`;
const PASSWORD = "testing123";

const documents = "http://127.0.0.1:8080/v1/projects/demo-watchmarks/databases/(default)/documents";
async function list(path) {
  const response = await fetch(`${documents}/${path}?pageSize=100`, { headers: { Authorization: "Bearer owner" } });
  return ((await response.json()).documents ?? []).map((item) => ({ id: item.name.split("/").pop(), ...item.fields }));
}
let uid;
// What a post said is kept in the same place. Only the shares themselves are counted.
const captures = async () => (await list(`users/${uid}/captures`)).filter((item) => item.record?.stringValue !== "post");
const captured = (url) => async () => (await captures()).filter((item) => item.raw.mapValue.fields.url?.stringValue === url);
/** Resolves with the finished captures of one address. */
const finished = (url, count = 1) => until(`${count} finished capture(s) of ${url}`, async () => {
  const found = (await captured(url)()).filter((item) => item.status.stringValue !== "processing");
  return found.length >= count && found;
});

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
await step("A shared screenshot reaches the server with its picture and becomes an item", async () => {
  assert.match(shell("cmd package query-activities --brief -a android.intent.action.SEND -t image/png"), new RegExp(APP.replaceAll(".", "\\.")));
  const [captures0, items0] = [(await captures()).length, (await list(`users/${uid}/bookmarks`)).length];
  shell("mkdir -p /sdcard/Pictures && screencap -p /sdcard/Pictures/watchmarks-test.png");
  console.log((await sharePicture("/sdcard/Pictures/watchmarks-test.png")).trim());
  // No model answers in this test, so the picture is saved without a title.
  await until("the screenshot in the library", async () => (await list(`users/${uid}/bookmarks`)).length === items0 + 1, 60);
  assert.equal((await captures()).length, captures0 + 1);
  await until("the picture to be deleted from the phone", () => shell(`su 0 ls -a /data/data/${APP}/files/shared-images`).trim().split(/\s+/).join() === ".,..");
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
await step("A bookmark added without a connection says it will be saved later, and is, without reopening the app", async () => {
  await tap("Add");
  await tap("Paste a link or type a title");
  online(false);
  await see("You're offline", 60);
  const before = (await captures()).length;
  shell("input text 'Offline%sfilm'");
  shell("input keyevent 66");
  await see("Your bookmark will be saved when you're online");
  await see("Don't save Offline film");
  assert.equal((await captures()).length, before);
  online(true);
  await until("the item", async () => (await list(`users/${uid}/bookmarks`)).some((item) => item.media?.mapValue.fields.title.stringValue === "Offline film"), 90);
});
const NAMESPACE = "androidx.work.systemjobscheduler";
/** What the app asked Android to run later. */
const jobs = () => shell("dumpsys jobscheduler").split("\n").filter((line) => /^\s*JOB /.test(line) && line.includes(`${APP}/androidx.work`));
await step("What waits is sent while the app is closed", async () => {
  online(false);
  await sleep(3_000);
  share({ text: at("closed") });
  await see("It is safe on this phone", 60);
  shell("input keyevent KEYCODE_HOME");
  const job = await until("the job", () => jobs()[0]);
  console.log(`  ${job.trim()}`);
  await sleep(3_000);
  // What Android does when it needs the memory. Force-stopping would also cancel the job.
  shell(`su 0 kill -9 $(pidof ${APP})`);
  await until("the app to be gone", () => !shell(`pidof ${APP} || true`).trim());
  assert.equal((await captured(at("closed"))()).length, 0);
  online(true);
  await sleep(4_000);
  // Android would start it by itself, but only after 15 minutes.
  console.log(shell(`cmd jobscheduler run -f ${job.includes(NAMESPACE) ? `-n ${NAMESPACE} ` : ""}${APP} ${job.match(/\/(\d+)/)[1]}`).trim());
  assert.equal((await finished(at("closed"))).length, 1);
  assert.doesNotMatch(shell("dumpsys window | grep mCurrentFocus"), new RegExp(APP.replaceAll(".", "\\.")));
  await until("the job to be taken back", () => !jobs().length);
  open();
});
await step("Reopening the app does not repeat earlier shares", async () => {
  const before = (await captures()).length;
  shell("input keyevent KEYCODE_HOME");
  await sleep(1000);
  open();
  await sleep(6000);
  assert.equal((await captures()).length, before);
});

for (const [tab, words] of [["Collections", "New collection name"], ["History", "Everything you shared or added"], ["Settings", "Offline saving"], ["Library", "Search your library"], ["Add", "Paste a link or type a title"]]) {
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
  const before = (await list(`users/${uid}/bookmarks`)).length;
  shell("input keyevent 66");
  await see("No title found", 60);
  assert.equal((await list(`users/${uid}/bookmarks`)).length, before, "It was saved before the person chose");
  await tap("as I typed it");
  await see("Search your library");
  await until("the new item", async () => (await list(`users/${uid}/bookmarks`)).some((item) => item.media?.mapValue.fields.title.stringValue === "My own film"));
});
await step("A typed title is saved only after the right one is picked", async () => {
  const library = () => list(`users/${uid}/bookmarks`);
  const before = (await library()).length;
  await tap("Add");
  await tap("Paste a link or type a title");
  shell("input text 'Dark%sHeat'");
  shell("input keyevent 66");
  await see("Tap the right one", 60);
  await see("Movie · 1995");
  assert.equal((await library()).length, before, "It was saved before the person chose");
  await tap("Series · 2017");
  await see("Pick another title");
  shell("input swipe 500 1500 500 700 400");
  await sleep(800);
  await tap("Save");
  await until("only the picked title", async () => {
    const items = await library();
    return items.length === before + 1 && items.some((item) => item.resolution?.mapValue.fields.externalId?.stringValue === "70523");
  }, 60);
});
await step("Find missing details fills in an old link", async () => {
  await tap("Find missing details");
  await see("Checked", 60);
  await until("the old item to be filled in", async () => {
    const old = (await list(`users/${uid}/bookmarks`)).find((item) => item.id === "old-link");
    return old?.media?.mapValue.fields.genres?.arrayValue.values?.length > 0;
  });
});

// The reminder must go off with the app in the background, without any server.
const schedules = () => list(`users/${uid}/schedules`);
await step("A reminder chosen while adding is set for the new item", async () => {
  await tap("Add");
  await tap("Paste a link or type a title");
  shell("input text 'Reminder%sfilm'");
  await tap("Tomorrow");
  await see("Your phone will remind you");
  await tap("Paste a link or type a title").catch(() => tap("Reminder film"));
  shell("input keyevent 66");
  await see("No title found", 60);
  await tap("as I typed it");
  const allow = await until("Android's question about notifications", () => nodes().find((node) => node.text.trim().toLowerCase() === "allow"));
  shell(`input tap ${allow.x} ${allow.y}`);
  const [reminder] = await until("the reminder", async () => (await schedules()).length && schedules());
  const items = await list(`users/${uid}/bookmarks`);
  const item = items.find((entry) => entry.id === reminder.bookmark_id.stringValue);
  assert.equal(item.media.mapValue.fields.title.stringValue, "Reminder film");
  await until("the item to be scheduled", async () => (await list(`users/${uid}/bookmarks`)).find((entry) => entry.id === item.id).library.mapValue.fields.scheduledAt?.timestampValue);
  await until("the phone's own alarm", () => shell("dumpsys alarm").includes(`${APP}/expo.modules.notifications`) || shell("dumpsys alarm").includes("expo.modules.notifications.NOTIFICATION_EVENT"));
});
await step("The reminder goes off while Watchmarks is in the background", async () => {
  const [reminder] = await schedules();
  const at = new Date(Date.now() + 40_000).toISOString();
  const response = await fetch(`${documents}/users/${uid}/schedules/${reminder.id}?updateMask.fieldPaths=scheduled_for`, {
    method: "PATCH", headers: { Authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify({ fields: { scheduled_for: { stringValue: at } } }),
  });
  assert.ok(response.ok);
  await sleep(8_000);
  shell("input keyevent KEYCODE_HOME");
  assert.ok(!shell("dumpsys notification --noredact").includes("Time to watch Reminder film"), "It went off too early");
  await until("the notification", () => shell("dumpsys notification --noredact").includes("Time to watch Reminder film"), 90);
});
await step("Tapping the notification opens the item", async () => {
  shell("cmd statusbar expand-notifications");
  await sleep(1_500);
  await tap("Time to watch Reminder film");
  await see("Find the title");
  await see("Reminder film");
});
await step("Find the title searches at once and says how it ended", async () => {
  await tap("Find the title");
  await see("No title found", 60);
  await see("Search again");
});
await step("Add screenshot sends a picture from the phone, and says how it ended", async () => {
  await tap("Add screenshot");
  // Android's own picker names its pictures like this.
  await tap("Photo taken on");
  // The test server has no model to look at pictures, so this is the answer for a picture without a title.
  await see("Nothing in the screenshot", 60);
  shell("input keyevent KEYCODE_BACK");
  await see("Find the title");
});
await step("The bell counts it, and Watched takes it away", async () => {
  shell("input keyevent KEYCODE_BACK");
  await tap("Notifications, 1 new");
  await see("Time to watch");
  await tap("Watched");
  await until("the reminder to be gone", async () => (await schedules()).length === 0);
  const item = (await list(`users/${uid}/bookmarks`)).find((entry) => entry.media?.mapValue.fields.title.stringValue === "Reminder film");
  assert.equal(item.library.mapValue.fields.state.stringValue, "watched");
});

const titled = async (title) => (await list(`users/${uid}/bookmarks`)).find((entry) => entry.media?.mapValue.fields.title.stringValue === title);
const search = async (words) => { await tap("Search your library"); shell(`input text ${words}`); };
await step("Holding a poster selects it, and Delete removes it", async () => {
  shell("input keyevent KEYCODE_BACK");
  await search("Reminder");
  await hold("Reminder film,");
  await see("1 selected");
  await tap("Delete");
  const sure = await until("the question", () => nodes().filter((node) => node.text.trim().toLowerCase() === "delete").at(-1));
  shell(`input tap ${sure.x} ${sure.y}`);
  await until("the item to be gone", async () => !(await titled("Reminder film")));
});
await step("The library opens without a connection, and a change is kept", async () => {
  await sleep(3_000);
  shell(`am force-stop ${APP}`);
  online(false);
  await sleep(3_000);
  open();
  await search("own");
  await hold("My own film,");
  await see("1 selected");
  await tap("Watched");
  await sleep(2_000);
  assert.notEqual((await titled("My own film")).library.mapValue.fields.state.stringValue, "watched");
});
await step("The change is sent after the app was closed and the connection is back", async () => {
  shell(`am force-stop ${APP}`);
  online(true);
  await sleep(4_000);
  open();
  await until("the change", async () => (await titled("My own film")).library.mapValue.fields.state.stringValue === "watched", 60);
});
const copies = () => shell(`su 0 ls /data/data/${APP}/files`).split(/\s+/).filter((name) => name.startsWith("library-")).length;
await step("The library is only kept on the phone while that is switched on", async () => {
  await until("the copies", () => copies() > 0);
  await tap("Settings");
  await tap("Offline saving");
  await see("on this phone");
  await tap("Keep my bookmarks on this phone");
  // The words stand next to the switch, which has the same name.
  await until("the copies to go", async () => {
    if (!copies()) return true;
    const last = nodes().filter((node) => node.text.includes("Keep my bookmarks on this phone")).at(-1);
    if (last) shell(`input tap ${last.x} ${last.y}`);
    await sleep(1_500);
    return !copies();
  });
  await see("only opens with a connection");
  const last = nodes().filter((node) => node.text.includes("Keep my bookmarks on this phone")).at(-1);
  shell(`input tap ${last.x} ${last.y}`);
  await until("the copies to return", () => copies() > 0);
  shell("input keyevent KEYCODE_BACK");
});
await step("A profile picture can be chosen", async () => {
  await tap("Profile,");
  await see("Member since");
  await tap("Add a picture");
  const photo = await until("a picture in Android's chooser", () => nodes().find((node) => /^\s*(Photo|Image) taken/i.test(node.text)), 60);
  shell(`input tap ${photo.x} ${photo.y}`);
  await see("Change picture", 60);
  const [kept] = await list(`users/${uid}/pictures`);
  assert.match(kept.image.stringValue, /^data:image\/jpeg;base64,\/9j\//);
  shell("input keyevent KEYCODE_BACK");
});
/** Scrolls down to it first. The lowest part of the screen is under the floating bar. */
const reach = async (words) => {
  let before = null;
  const node = await until(`"${words}" in reach`, () => {
    const found = nodes().find((item) => item.text.includes(words));
    // Where a screen has no bar, its last button stays this low.
    if (found && (found.y < 1_950 || found.y === before)) return found;
    before = found?.y ?? null;
    shell("input swipe 500 1500 500 1000 400");
    return null;
  });
  shell(`input tap ${node.x} ${node.y}`);
  await sleep(600);
};
/** From the start, so that one step that fails does not take the next ones with it. */
const freshSettings = async () => { shell(`am force-stop ${APP}`); open(); await tap("Settings"); await see("Offline saving"); };
await step("A name can be saved", async () => {
  await tap("Profile,");
  await see("Member since");
  // The words above the field are the same.
  const field = nodes().filter((node) => node.text.includes("Your name")).at(-1);
  shell(`input tap ${field.x} ${field.y}`);
  await sleep(1_000);
  shell("input text 'Test%sPerson'");
  shell("input keyevent 66");
  await see("Your name is saved");
  const profile = (await list(`users/${uid}/profile`)).find((item) => item.id === "public");
  assert.equal(profile.display_name.stringValue, "Test Person");
});
await step("The password can be changed, with the current one", async () => {
  await freshSettings();
  await tap("Profile,");
  await see("Test Person");
  await reach("Change password");
  const enter = async (current) => {
    for (const [field, value] of [["Current password", current], ["New password", "changed456"], ["New password again", "changed456"]]) { await tap(field); shell(`input text ${value}`); }
    shell("input keyevent 66");
  };
  await enter("wrong99");
  await see("Your current password is not right");
  const signIn = async (password) => (await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true }),
  })).ok;
  assert.ok(await signIn(PASSWORD));
  shell("input keyevent KEYCODE_BACK");
  await see("Member since");
  await reach("Change password");
  await enter(PASSWORD);
  await see("Your password is changed");
  assert.ok(await signIn("changed456") && !await signIn(PASSWORD));
  shell("input keyevent KEYCODE_BACK");
});
await step("A copy of the library can be downloaded", async () => {
  await freshSettings();
  await reach("Download a copy");
  const save = await until("Android's Save button", () => nodes().find((node) => /^\s*save\s*$/i.test(node.text)), 60);
  shell(`input tap ${save.x} ${save.y}`);
  await see("Saved, with");
  const path = shell("find /sdcard/ -name 'watchmarks-*.csv' 2>/dev/null").trim().split("\n")[0];
  const text = shell(`cat ${quote(path)}`);
  assert.match(text, /Title,Type,Saved from/);
  assert.ok(text.includes("My own film,"));
});
await step("The usual reminder time and the library order are remembered", async () => {
  await freshSettings();
  await reach("Usual reminder time");
  await tap("OK");
  await see("8:00");
  await reach("Sort your library");
  await tap("Title A to Z");
  await see("Sort your library, Title A to Z");
  await freshSettings();
  await see("Profile, Test Person");
  await until("both choices", () => { const shown = nodes().map((node) => node.text).join(); return shown.includes("Sort your library, Title A to Z") && /Usual reminder time, 8:00/.test(shown); });
});
await step("Deleting the account removes the library and ends on the sign-in screen", async () => {
  await freshSettings();
  await reach("Delete my account");
  await reach("Type DELETE to confirm");
  shell("input text DELETE");
  // The first Back closes only the keyboard.
  shell("input keyevent KEYCODE_BACK");
  await reach("Delete everything");
  await see("Continue with Google", 120);
  assert.equal((await list(`users/${uid}/bookmarks`)).length, 0);
  assert.equal((await list(`users/${uid}/pictures`)).length, 0);
  assert.equal((await list(`users/${uid}/captures`)).length, 0);
});

writeFileSync(`${OUT}/results.txt`, `${results.join("\n")}\n`);
writeFileSync(`${OUT}/logcat.txt`, adb("logcat", "-d", "-t", "4000"));
