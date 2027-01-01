import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { reminderFor, reminderLabel, reminderPresets, remindAt } from "@watchmarks/shared/reminders";
import { Clock, Loader2, Calendar, CalendarPlus } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { cn } from "@/lib/utils";
import { scheduleService } from "@/services/schedules";
import { bookmarkService } from "@/services/bookmarks";
import { askForAlerts } from "@/services/reminderAlerts";
import { ACTIVE_REMINDERS_KEY } from "@/hooks/useReminders";
import { reportError } from "@/services/errorMonitoring";
import { toast } from "sonner";
import { downloadICS } from "@/utils/createICS";
import type { Bookmark, Schedule } from "@/types/database";

const REMINDER_OPTIONS = [
  { value: "0",   label: "At that time" },
  { value: "15",  label: "15 min before" },
  { value: "30",  label: "30 min before" },
  { value: "60",  label: "1 hour before" },
  { value: "120", label: "2 hours before" },
];

interface QuickScheduleSheetProps {
  bookmark: Bookmark | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScheduled?: () => void;
}

function getLocalDateInputValue(date = new Date()): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().split("T")[0];
}

export function QuickScheduleSheet({
  bookmark,
  open,
  onOpenChange,
  onScheduled,
}: QuickScheduleSheetProps) {
  const queryClient = useQueryClient();
  const [selectedQuick, setSelectedQuick] = useState<string | null>(null);
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("20:00");
  const [reminderOffset, setReminderOffset] = useState("0");
  const [showCustom, setShowCustom] = useState(false);
  const [createdSchedule, setCreatedSchedule] = useState<Schedule | null>(null);

  const mutation = useMutation({
    mutationFn: async (scheduledFor: Date) => {
      if (!bookmark) throw new Error("No bookmark selected");
      // Asked here, because browsers only show their question after a click.
      void askForAlerts().catch(() => undefined);
      // "1 hour before" something that starts in half an hour would go off in the past.
      const offset = parseInt(reminderOffset, 10);
      const created = await scheduleService.setReminder(bookmark.id, scheduledFor, scheduledFor.getTime() - offset * 60_000 > Date.now() ? offset : 0);
      if (bookmark.status !== "done" && bookmark.status !== "watching") {
        const previousStatus = bookmark.status;
        queryClient.setQueryData<Bookmark[]>(["bookmarks"], (current = []) =>
          current.map((item) =>
            item.id === bookmark.id ? { ...item, status: "scheduled" } : item,
          ),
        );

        bookmarkService.updateStatus(bookmark.id, "scheduled", created.scheduled_for).catch((error) => {
          reportError(error, {
            scope: "QuickScheduleSheet",
            action: "bookmarkService.updateStatus",
            bookmarkId: bookmark.id,
          });
          queryClient.setQueryData<Bookmark[]>(["bookmarks"], (current = []) =>
            current.map((item) =>
              item.id === bookmark.id ? { ...item, status: previousStatus } : item,
            ),
          );
          toast.error("Scheduled, but couldn't update bookmark status. Pull to refresh.");
        });
      }
      return created;
    },
    onSuccess: (created) => {
      setCreatedSchedule(created);
      queryClient.invalidateQueries({ queryKey: ["schedules"] });
      queryClient.invalidateQueries({ queryKey: ["bookmarks"] });
      onScheduled?.();
      queryClient.invalidateQueries({ queryKey: ["bookmark"] });
      toast.success(`Reminder set for ${reminderLabel(remindAt(created), new Date())}.`);
      // Reset quick-pick state but keep sheet open to show Add to Calendar
      setSelectedQuick(null);
      setShowCustom(false);
    },
    onError: (err: unknown) => {
      toast.error(getSafeErrorMessage(err, "The reminder could not be saved. Please try again."));
    },
  });

  const handleQuickPick = (label: string, date: Date) => {
    setSelectedQuick(label);
    setShowCustom(false);
    mutation.mutate(date);
  };

  const handleCustomSchedule = () => {
    if (!customDate || !customTime) return;
    const d = new Date(`${customDate}T${customTime}`);
    if (isNaN(d.getTime())) {
      toast.error("Invalid date or time.");
      return;
    }
    if (d <= new Date()) {
      toast.error("Cannot schedule in the past.");
      return;
    }
    mutation.mutate(d);
  };

  // Read from the cache, because every card in the library has this sheet.
  const existing = open && bookmark ? reminderFor(queryClient.getQueryData<Schedule[]>(ACTIVE_REMINDERS_KEY) ?? [], bookmark.id) : null;
  const todayStr = getLocalDateInputValue();

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setCreatedSchedule(null);
      setSelectedQuick(null);
      setShowCustom(false);
    }
    onOpenChange(isOpen);
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent side="bottom" className="rounded-t-2xl max-h-[90vh] overflow-y-auto pb-safe">
        <SheetHeader className="mb-6">
          <SheetTitle className="text-left">
            When do you want to watch{bookmark ? ` "${bookmark.title}"` : " this"}?
          </SheetTitle>
          <SheetDescription className="text-left">
            {existing && !createdSchedule
              ? `Now set for ${reminderLabel(remindAt(existing), new Date())}. Choosing another time replaces it.`
              : "We'll remind you then: on your phone if you have the app, and in this browser while Watchmarks is open."}
          </SheetDescription>
        </SheetHeader>

        {/* Quick options */}
        <div className="grid grid-cols-2 gap-3 mb-6">
          {reminderPresets(new Date()).map(({ label, at }) => {
            const isPending = mutation.isPending && selectedQuick === label;
            return (
              <button
                key={label}
                type="button"
                disabled={mutation.isPending}
                onClick={() => handleQuickPick(label, at)}
                className={cn(
                  "flex flex-col items-start gap-1 p-4 rounded-xl border text-left transition-all",
                  isPending ? "border-primary bg-primary/10" : "border-border bg-wm-surface hover:border-primary/50 hover:bg-wm-surface-hover"
                )}
              >
                <span className="text-sm font-semibold text-foreground">{label}</span>
                <span className="text-xs text-muted-foreground">
                  {isPending ? (
                    <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Saving…</span>
                  ) : reminderLabel(at, new Date())}
                </span>
              </button>
            );
          })}
        </div>

        {/* Reminder selector */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-2">
            <Clock className="w-4 h-4 text-muted-foreground" />
            <Label className="text-sm font-medium">Remind me</Label>
          </div>
          <Select value={reminderOffset} onValueChange={setReminderOffset}>
            <SelectTrigger className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REMINDER_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Custom date toggle */}
        {!showCustom ? (
          <button
            type="button"
            onClick={() => setShowCustom(true)}
            className="flex items-center gap-2 text-sm text-primary hover:underline mb-2"
          >
            <Calendar className="w-4 h-4" />
            Pick a custom date & time
          </button>
        ) : (
          <div className="space-y-3 pt-4 border-t border-border">
            <p className="text-sm font-medium text-foreground">Custom date & time</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="qs-date" className="text-xs">Date</Label>
                <Input
                  id="qs-date"
                  type="date"
                  min={todayStr}
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qs-time" className="text-xs">Time</Label>
                <Input
                  id="qs-time"
                  type="time"
                  value={customTime}
                  onChange={(e) => setCustomTime(e.target.value)}
                  className="h-10"
                />
              </div>
            </div>
            <Button
              onClick={handleCustomSchedule}
              disabled={mutation.isPending || !customDate || !customTime}
              className="w-full"
            >
              {mutation.isPending && !selectedQuick ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>
              ) : "Set reminder"}
            </Button>
          </div>
        )}

        {!createdSchedule && (
          <Button variant="ghost" className="w-full mt-2 text-muted-foreground" onClick={() => handleOpenChange(false)}>
            {existing ? "Keep it" : "Not now"}
          </Button>
        )}

        {/* Add to Calendar — shown after scheduling */}
        {createdSchedule && bookmark && (
          <div className="pt-4 border-t border-border mt-4">
            <Button
              variant="outline"
              className="w-full gap-2"
              onClick={() => downloadICS(bookmark, createdSchedule)}
            >
              <CalendarPlus className="w-4 h-4" />
              Add to Calendar (.ics)
            </Button>
            <p className="text-xs text-muted-foreground text-center mt-2">
              Works with Apple Calendar, Google Calendar &amp; Outlook
            </p>
            <Button
              variant="ghost"
              className="w-full mt-1 text-muted-foreground text-xs"
              onClick={() => handleOpenChange(false)}
            >
              Done
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
