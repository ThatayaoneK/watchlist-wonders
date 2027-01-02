import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { SearchProgress } from "@/components/ui/search-progress";
import { Button } from "@/components/ui/button";
import { canLookUp, lookUpAll, lookupSummary, type LookupProgress } from "@watchmarks/shared/library";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { queryKeys } from "@/lib/queryKeys";
import { bookmarkService } from "@/services/bookmarks";
import { retryExtraction } from "@/services/functions";

/**
 * Reads the links of older items again, to add the titles, genres and posters they are missing.
 * `known` is false while only items that are not loaded yet could need it.
 */
export function FindDetails({ known, onStart }: { known: boolean; onStart: () => void }) {
  const client = useQueryClient();
  const [progress, setProgress] = useState<LookupProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async () => {
    onStart(); setBusy(true); setMessage(null); setProgress(null);
    try {
      const ids = (await bookmarkService.getAllBookmarksPaginated()).filter(canLookUp).map((item) => item.id);
      setMessage(!ids.length ? "Nothing is missing." : lookupSummary(await lookUpAll(ids, retryExtraction, setProgress)));
    } catch (error) {
      setMessage(getSafeErrorMessage(error, "The lookup service didn't answer. Nothing was changed. Please try again later."));
    } finally {
      setBusy(false);
      await client.invalidateQueries({ queryKey: queryKeys.bookmarks.all });
      await client.invalidateQueries({ queryKey: ["bookmark"] });
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-medium">{known ? "Some items are missing a title or genres" : "Check your whole library for missing details"}</p>
        <p className="text-sm text-white/55" role="status">
          {busy ? progress ? `Checked ${progress.done} of ${progress.total}. Keep this page open.` : "Searching. Keep this page open." : message ?? "Watchmarks can read their links again and fill in what it finds."}
        </p>
        {busy && <div className="mt-3"><SearchProgress part={progress ? progress.done / progress.total : undefined} /></div>}
      </div>
      <Button variant="outline" onClick={() => void run()} disabled={busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{busy ? "Searching" : "Find missing details"}
      </Button>
    </div>
  );
}
