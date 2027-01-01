import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isUnresolvedBookmark } from "@watchmarks/shared/library";
import { reminderFor, splitReminders, type ReminderItem } from "@watchmarks/shared/reminders";
import { bookmarkService } from "@/services/bookmarks";
import { notificationService } from "@/services/notifications";
import { scheduleService } from "@/services/schedules";
import type { Schedule } from "@/types/database";

export const ACTIVE_REMINDERS_KEY = ["schedules", "active"];

/** The reminders of the signed-in person, what is due now, and what the bell counts. */
export function useReminders() {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const { data: reminders, isLoading } = useQuery({ queryKey: ACTIVE_REMINDERS_KEY, queryFn: () => scheduleService.getActive() });
  const { data: bookmarks } = useQuery({ queryKey: ["bookmarks"], queryFn: () => bookmarkService.getBookmarks() });
  const { data: unread = 0 } = useQuery({ queryKey: ["notifications-count"], queryFn: () => notificationService.getUnreadCount() });
  const { due, upcoming } = useMemo(() => splitReminders(reminders ?? [], bookmarks ?? [], now), [reminders, bookmarks, now]);
  const unresolved = useMemo(() => (bookmarks ?? []).filter((item) => !item.is_vaulted && isUnresolvedBookmark(item)).length, [bookmarks]);

  const refresh = useCallback(() => Promise.all([["schedules"], ["bookmarks"], ["bookmark"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))), [queryClient]);
  const remove = useCallback(async (bookmarkId: string) => {
    await scheduleService.removeReminders(bookmarkId);
    if (bookmarks?.find((item) => item.id === bookmarkId)?.status === "scheduled") await bookmarkService.updateStatus(bookmarkId, "backlog");
    await refresh();
  }, [bookmarks, refresh]);
  const watched = useCallback(async ({ bookmark }: ReminderItem<Schedule>) => {
    await bookmarkService.updateStatus(bookmark.id, "done");
    await scheduleService.removeReminders(bookmark.id);
    await refresh();
  }, [refresh]);
  const forBookmark = useCallback((bookmarkId: string) => reminderFor(reminders ?? [], bookmarkId), [reminders]);

  return { due, upcoming, unresolved, isLoading, count: due.length + unread, remove, watched, forBookmark };
}
