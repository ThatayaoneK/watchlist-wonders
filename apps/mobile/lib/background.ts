import { AppState, Platform } from "react-native";
import { BackgroundTaskResult, registerTaskAsync, unregisterTaskAsync } from "expo-background-task";
import { defineTask, isTaskRegisteredAsync } from "expo-task-manager";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./firebase";
import { inbox, watchInbox } from "./inbox";
import { onUnsent, sendUnsent } from "./sync";

/*
 * Sends what waits on this phone while Watchmarks is closed. Android starts the task when there is a connection,
 * 15 minutes after it was asked to at the earliest. It is only asked while something waits, so that it costs nothing otherwise.
 */
const TASK = "send-what-waits";
const SETTLE_MS = 2_000;
const SEND_MS = 25_000;
const works = Platform.OS === "android";

/** Null until the phone's own storage was read. */
const waiting: { saves: boolean | null; changes: boolean | null } = { saves: null, changes: null };
let asked: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

function ask(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  return asked = asked.then(async () => {
    const signedIn = Boolean(auth.currentUser);
    const needed = signedIn && Boolean(waiting.saves || waiting.changes);
    if (!needed && signedIn && (waiting.saves === null || waiting.changes === null)) return;
    if (needed === await isTaskRegisteredAsync(TASK)) return;
    await (needed ? registerTaskAsync(TASK, { minimumInterval: 15 }) : unregisterTaskAsync(TASK));
  }).catch((error) => console.warn("Android could not be asked to send what waits", error));
}
/** Most changes are sent within a moment, and then nothing has to be asked. */
function note(part: keyof typeof waiting, value: boolean): void {
  if (waiting[part] === value) return;
  waiting[part] = value;
  timer ??= setTimeout(() => void ask(), SETTLE_MS);
}

async function send(): Promise<void> {
  await auth.authStateReady();
  const owner = auth.currentUser?.uid;
  if (owner) {
    await inbox.collect();
    // A failed try stays on the phone, and Android starts this again.
    await Promise.all([inbox.flush(true), Promise.race([sendUnsent(owner), new Promise((resolve) => setTimeout(resolve, SEND_MS))])]);
  }
  await ask();
}

if (works) {
  // Android looks the task up by name when it starts the app, so this can't wait for a screen.
  defineTask(TASK, () => send().then(() => BackgroundTaskResult.Success, (error) => { console.warn("What waits could not be sent", error); return BackgroundTaskResult.Failed; }));
  watchInbox({ onEntries: (owner, entries) => { if (owner === auth.currentUser?.uid) note("saves", entries.some((entry) => entry.state === "waiting")); } });
  onUnsent((owner, count) => { if (owner === auth.currentUser?.uid) note("changes", count > 0); });
  onAuthStateChanged(auth, (user) => { if (!user) { waiting.saves = waiting.changes = null; void ask(); } });
  // Leaving the app can be the last moment it runs.
  AppState.addEventListener("change", (state) => { if (state !== "active" && timer) void ask(); });
}
