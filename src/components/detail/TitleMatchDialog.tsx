import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, HelpCircle, ImagePlus, Link as LinkIcon, Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CandidateGrid } from "@/components/bookmarks/CandidateGrid";
import { SearchProgress } from "@/components/ui/search-progress";
import { useToast } from "@/hooks/use-toast";
import { parseMatchCandidates, type EnrichmentMatchCandidate } from "@/lib/enrichmentSmartFill";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { readScreenshot, ScreenshotError } from "@/lib/screenshot";
import { queryKeys } from "@/lib/queryKeys";
import { bookmarkService } from "@/services/bookmarks";
import { retryExtraction, searchTitles } from "@/services/functions";
import type { Bookmark } from "@/types/database";

const keyOf = (candidate: EnrichmentMatchCandidate) => `${candidate.tmdbId}-${candidate.mediaType}`;

function useSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1_000)), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return seconds;
}

function Outcome({ title, detail, failed }: { title: string; detail: string; failed?: boolean }) {
  const Icon = failed ? AlertCircle : HelpCircle;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4" role="status">
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${failed ? "text-red-400" : "text-amber-400"}`} aria-hidden="true" />
      <div><p className="font-medium">{title}</p><p className="text-sm text-muted-foreground">{detail}</p></div>
    </div>
  );
}

/** Choose, search for, retry or remove the title an item is matched to. */
export function TitleMatchDialog({ bookmark, open, onOpenChange, onMoved }: {
  bookmark: Bookmark;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called when the choice merged this item into one that was already saved. */
  onMoved: (bookmarkId: string) => void;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const suggested = parseMatchCandidates(bookmark.metadata?.match_candidates);
  const [found, setFound] = useState<EnrichmentMatchCandidate[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const candidates = found ?? suggested;
  const isConfirmed = bookmark.metadata?.resolution_status === "matched" && bookmark.metadata?.resolution_selected_by === "user";

  // Set once the person searches by name, so that a slow answer doesn't replace those titles.
  const searched = useRef(false);
  const picture = useRef<HTMLInputElement>(null);


  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["bookmark", bookmark.id] }),
      client.invalidateQueries({ queryKey: queryKeys.bookmarks.all }),
    ]);
  };
  const onError = (error: unknown) => {
    toast({ title: "That didn't work", description: getSafeErrorMessage(error, "Please try again."), variant: "destructive" });
  };
  const search = useMutation({ mutationFn: searchTitles, onMutate: () => { searched.current = true; }, onSuccess: (items) => { setFound(items); setSelected(null); }, onError });
  const choose = useMutation({
    mutationFn: (candidate: EnrichmentMatchCandidate) => bookmarkService.selectResolutionCandidate(bookmark.id, candidate),
    onSuccess: async (updated) => {
      onOpenChange(false);
      if (updated.id !== bookmark.id) {
        toast({ title: "Already in your library", description: `This link was added to "${updated.title}".` });
        client.removeQueries({ queryKey: ["bookmark", bookmark.id] });
        onMoved(updated.id);
        await client.invalidateQueries({ queryKey: queryKeys.bookmarks.all });
        return;
      }
      toast({ title: "Match saved", description: updated.title });
      await refresh();
    },
    onError,
  });
  const keep = useMutation({
    mutationFn: () => bookmarkService.keepAsLink(bookmark.id),
    onSuccess: async () => { onOpenChange(false); toast({ title: "Kept as a link", description: "You can match it to a title at any time." }); await refresh(); },
    onError,
  });
  const retry = useMutation({
    mutationFn: async (screenshot?: File) => retryExtraction(bookmark.id, screenshot && await readScreenshot(screenshot)),
    onSuccess: async (result, screenshot) => {
      await refresh();
      if (result.status === "matched") { onOpenChange(false); toast({ title: "Title found" }); return; }
      // A picture that shows nothing leaves the titles that were offered before.
      if (!searched.current && (!screenshot || result.candidates.length)) setFound(result.candidates);
    },
  });
  // The link can be read while the person searches by name or chooses.
  const busy = search.isPending || choose.isPending || keep.isPending;
  const seconds = useSeconds(retry.isPending);
  useEffect(() => {
    if (!open) return;
    setFound(null); setSelected(null); setText(""); searched.current = false;
    if (retry.isPending) return;
    retry.reset();
    // Nothing to choose from yet, so opening this means "find it".
    if (!suggested.length && bookmark.metadata?.resolution_status !== "matched") retry.mutate(undefined);
    // Only opening it starts a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bookmark.id]);
  const choice = candidates.find((candidate) => keyOf(candidate) === selected);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Which title is this?</DialogTitle>
          <DialogDescription>
            {candidates.length ? "Pick the right one, or search by name." : "Search by name. Add a year in brackets to narrow it down, such as Dune (2021)."}
          </DialogDescription>
        </DialogHeader>
        {retry.isPending ? (
          <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
              <p className="flex-1 font-medium" role="status">{seconds < 20 ? "Searching for the title" : "Still searching"}</p>
              <span className="text-sm tabular-nums text-muted-foreground">{seconds}s</span>
            </div>
            <SearchProgress />
            <p className="text-sm text-muted-foreground">This can take up to a minute. You can also search by name below.</p>
          </div>
        ) : retry.isError ? (
          <Outcome failed title="The search didn't work" detail={retry.error instanceof ScreenshotError ? retry.error.message : getSafeErrorMessage(retry.error, "Please try again.")} />
        ) : retry.isSuccess && !retry.data.candidates.length && retry.data.status !== "matched" && !found?.length && (
          <Outcome title="No title found" detail={retry.variables ? "Nothing in the screenshot names a movie or series. Try one that shows its name, or search by name below." : "The link doesn't say what it is. Add a screenshot of the post, or search by name below."} />
        )}
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) search.mutate(text.trim()); }}>
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Movie or series name" aria-label="Movie or series name" className="h-11" />
          <Button type="submit" className="h-11" disabled={!text.trim() || busy} aria-label="Search titles">
            {search.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </Button>
        </form>
        {candidates.length > 0
          ? <CandidateGrid candidates={candidates} selectedKey={selected} onSelect={(candidate) => setSelected(keyOf(candidate))} />
          : found && search.isSuccess && <p className="py-4 text-center text-sm text-muted-foreground" role="status">No titles found.</p>}
        <div className="flex flex-col gap-2">
          <Button onClick={() => { if (choice) choose.mutate(choice); }} disabled={!choice || busy}>
            {choose.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Use this title"}
          </Button>
          <div className="flex flex-wrap gap-2">
            {!isConfirmed && (
              <>
                <input ref={picture} type="file" accept="image/*" className="hidden" aria-label="Screenshot" onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) { searched.current = false; retry.mutate(file); }
                }} />
                <Button variant="outline" className="flex-1" onClick={() => picture.current?.click()} disabled={busy || retry.isPending}>
                  <ImagePlus className="mr-2 h-4 w-4" />Add screenshot
                </Button>
              </>
            )}
            {!isConfirmed && (
              <Button variant="outline" className="flex-1" onClick={() => { searched.current = false; retry.mutate(undefined); }} disabled={busy || retry.isPending}>
                <RefreshCw className={`mr-2 h-4 w-4 ${retry.isPending ? "animate-spin" : ""}`} />{retry.isPending ? "Searching" : "Read the link again"}
              </Button>
            )}
            <Button variant="outline" className="flex-1" onClick={() => keep.mutate()} disabled={busy}>
              <LinkIcon className="mr-2 h-4 w-4" />None of these, keep as a link
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
