import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { MAX_PASTED_TEXT, type PostMatch, type PostTitle } from "@watchmarks/shared/posts";
import { CandidateGrid } from "@/components/bookmarks/CandidateGrid";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { EnrichmentMatchCandidate } from "@/lib/enrichmentSmartFill";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { searchTitles } from "@/services/functions";

type Choice = Pick<PostMatch, "tmdbId" | "mediaType">;
const asCandidate = (item: PostMatch): EnrichmentMatchCandidate => ({ ...item, contentType: item.mediaType === "tv" ? "series" : "movie" }) as EnrichmentMatchCandidate;

/** Finds the title for one line of a post, or adds one that was missed. */
export function FindTitleDialog({ title, open, busy, onOpenChange, onChoose }: {
  /** Null adds a title. */
  title: PostTitle | null;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (choice: Choice) => void;
}) {
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const search = useMutation({ mutationFn: searchTitles, onSuccess: () => setSelected(null) });
  const { reset } = search;
  useEffect(() => { if (open) { setText(title && !title.match ? title.title : ""); setSelected(null); reset(); } }, [open, title, reset]);
  const known = title ? [...(title.match ? [title.match] : []), ...title.options].map(asCandidate) : [];
  const candidates = search.data ?? known;
  const choice = candidates.find((item) => `${item.tmdbId}-${item.mediaType}` === selected);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title ? "Which title is this?" : "Add a title"}</DialogTitle>
          <DialogDescription>{title?.mention ? `The post says “${title.mention}”.` : "Search for a movie or series the post names."}</DialogDescription>
        </DialogHeader>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) search.mutate(text.trim()); }}>
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Movie or series name" aria-label="Movie or series name" className="h-11" />
          <Button type="submit" className="h-11" disabled={!text.trim() || search.isPending} aria-label="Search titles">
            {search.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </Button>
        </form>
        {search.isError && <p role="alert" className="text-sm text-destructive">{getSafeErrorMessage(search.error, "Could not search. Please try again.")}</p>}
        {candidates.length > 0
          ? <CandidateGrid candidates={candidates} selectedKey={selected} onSelect={(item) => setSelected(`${item.tmdbId}-${item.mediaType}`)} />
          : search.isSuccess && <p className="py-4 text-center text-sm text-muted-foreground" role="status">No titles found.</p>}
        <Button disabled={!choice || busy} onClick={() => { if (choice) onChoose({ tmdbId: choice.tmdbId, mediaType: choice.mediaType }); }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : title ? "Use this title" : "Add to the list"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

export type PasteKind = "caption" | "comment" | "transcript";
const PASTE: Record<PasteKind, { title: string; help: string; label: string }> = {
  caption: { title: "Paste the caption", help: "Copy the text of the post from the app it is in.", label: "Caption" },
  comment: { title: "Add titles from comments", help: "Watchmarks can't open the comments of this post. Copy the ones that name titles and paste them here.", label: "Comments" },
  transcript: { title: "Add titles from a transcript", help: "Watchmarks did not listen to the video. Paste what is said in it, for example from the app's own transcript.", label: "Transcript" },
};

export function PasteDialog({ kind, busy, readable, onOpenChange, onRead }: {
  kind: PasteKind | null;
  busy: boolean;
  /** The platform gives Watchmarks the comments itself. */
  readable: boolean;
  onOpenChange: (open: boolean) => void;
  onRead: (kind: PasteKind, text?: string) => void;
}) {
  const [text, setText] = useState("");
  useEffect(() => { if (kind) setText(""); }, [kind]);
  const words = PASTE[kind ?? "caption"];
  const official = kind === "comment" && readable;
  return (
    <Dialog open={kind !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>{official ? "Read the top comments from YouTube, or paste the ones you want." : words.help}</DialogDescription>
        </DialogHeader>
        {official && <Button variant="outline" disabled={busy} onClick={() => onRead("comment")}>Read the top comments</Button>}
        <Textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={MAX_PASTED_TEXT} rows={8} aria-label={words.label} />
        <Button disabled={!text.trim() || busy} onClick={() => { if (kind) onRead(kind, text.trim()); }}>
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Looking for titles</> : "Find titles"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
