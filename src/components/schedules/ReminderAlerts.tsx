import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { reminderMessage } from "@watchmarks/shared/reminders";
import { ACTIVE_REMINDERS_KEY, useReminders } from "@/hooks/useReminders";
import { showAlert, takeNewAlerts } from "@/services/reminderAlerts";
import { scheduleService } from "@/services/schedules";

/** Keeps the reminders live while the site is open, and says so when one goes off. */
export function ReminderAlerts() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { due } = useReminders();
  useEffect(() => scheduleService.watchActive((items) => queryClient.setQueryData(ACTIVE_REMINDERS_KEY, items)), [queryClient]);
  useEffect(() => {
    for (const item of takeNewAlerts(due)) {
      const { title, body } = reminderMessage(item);
      toast(title, { description: body, duration: 20_000, action: { label: "Open", onClick: () => navigate(`/b/${item.bookmark.id}`) } });
      void showAlert(item, navigate);
    }
  }, [due, navigate]);
  return null;
}
