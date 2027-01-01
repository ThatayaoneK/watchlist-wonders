import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { doc, onSnapshot } from "firebase/firestore";
import { CaptureBookmarkResponseSchema } from "@watchmarks/shared/capture";
import type { Schedule } from "@watchmarks/shared/database";
import { isUnresolvedBookmark } from "@watchmarks/shared/library";
import { reminderFor, splitReminders, type ReminderItem } from "@watchmarks/shared/reminders";
import { db } from "../lib/firebase";
import { updateStatus } from "../lib/library";
import { askForNotifications, hideReminder, matchAlarms, notificationAccess, removeReminder, saveReminder, watchReminders, type NotificationAccess } from "../lib/reminders";
import { useLibrary } from "./LibraryProvider";

/** A reminder chosen while adding something, before the server answered which item it became. */
interface Wish { at: string; since: number }
const FORGET_WISH_MS = 7 * 86_400_000;

interface Reminders {
  due: ReminderItem<Schedule>[];
  upcoming: ReminderItem<Schedule>[];
  /** What the bell counts: reminders that went off and were not dealt with. */
  count: number;
  unresolved: number;
  failed: boolean;
  access: NotificationAccess | null;
  forBookmark: (bookmarkId: string) => Schedule | null;
  set: (bookmarkId: string, at: Date) => Promise<void>;
  remove: (bookmarkId: string) => Promise<void>;
  watched: (item: ReminderItem<Schedule>) => Promise<void>;
  /** For something that is still being saved. */
  setWhenSaved: (requestId: string, at: Date) => Promise<void>;
  askAccess: () => Promise<void>;
}
const ReminderContext = createContext<Reminders | null>(null);

export function ReminderProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const { items } = useLibrary();
  const router = useRouter();
  const [reminders, setReminders] = useState<Schedule[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [access, setAccess] = useState<NotificationAccess | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [wishes, setWishes] = useState<Record<string, Wish>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const key = `reminders-after-saving:${uid}`;

  useEffect(() => watchReminders(uid, (next) => { setFailed(false); setReminders(next); }, () => setFailed(true)), [uid]);
  useEffect(() => {
    const look = () => { setNow(new Date()); notificationAccess().then(setAccess, () => undefined); };
    look();
    const timer = setInterval(() => setNow(new Date()), 15_000);
    const state = AppState.addEventListener("change", (next) => { if (next === "active") look(); });
    return () => { clearInterval(timer); state.remove(); };
  }, []);

  const bookmarks = useMemo(() => (items ?? []).map((item) => item.bookmark), [items]);
  const { due, upcoming } = useMemo(() => splitReminders(reminders ?? [], bookmarks, now), [reminders, bookmarks, now]);
  const unresolved = useMemo(() => bookmarks.filter(isUnresolvedBookmark).length, [bookmarks]);

  // Only when something about them changed, not every time the clock or another item does.
  const ready = items !== null && reminders !== null;
  const plan = [...due, ...upcoming].map((item) => `${item.reminder.id}|${item.at.toISOString()}|${item.bookmark.title}`).join("\n");
  useEffect(() => {
    if (ready) void matchAlarms(due, upcoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, plan]);

  // Tapping the notification opens what it is about.
  const response = Notifications.useLastNotificationResponse();
  const target = response?.notification.request.content.data?.bookmarkId;
  useEffect(() => {
    if (!ready || typeof target !== "string") return;
    Notifications.clearLastNotificationResponse();
    router.push(`/bookmark/${target}`);
  }, [ready, target, router]);

  const askAccess = useCallback(async () => { setAccess(await askForNotifications()); }, []);
  const set = useCallback(async (bookmarkId: string, at: Date) => {
    const item = items?.find((entry) => entry.bookmark.id === bookmarkId);
    const existing = reminderFor(reminders ?? [], bookmarkId);
    if (existing) void hideReminder(existing.id);
    void askAccess().catch(() => undefined);
    await Promise.all([
      saveReminder(bookmarkId, at, existing),
      item && item.bookmark.status !== "watching" ? updateStatus(item, "scheduled", at) : undefined,
    ]);
  }, [items, reminders, askAccess]);
  const remove = useCallback(async (bookmarkId: string) => {
    const item = items?.find((entry) => entry.bookmark.id === bookmarkId);
    const mine = (reminders ?? []).filter((entry) => entry.bookmark_id === bookmarkId);
    await Promise.all([...mine.map((entry) => removeReminder(entry.id)), item?.bookmark.status === "scheduled" ? updateStatus(item, "backlog") : undefined]);
  }, [items, reminders]);
  const watched = useCallback(async ({ reminder, bookmark }: ReminderItem<Schedule>) => {
    const item = items?.find((entry) => entry.bookmark.id === bookmark.id);
    await Promise.all([removeReminder(reminder.id), item && updateStatus(item, "done")]);
  }, [items]);

  // Reminders chosen while adding: kept on the phone until the server says which item it became.
  useEffect(() => {
    AsyncStorage.getItem(key).then((text) => {
      const stored = JSON.parse(text ?? "{}") as Record<string, Wish>;
      setWishes((current) => ({ ...Object.fromEntries(Object.entries(stored).filter(([, wish]) => Date.now() - wish.since < FORGET_WISH_MS)), ...current }));
    }).catch(() => undefined);
  }, [key]);
  const keepWishes = useCallback((change: (old: Record<string, Wish>) => Record<string, Wish>) => setWishes((old) => {
    const next = change(old);
    void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined);
    return next;
  }), [key]);
  const waiting = Object.keys(wishes).sort().join();
  useEffect(() => {
    const stops = waiting.split(",").filter(Boolean).map((id) => onSnapshot(doc(db, "users", uid, "captures", id), (snapshot) => {
      const parsed = CaptureBookmarkResponseSchema.safeParse(snapshot.data()?.response);
      if (!parsed.success || parsed.data.status === "processing" || !("bookmarkId" in parsed.data) || !parsed.data.bookmarkId) return;
      const { bookmarkId } = parsed.data;
      setSaved((old) => ({ ...old, [id]: bookmarkId }));
    }, () => undefined));
    return () => stops.forEach((stop) => stop());
  }, [waiting, uid]);
  useEffect(() => {
    if (!ready) return;
    for (const [id, bookmarkId] of Object.entries(saved)) {
      if (!wishes[id] || !items?.some((entry) => entry.bookmark.id === bookmarkId)) continue;
      const at = new Date(wishes[id].at);
      keepWishes(({ [id]: _done, ...rest }) => rest);
      setSaved(({ [id]: _done, ...rest }) => rest);
      set(bookmarkId, at).catch((error) => console.warn("The reminder could not be saved", error));
    }
  }, [ready, saved, wishes, items, set, keepWishes]);

  const value = useMemo<Reminders>(() => ({
    due, upcoming, count: due.length, unresolved, failed, access, set, remove, watched, askAccess,
    forBookmark: (bookmarkId) => reminderFor(reminders ?? [], bookmarkId),
    setWhenSaved: async (requestId, at) => {
      void askAccess().catch(() => undefined);
      keepWishes((old) => ({ ...old, [requestId]: { at: at.toISOString(), since: Date.now() } }));
    },
  }), [due, upcoming, unresolved, failed, access, set, remove, watched, askAccess, reminders, keepWishes]);
  return <ReminderContext.Provider value={value}>{children}</ReminderContext.Provider>;
}

export function useReminders(): Reminders {
  const reminders = useContext(ReminderContext);
  if (!reminders) throw new Error("ReminderProvider is missing");
  return reminders;
}
