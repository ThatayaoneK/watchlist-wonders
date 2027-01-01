import { reminderMessage, type ReminderItem } from "@watchmarks/shared/reminders";

const SHOWN_KEY = "wm:reminders-shown";
// Older ones are only in the bell. Opening the site days later should not set off a row of alerts.
const FRESH_MS = 10 * 60_000;

const keyOf = (item: ReminderItem) => `${item.reminder.id}@${item.at.getTime()}`;
function shown(): string[] {
  try { return JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]") as string[]; } catch { return []; }
}

/** The reminders that just went off and were not shown in this browser yet. Each one is returned once, also with several tabs open. */
export function takeNewAlerts(due: ReminderItem[], now = new Date()): ReminderItem[] {
  const before = shown();
  const fresh = due.filter((item) => now.getTime() - item.at.getTime() < FRESH_MS && !before.includes(keyOf(item)));
  if (fresh.length) {
    try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...before, ...fresh.map(keyOf)].slice(-100))); } catch { /* Shown again after a reload at worst. */ }
  }
  return fresh;
}

export const alertsSupported = (): boolean => typeof window !== "undefined" && "Notification" in window;
/** Browsers only show their question after a click. */
export async function askForAlerts(): Promise<NotificationPermission | "unsupported"> {
  if (!alertsSupported()) return "unsupported";
  return Notification.permission === "default" ? Notification.requestPermission() : Notification.permission;
}

export async function showAlert(item: ReminderItem, open: (path: string) => void): Promise<void> {
  if (!alertsSupported() || Notification.permission !== "granted") return;
  const { title, body } = reminderMessage(item);
  const path = `/b/${item.bookmark.id}`;
  const options = { body, icon: "/icons/icon-192x192.png", tag: keyOf(item), data: { path } };
  try {
    const alert = new Notification(title, options);
    alert.onclick = () => { window.focus(); open(path); alert.close(); };
  } catch {
    // Chrome on Android only allows this through the service worker. public/reminder-clicks.js handles the tap.
    await (await navigator.serviceWorker?.getRegistration())?.showNotification(title, options);
  }
}
