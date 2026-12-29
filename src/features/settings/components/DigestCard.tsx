import { useEffect, useState } from "react";
import { Newspaper } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { socialService } from "@/services/social";
import { defaultDigest } from "@watchmarks/shared/library";
import type { DigestPreferences, PrivatePreferences } from "@/types/database";

const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The daily summary. It is separate from the message shown when something is saved. */
export function DigestCard({ preferences, userId }: { preferences: PrivatePreferences | null | undefined; userId: string | undefined }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [digest, setDigest] = useState<DigestPreferences>(defaultDigest);
  useEffect(() => { if (preferences?.digest) setDigest(preferences.digest); }, [preferences?.digest]);
  const save = useMutation({
    mutationFn: (next: DigestPreferences) => socialService.savePrivatePreferences({ digest: next }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["private-prefs", userId] }),
    onError: () => {
      setDigest(preferences?.digest ?? defaultDigest());
      toast({ title: "Couldn't save your digest settings", description: "Please try again.", variant: "destructive" });
    },
  });
  // The hour is meant in the time zone the person is in when they set it.
  const change = (patch: Partial<DigestPreferences>) => {
    const next = { ...digest, ...patch, time_zone: defaultDigest().time_zone };
    setDigest(next);
    save.mutate(next);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Newspaper className="h-5 w-5" />Daily digest</CardTitle>
        <CardDescription>One summary a day of what you saved and what still needs a title. Quiet days are skipped.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Row label="Send me a daily digest" checked={digest.enabled} onChange={(enabled) => change({ enabled })} disabled={save.isPending} />
        {digest.enabled && (
          <>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="digest-hour" className="text-sm">Time ({digest.time_zone.replace(/_/g, " ")})</Label>
              <select id="digest-hour" value={digest.hour} disabled={save.isPending} onChange={(event) => change({ hour: Number(event.target.value) })} className="min-h-10 rounded-md border border-border bg-background px-3 text-sm">
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
              </select>
            </div>
            <Row label="Push notification" note={preferences?.push_enabled ? undefined : "Turn on push notifications above first."} checked={digest.push} onChange={(push) => change({ push })} disabled={save.isPending} />
            <Row label="Email" checked={digest.email} onChange={(email) => change({ email })} disabled={save.isPending} />
            <p className="text-xs text-muted-foreground">The digest also appears in your notifications here.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Row({ label, note, checked, onChange, disabled }: { label: string; note?: string; checked: boolean; onChange: (value: boolean) => void; disabled: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div><Label className="text-sm">{label}</Label>{note && <p className="text-xs text-muted-foreground">{note}</p>}</div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </div>
  );
}
