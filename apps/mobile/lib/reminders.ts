import * as Notifications from "expo-notifications";
import { query, where } from "firebase/firestore";
import type { Schedule } from "@watchmarks/shared/database";
import { ACTIVE_REMINDER_STATES, newReminder, reminderMessage, type ReminderItem } from "@watchmarks/shared/reminders";
import { change, mine, newId, uid, watch } from "./sync";

const PREFIX = "reminder-";
const CHANNEL = "reminders";
// Android allows 500 alarms for each app. The rest is set when these have passed.
const MAX_SCHEDULED = 100;

// Without this, a reminder that goes off while Watchmarks is open would not be shown.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export function watchReminders(onItems: (items: Schedule[]) => void, onError: () => void): () => void {
  const active = [...ACTIVE_REMINDER_STATES];
  return watch("schedules", query(mine("schedules"), where("state", "in", active)), { onDocs: (docs) => onItems([...docs].map(([id, stored]) => ({ ...stored, id } as Schedule))), onError });
}

/** Changes the reminder an item already has, or adds one. */
export async function saveReminder(bookmarkId: string, at: Date, existing: Schedule | null): Promise<void> {
  if (!existing) { await change("schedules", newId("schedules"), "set", { ...newReminder(uid(), bookmarkId, at) }); return; }
  // The time chosen here is the time of the notification, also for a reminder that was made on the website.
  await change("schedules", existing.id, "update", { scheduled_for: at.toISOString(), reminder_offset_minutes: 0, state: "scheduled", updated_at: new Date().toISOString() });
}
export async function removeReminder(id: string): Promise<void> {
  await Promise.all([change("schedules", id, "delete"), hideReminder(id)]);
}
/** Takes a shown notification away once the person dealt with it in the app. */
export const hideReminder = (id: string): Promise<void> => Notifications.dismissNotificationAsync(PREFIX + id).catch(() => undefined);

export type NotificationAccess = "on" | "off" | "ask";
export async function notificationAccess(): Promise<NotificationAccess> {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  return granted ? "on" : canAskAgain ? "ask" : "off";
}
export async function askForNotifications(): Promise<NotificationAccess> {
  // Android 13 shows its question only once the app has a channel.
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Watch reminders", importance: Notifications.AndroidImportance.HIGH });
  const { granted, canAskAgain } = await Notifications.requestPermissionsAsync();
  return granted ? "on" : canAskAgain ? "ask" : "off";
}

/**
 * Makes the phone's own alarms match the reminders. They go off without a connection, and after a restart.
 * One that is due keeps its alarm, because Android can be a little late and would otherwise never show it.
 */
async function match(due: ReminderItem[], upcoming: ReminderItem[]): Promise<void> {
  const late = new Set(due.map((item) => PREFIX + item.reminder.id));
  const kept = new Set<string>();
  const planned = new Map(upcoming.slice(0, MAX_SCHEDULED).map((item) => [PREFIX + item.reminder.id, item]));
  for (const { identifier, content } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!identifier.startsWith(PREFIX) || late.has(identifier)) continue;
    const item = planned.get(identifier);
    if (item && content.data?.at === item.at.toISOString() && content.title === reminderMessage(item).title) kept.add(identifier);
    else await Notifications.cancelScheduledNotificationAsync(identifier);
  }
  const missing = [...planned].filter(([identifier]) => !kept.has(identifier));
  if (!missing.length) return;
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Watch reminders", importance: Notifications.AndroidImportance.HIGH });
  for (const [identifier, item] of missing) {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { ...reminderMessage(item), data: { bookmarkId: item.bookmark.id, at: item.at.toISOString() } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: item.at, channelId: CHANNEL },
    });
  }
}

let queue: Promise<void> = Promise.resolve();
/** One at a time, so that two changes in a row cannot leave an old alarm behind. */
export function matchAlarms(due: ReminderItem[], upcoming: ReminderItem[]): Promise<void> {
  queue = queue.then(() => match(due, upcoming)).catch((error) => console.warn("Reminders could not be set on this phone", error));
  return queue;
}

/** For a phone that no longer has an account. */
export async function removeAlarms(): Promise<void> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(all.filter((item) => item.identifier.startsWith(PREFIX)).map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)));
}
