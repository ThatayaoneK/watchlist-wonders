import { beforeEach, describe, expect, it } from "vitest";
import { newReminder, remindAt, reminderFor, reminderPresets, splitReminders, type Reminder } from "@watchmarks/shared/reminders";
import type { Bookmark } from "@/types/database";
import { takeNewAlerts } from "./reminderAlerts";

const now = new Date(2027, 0, 1, 18, 0); // A Friday evening.
const bookmark = (id: string, more: Partial<Bookmark> = {}) => ({ id, title: id, status: "scheduled", ...more }) as Bookmark;
const reminder = (id: string, minutes: number, more: Partial<Reminder> = {}): Reminder => ({
  id, bookmark_id: id, scheduled_for: new Date(now.getTime() + minutes * 60_000).toISOString(), reminder_offset_minutes: 0, state: "scheduled", ...more,
});

describe("splitReminders", () => {
  it("counts the time before watching, and sorts by when the person is told", () => {
    const { due, upcoming } = splitReminders([reminder("late", 90), reminder("soon", 100, { reminder_offset_minutes: 60 }), reminder("now", 30, { reminder_offset_minutes: 30 })],
      ["late", "soon", "now"].map((id) => bookmark(id)), now);
    expect(due.map((item) => item.reminder.id)).toEqual(["now"]);
    expect(upcoming.map((item) => item.reminder.id)).toEqual(["soon", "late"]);
  });
  it("leaves out what was watched, dropped, deleted, cancelled, hidden in the vault, or has no valid time", () => {
    const ids = ["done", "dropped", "vault", "cancelled", "broken", "gone"];
    const { due, upcoming } = splitReminders(
      ids.map((id) => reminder(id, -5, id === "cancelled" ? { state: "cancelled" } : id === "broken" ? { scheduled_for: "soon" } : {})),
      [bookmark("done", { status: "done" }), bookmark("dropped", { status: "dropped" }), bookmark("vault", { is_vaulted: true }), bookmark("cancelled"), bookmark("broken")], now);
    expect([...due, ...upcoming]).toEqual([]);
  });
});

it("finds the next reminder of one item, also a snoozed one", () => {
  const found = reminderFor([reminder("a", 60, { bookmark_id: "x" }), reminder("b", 20, { bookmark_id: "x", state: "snoozed" }), reminder("c", 5, { bookmark_id: "x", state: "cancelled" })], "x");
  expect(found?.id).toBe("b");
});

describe("reminderPresets", () => {
  it("are all in the future, whatever the day and hour", () => {
    for (let hour = 0; hour < 24 * 8; hour += 1) {
      const moment = new Date(2027, 0, 1, hour, 50);
      for (const preset of reminderPresets(moment)) expect(preset.at.getTime()).toBeGreaterThan(moment.getTime());
    }
  });
  it("offers tonight only while the evening is still ahead", () => {
    expect(reminderPresets(now).map((item) => item.label)).toEqual(["Tonight", "Tomorrow", "This weekend", "Next week"]);
    expect(reminderPresets(new Date(2027, 0, 1, 19, 50))[0].label).toBe("Tomorrow");
  });
  it("use the person's usual time, also at the weekend", () => {
    expect(reminderPresets(now, "21:30").map(({ label, at }) => [label, at.getDay(), at.getHours(), at.getMinutes()]))
      .toEqual([["Tonight", 5, 21, 30], ["Tomorrow", 6, 21, 30], ["This weekend", 6, 21, 30], ["Next week", 1, 21, 30]]);
    expect(reminderPresets(new Date(2027, 0, 1, 6, 0), "07:15")[0].label).toBe("Today");
    expect(reminderPresets(now, "25:00")).toEqual(reminderPresets(now));
  });
  it("never says this weekend for the one after it", () => {
    const saturday = reminderPresets(new Date(2027, 0, 2, 10, 0)).find((item) => item.label.endsWith("weekend"));
    expect(saturday?.label).toBe("Next weekend");
    expect(saturday?.at).toEqual(new Date(2027, 0, 9, 14, 0));
  });
});

it("writes a reminder the database rules accept", () => {
  const item = newReminder("me", "film", new Date(now.getTime() + 60_000), 0, now);
  expect(Object.keys(item).sort()).toEqual(["bookmark_id", "created_at", "recurrence_type", "reminder_offset_minutes", "scheduled_for", "state", "updated_at", "user_id"]);
  expect(remindAt({ id: "1", ...item }).getTime()).toBe(now.getTime() + 60_000);
});

describe("takeNewAlerts", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) } });
  });
  it("shows each one once, again after a new time, and never an old one", () => {
    const due = (minutes: number) => splitReminders([reminder("film", minutes)], [bookmark("film")], now).due;
    expect(takeNewAlerts(due(-1), now)).toHaveLength(1);
    expect(takeNewAlerts(due(-1), now)).toHaveLength(0);
    expect(takeNewAlerts(due(0), now)).toHaveLength(1);
    expect(takeNewAlerts(due(-60), now)).toHaveLength(0);
  });
});
