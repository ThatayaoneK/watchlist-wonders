import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { queryKeys } from "@/lib/queryKeys";
import { getCaptureHistory } from "@/services/captureHistory";
import { captureBookmark } from "@/services/captureShare";
import { CAPTURE_STATUS_LABELS, CAPTURE_SURFACE_LABELS, type CaptureRecord } from "@watchmarks/shared/capture";

export default function CaptureHistoryPage() {
  const client = useQueryClient();
  const { toast } = useToast();
  const history = useQuery({
    queryKey: queryKeys.captures,
    queryFn: () => getCaptureHistory(),
    refetchInterval: (query) => (query.state.data?.some((item) => item.status === "processing") ? 5000 : false),
  });
  const retry = useMutation({
    mutationFn: (item: CaptureRecord) => {
      if (!item.request) throw new Error("This save can't be sent again. Paste the link instead.");
      return captureBookmark(item.request);
    },
    onSuccess: () => { toast({ title: "Trying again" }); return client.invalidateQueries({ queryKey: queryKeys.captures }); },
    onError: (error) => toast({ title: "Couldn't try again", description: getSafeErrorMessage(error, "Please try again later."), variant: "destructive" }),
  });

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-5 pb-24 pt-28 text-white">
      <h1 className="text-3xl font-bold sm:text-4xl">Save history</h1>
      <p className="mt-2 text-white/55">Everything you sent to Watchmarks, how it arrived, and what happened to it.</p>
      <section className="mt-8" aria-label="Save history">
        {history.isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-white/45" aria-label="Loading history" />
        ) : history.isError ? (
          <div role="alert"><p>Could not load your history.</p><Button variant="outline" className="mt-3" onClick={() => void history.refetch()}>Try again</Button></div>
        ) : history.data?.length ? (
          <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
            {history.data.map((item) => {
              const label = item.title || item.url || "Shared item";
              return (
                <li key={item.id} className="flex items-center gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    {item.status === "needs_review" && item.postId
                      ? <Link to={`/post/${item.postId}`} className="block truncate font-medium hover:underline">{label}</Link>
                      : item.bookmarkId
                      ? <Link to={`/b/${item.bookmarkId}`} className="block truncate font-medium hover:underline">{label}</Link>
                      : <span className="block truncate font-medium">{label}</span>}
                    <span className="block truncate text-xs text-white/45">
                      {[CAPTURE_SURFACE_LABELS[item.surface] ?? "Saved", item.createdAt && format(item.createdAt, "d MMM yyyy, HH:mm")].filter(Boolean).join(", ")}
                    </span>
                  </div>
                  {item.status === "failed" && item.request
                    ? <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(item)}>Try again</Button>
                    : <span className={`shrink-0 text-sm ${item.status === "saved" || item.status === "duplicate" ? "text-white/60" : "text-amber-200"}`}>{CAPTURE_STATUS_LABELS[item.status]}</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] p-8 text-center text-white/55">Nothing saved yet. Items appear here as soon as you share, paste or import them.</p>
        )}
      </section>
    </main>
  );
}
