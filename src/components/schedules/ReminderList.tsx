import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, ChevronRight, Clock, HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { reminderLabel, type ReminderItem } from "@watchmarks/shared/reminders";
import { QuickScheduleSheet } from "@/components/schedules/QuickScheduleSheet";
import { Button } from "@/components/ui/button";
import { useReminders } from "@/hooks/useReminders";
import { alertsSupported, askForAlerts } from "@/services/reminderAlerts";
import type { Bookmark, Schedule } from "@/types/database";

/** What is due, what is coming up, and what still needs a title. */
export function ReminderList() {
  const { due, upcoming, unresolved, remove, watched } = useReminders();
  const [changing, setChanging] = useState<Bookmark | null>(null);
  const [permission, setPermission] = useState(() => (alertsSupported() ? Notification.permission : "unsupported"));
  const change = (action: Promise<unknown>) => void action.catch(() => toast.error("That could not be saved. Please try again."));

  const section = (title: string, items: ReminderItem<Schedule>[], late: boolean) => items.length > 0 && (
    <section className="mb-8">
      <h2 className="text-lg font-semibold mb-3">{title}</h2>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.reminder.id} className={`p-4 rounded-xl border ${late ? "bg-wm-surface border-primary/30" : "bg-card border-border"}`}>
            <Link to={`/b/${item.bookmark.id}`} className="flex items-center gap-3 group">
              <div className="w-10 h-14 shrink-0 rounded-md overflow-hidden bg-wm-surface border border-border flex items-center justify-center">
                {item.bookmark.poster_url ? <img src={item.bookmark.poster_url} alt="" className="w-full h-full object-cover" /> : <Bell className="w-4 h-4 text-muted-foreground" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium leading-tight line-clamp-2 group-hover:underline">{item.bookmark.title}</p>
                <p className={`text-sm mt-0.5 ${late ? "text-amber-400" : "text-muted-foreground"}`}>{reminderLabel(item.at, new Date())}</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </Link>
            <div className="flex flex-wrap gap-2 mt-3">
              {late && <Button size="sm" className="gap-1.5" onClick={() => change(watched(item))}><Check className="w-4 h-4" />Watched</Button>}
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setChanging(item.bookmark)}><Clock className="w-4 h-4" />{late ? "Later" : "Change"}</Button>
              <Button size="sm" variant="ghost" onClick={() => change(remove(item.bookmark.id))}>Remove</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <>
      {permission === "default" && (due.length > 0 || upcoming.length > 0) && (
        <div className="flex flex-wrap items-center gap-3 p-4 mb-8 rounded-xl border border-border bg-card">
          <p className="flex-1 min-w-[200px] text-sm text-muted-foreground">This browser can show a notification when it's time, while Watchmarks is open in a tab.</p>
          <Button size="sm" onClick={() => void askForAlerts().then(setPermission, () => undefined)}>Allow notifications</Button>
        </div>
      )}
      {permission === "denied" && (due.length > 0 || upcoming.length > 0) && (
        <p className="mb-8 text-sm text-muted-foreground">This browser is blocking notifications from Watchmarks. You can allow them in its settings for this site. Your reminders still show up here.</p>
      )}
      {section("Time to watch", due, true)}
      {section("Coming up", upcoming, false)}
      {unresolved > 0 && (
        <Link to="/search?attention=yes" className="flex items-center gap-3 p-4 mb-8 rounded-xl border border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/10 transition-colors">
          <HelpCircle className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="block font-medium">{unresolved === 1 ? "1 item needs a title" : `${unresolved} items need a title`}</span>
            <span className="block text-sm text-muted-foreground">Choose the right movie or series.</span>
          </span>
          <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
        </Link>
      )}
      <QuickScheduleSheet bookmark={changing} open={changing !== null} onOpenChange={(open) => { if (!open) setChanging(null); }} />
    </>
  );
}
