import type { Bookmark, Schedule } from "./database";

/** What a reminder needs. It is stored in the `schedules` collection, which older versions of the website also used. */
export type Reminder = Pick<Schedule, "id" | "bookmark_id" | "scheduled_for" | "reminder_offset_minutes" | "state">;
export interface ReminderItem<T extends Reminder = Reminder> { reminder: T; bookmark: Bookmark; at: Date; watchAt: Date }
export interface ReminderPreset { label: string; at: Date }

/** States of a reminder that was not cancelled or already handled. */
export const ACTIVE_REMINDER_STATES: ReadonlyArray<Schedule["state"]> = ["scheduled", "snoozed"];

/** When the person is told, which can be some time before they want to watch. */
export function remindAt(reminder: Reminder): Date {
  return new Date(Date.parse(reminder.scheduled_for) - (Number(reminder.reminder_offset_minutes) || 0) * 60_000);
}

/** The reminders that still matter, earliest first. Something already watched, dropped, deleted or in the vault is left out. */
export function splitReminders<T extends Reminder>(reminders: readonly T[], bookmarks: readonly Bookmark[], now: Date): { due: ReminderItem<T>[]; upcoming: ReminderItem<T>[] } {
  const byId = new Map(bookmarks.map((item) => [item.id, item]));
  const items = reminders.flatMap((reminder): ReminderItem<T>[] => {
    const bookmark = byId.get(reminder.bookmark_id);
    const at = remindAt(reminder);
    if (!bookmark || bookmark.is_vaulted || bookmark.status === "done" || bookmark.status === "dropped") return [];
    if (!ACTIVE_REMINDER_STATES.includes(reminder.state) || Number.isNaN(at.getTime())) return [];
    return [{ reminder, bookmark, at, watchAt: new Date(reminder.scheduled_for) }];
  }).sort((left, right) => left.at.getTime() - right.at.getTime());
  return { due: items.filter((item) => item.at <= now), upcoming: items.filter((item) => item.at > now) };
}

/** The next reminder of one item. */
export function reminderFor<T extends Reminder>(reminders: readonly T[], bookmarkId: string): T | null {
  return reminders
    .filter((item) => item.bookmark_id === bookmarkId && ACTIVE_REMINDER_STATES.includes(item.state))
    .sort((left, right) => remindAt(left).getTime() - remindAt(right).getTime())[0] ?? null;
}

function dayAt(now: Date, days: number, hour: number): Date {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date;
}

/** One-tap times. "Tonight" goes away once the evening has started. */
export function reminderPresets(now: Date): ReminderPreset[] {
  const day = now.getDay();
  const tonight = dayAt(now, 0, 20);
  return [
    ...(tonight.getTime() - now.getTime() > 15 * 60_000 ? [{ label: "Tonight", at: tonight }] : []),
    { label: "Tomorrow", at: dayAt(now, 1, 20) },
    { label: day === 6 || day === 0 ? "Next weekend" : "This weekend", at: dayAt(now, ((6 - day + 7) % 7) || 7, 14) },
    { label: "Next week", at: dayAt(now, ((1 - day + 7) % 7) || 7, 20) },
  ];
}

/** "Today, 20:00", "Tomorrow, 20:00" or "Sat 9 Jan, 14:00", in the device's own style. */
export function reminderLabel(date: Date, now: Date): string {
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((dayAt(date, 0, 12).getTime() - dayAt(now, 0, 12).getTime()) / 86_400_000);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday"
    : date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
  return `${day}, ${time}`;
}

/** The fields of a new reminder, exactly as the database rules accept them. */
export function newReminder(uid: string, bookmarkId: string, watchAt: Date, offsetMinutes = 0, now = new Date()): Omit<Schedule, "id"> {
  const stamp = now.toISOString();
  return {
    user_id: uid, bookmark_id: bookmarkId, scheduled_for: watchAt.toISOString(), reminder_offset_minutes: offsetMinutes,
    recurrence_type: "none", state: "scheduled", created_at: stamp, updated_at: stamp,
  };
}

/** The words of the notification. */
export function reminderMessage(item: ReminderItem): { title: string; body: string } {
  const time = item.watchAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return { title: `Time to watch ${item.bookmark.title || "what you saved"}`, body: item.at < item.watchAt ? `You planned it for ${time}.` : "You asked to be reminded now." };
}
