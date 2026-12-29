import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link as LinkIcon, Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CandidateGrid } from "@/components/bookmarks/CandidateGrid";
import { useToast } from "@/hooks/use-toast";
import { parseMatchCandidates, type EnrichmentMatchCandidate } from "@/lib/enrichmentSmartFill";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { queryKeys } from "@/lib/queryKeys";
import { bookmarkService } from "@/services/bookmarks";
import { retryExtraction, searchTitles } from "@/services/functions";
import type { Bookmark } from "@/types/database";

const keyOf = (candidate: EnrichmentMatchCandidate) => `${candidate.tmdbId}-${candidate.mediaType}`;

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

  useEffect(() => { if (open) { setFound(null); setSelected(null); setText(""); } }, [open, bookmark.id]);

  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["bookmark", bookmark.id] }),
      client.invalidateQueries({ queryKey: queryKeys.bookmarks.all }),
    ]);
  };
  const onError = (error: unknown) => {
    toast({ title: "That didn't work", description: getSafeErrorMessage(error, "Please try again."), variant: "destructive" });
  };
  const search = useMutation({ mutationFn: searchTitles, onSuccess: (items) => { setFound(items); setSelected(null); }, onError });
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
    mutationFn: () => retryExtraction(bookmark.id),
    onSuccess: async (result) => {
      await refresh();
      if (result.status === "matched") { onOpenChange(false); toast({ title: "Title found" }); return; }
      setFound(result.candidates);
      toast({ title: result.candidates.length ? "Here is what we found" : "Still no title found", description: result.candidates.length ? undefined : "Search for the title instead, or keep this as a link." });
    },
    onError,
  });
  const busy = search.isPending || choose.isPending || keep.isPending || retry.isPending;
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
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) search.mutate(text.trim()); }}>
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Movie or series name" aria-label="Movie or series name" className="h-11" />
          <Button type="submit" className="h-11" disabled={!text.trim() || busy} aria-label="Search titles">
            {search.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </Button>
        </form>
        {candidates.length > 0
          ? <CandidateGrid candidates={candidates} selectedKey={selected} onSelect={(candidate) => setSelected(keyOf(candidate))} />
          : found && <p className="py-4 text-center text-sm text-muted-foreground" role="status">No titles found.</p>}
        <div className="flex flex-col gap-2">
          <Button onClick={() => { if (choice) choose.mutate(choice); }} disabled={!choice || busy}>
            {choose.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Use this title"}
          </Button>
          <div className="flex flex-wrap gap-2">
            {!isConfirmed && (
              <Button variant="outline" className="flex-1" onClick={() => retry.mutate()} disabled={busy}>
                <RefreshCw className={`mr-2 h-4 w-4 ${retry.isPending ? "animate-spin" : ""}`} />Read the link again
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
