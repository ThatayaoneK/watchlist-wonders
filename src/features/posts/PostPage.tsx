import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Film, Loader2, Plus, RefreshCw } from "lucide-react";
import {
  isReading, isTitleSaved, openTitles, postProblem, postReadFrom, POST_SECTIONS, readSummary, saveSummary, titlesToSuggest,
  type PostTitle, type ReviewPostRequest, type SourcePost,
} from "@watchmarks/shared/posts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { queryKeys } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { readPost, reviewPost } from "@/services/functions";
import { postSource } from "./names";
import { FindTitleDialog, PasteDialog, type PasteKind } from "./PostDialogs";
import { usePost, useSavedIds } from "./usePosts";

const Page = ({ children }: { children: ReactNode }) => <main className="mx-auto min-h-screen max-w-3xl px-5 pb-52 pt-28 text-white">{children}</main>;

export default function PostPage() {
  const { id = "" } = useParams();
  const { post, failed } = usePost(id);
  if (post) return <Review key={post.id} post={post} />;
  if (failed) return <Page><p role="alert">Could not load this post. Check your connection and try again.</p></Page>;
  if (post === undefined) return <Page><Loader2 className="h-6 w-6 animate-spin text-white/50" aria-label="Loading post" /></Page>;
  return <Page><h1 className="text-2xl font-bold">This post is no longer here</h1><Button asChild className="mt-5"><Link to="/library">Go to your library</Link></Button></Page>;
}

/** The post as it was saved, and the titles it names. Leaving keeps everything, so a choice can be made later. */
function Review({ post }: { post: SourcePost }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { toast } = useToast();
  const library = useSavedIds(post.bookmarkIds);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [finding, setFinding] = useState<PostTitle | "new" | null>(null);
  const [pasting, setPasting] = useState<PasteKind | null>(null);
  const [now, setNow] = useState(Date.now);
  const offered = useRef(new Set<string>());

  const reading = isReading(post, now);
  useEffect(() => { if (post.extraction.status !== "processing") return; const timer = window.setInterval(() => setNow(Date.now()), 5000); return () => window.clearInterval(timer); }, [post.extraction.status]);
  // Every title is suggested once. What the person unticks stays that way when more titles come in.
  useEffect(() => {
    if (!library.ready) return;
    const fresh = titlesToSuggest(post, library.ids).filter((title) => !offered.current.has(title));
    if (!fresh.length) return;
    fresh.forEach((title) => offered.current.add(title));
    setChosen((current) => new Set([...current, ...fresh]));
  }, [post, library]);

  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: queryKeys.posts }), client.invalidateQueries({ queryKey: queryKeys.bookmarks.all })]);
  const onError = (error: unknown) => toast({ title: "That didn't work", description: getSafeErrorMessage(error, "Nothing was lost. Please try again."), variant: "destructive" });
  const change = useMutation({
    mutationFn: (request: ReviewPostRequest) => reviewPost(request),
    onSuccess: (result, request) => {
      if (request.action === "save") { toast({ title: saveSummary(result) }); setChosen(new Set()); }
      if (request.action === "delete") { toast({ title: "Post deleted", description: "Titles you saved from it stay in your library." }); navigate("/library", { replace: true }); }
      if (request.action === "match" || request.action === "add") {
        setFinding(null);
        if (result.titleId) { const added = result.titleId; offered.current.add(added); setChosen((current) => new Set([...current, added])); }
      }
      void refresh();
    },
    onError,
  });
  const read = useMutation({
    mutationFn: ({ kind, text }: { kind?: PasteKind; text?: string }) => readPost({ postId: post.id, ...(kind ? { method: kind } : {}), ...(text ? { text } : {}) }),
    onSuccess: (result) => { setPasting(null); const summary = readSummary(result); if (summary) toast({ title: summary }); void refresh(); },
    onError,
  });

  const busy = change.isPending || read.isPending || reading;
  const open = openTitles(post, library.ids);
  const savable = open.filter((title) => title.match);
  const selected = savable.filter((title) => chosen.has(title.id));
  const removed = post.titles.filter((title) => title.status === "rejected");
  const problem = postProblem(post, now);
  const from = postReadFrom(post);
  const toggle = (title: string) => setChosen((current) => { const next = new Set(current); if (!next.delete(title)) next.add(title); return next; });

  return (
    <Page>
      <header className="flex gap-4">
        {post.thumbnailUrl && <img src={post.thumbnailUrl} alt="" referrerPolicy="no-referrer" className="h-28 w-20 shrink-0 rounded-md bg-white/5 object-cover" onError={(event) => { event.currentTarget.hidden = true; }} />}
        <div className="min-w-0">
          <p className="text-sm text-white/60">{postSource(post)}</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{post.titles.length > 1 ? `${post.titles.length} titles in this post` : post.titles.length ? "One title in this post" : "Saved post"}</h1>
          {post.url && <a href={post.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-9 items-center gap-1.5 text-sm text-primary hover:underline"><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />Open the original</a>}
        </div>
      </header>

      <Words label="Caption" text={post.caption} />
      <Words label="Comments you added" text={post.comments} />
      <Words label="Transcript you added" text={post.transcript} />
      {from && <p className="mt-3 text-xs text-white/50">{from}</p>}

      {reading && <p role="status" className="mt-6 flex items-center gap-2 text-sm text-white/70"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Looking for titles. You can leave this page.</p>}
      {problem && !busy && (
        <div role="alert" className="mt-6 rounded-xl border border-amber-200/25 bg-amber-200/[0.06] p-4 text-sm">
          <p>{problem}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => read.mutate({})}>Try again</Button>
            {!post.caption && <Button size="sm" variant="outline" onClick={() => setPasting("caption")}>Paste the caption</Button>}
          </div>
        </div>
      )}

      {savable.length > 1 && (
        <div className="mt-8 flex items-center justify-between text-sm">
          <span className="text-white/60" aria-live="polite">{selected.length} of {savable.length} selected</span>
          <button type="button" className="min-h-9 text-primary hover:underline" onClick={() => setChosen(new Set(selected.length === savable.length ? [] : savable.map((title) => title.id)))}>
            {selected.length === savable.length ? "Select none" : "Select all"}
          </button>
        </div>
      )}
      {POST_SECTIONS.map(({ label, methods }) => {
        const titles = post.titles.filter((title) => title.status !== "rejected" && methods.includes(title.method));
        return titles.length > 0 && (
          <section key={label} className="mt-5" aria-label={label}>
            <h2 className="text-sm font-semibold text-white/70">{label}</h2>
            <ul className="mt-2 space-y-2">
              {titles.map((title) => (
                <TitleRow key={title.id} title={title} saved={isTitleSaved(title, library.ids)} chosen={chosen.has(title.id)} disabled={busy}
                  onToggle={() => toggle(title.id)} onFind={() => setFinding(title)} onRemove={() => change.mutate({ postId: post.id, action: "reject", titleId: title.id })} />
              ))}
            </ul>
          </section>
        );
      })}
      {!post.titles.length && !busy && !problem && <p className="mt-8 rounded-xl border border-white/10 bg-white/[0.03] p-6 text-center text-white/60">No titles were found in this post. Its words are kept, and you can search for them.</p>}

      {removed.length > 0 && (
        <section className="mt-6" aria-label="Removed">
          <h2 className="text-sm font-semibold text-white/50">Removed</h2>
          <ul className="mt-1">
            {removed.map((title) => (
              <li key={title.id} className="flex min-h-10 items-center justify-between gap-3 text-sm text-white/50">
                <span className="truncate">{title.title}</span>
                <button type="button" disabled={busy} className="text-primary hover:underline" onClick={() => change.mutate({ postId: post.id, action: "restore", titleId: title.id })}>Put back</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8" aria-label="More">
        <h2 className="text-sm font-semibold text-white/70">Missing something?</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setFinding("new")}><Plus className="mr-1.5 h-4 w-4" />Add a title</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setPasting("comment")}>Add titles from comments</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setPasting("transcript")}>Add a transcript</Button>
          {!post.caption && <Button variant="outline" size="sm" disabled={busy} onClick={() => setPasting("caption")}>Paste the caption</Button>}
          {(post.url || post.caption) && !problem && <Button variant="outline" size="sm" disabled={busy} onClick={() => read.mutate({})}><RefreshCw className={cn("mr-1.5 h-4 w-4", read.isPending && "animate-spin")} />Read it again</Button>}
        </div>
        <button type="button" disabled={busy} className="mt-6 min-h-9 text-sm text-white/50 hover:text-destructive"
          onClick={() => { if (window.confirm("Delete this post and its caption? Titles you saved from it stay in your library.")) change.mutate({ postId: post.id, action: "delete" }); }}>
          Delete this post
        </button>
      </section>

      {open.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 border-t border-white/10 bg-background py-3 pl-5 pr-16 md:bottom-0 md:pr-5">
          <div className="mx-auto flex max-w-3xl gap-3">
            {post.review === "open" && <Button variant="outline" disabled={busy} onClick={() => change.mutate({ postId: post.id, action: "close" }, { onSuccess: () => navigate("/library") })}>Not now</Button>}
            <Button className="flex-1" disabled={busy || !selected.length} onClick={() => change.mutate({ postId: post.id, action: "save", titleIds: selected.map((title) => title.id) })}>
              {change.isPending && change.variables?.action === "save" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving</> : selected.length ? `Save ${selected.length} ${selected.length === 1 ? "title" : "titles"}` : "Choose titles to save"}
            </Button>
          </div>
        </div>
      )}

      <FindTitleDialog open={finding !== null} title={finding === "new" ? null : finding} busy={change.isPending} onOpenChange={(value) => { if (!value) setFinding(null); }}
        onChoose={(choice) => change.mutate(finding && finding !== "new" ? { postId: post.id, action: "match", titleId: finding.id, choice } : { postId: post.id, action: "add", choice })} />
      <PasteDialog kind={pasting} busy={read.isPending} readable={post.commentsReadable} onOpenChange={(value) => { if (!value) setPasting(null); }} onRead={(kind, text) => read.mutate({ kind, text })} />
    </Page>
  );
}

function Words({ label, text }: { label: string; text: string | null }) {
  const [whole, setWhole] = useState(false);
  if (!text) return null;
  const isLong = text.length > 220 || text.split("\n").length > 4;
  return (
    <section className="mt-5" aria-label={label}>
      <h2 className="text-sm font-semibold text-white/70">{label}</h2>
      <p className={cn("mt-1.5 whitespace-pre-wrap break-words text-sm text-white/85", !whole && isLong && "line-clamp-4")}>{text}</p>
      {isLong && <button type="button" aria-expanded={whole} className="min-h-9 text-sm text-primary hover:underline" onClick={() => setWhole(!whole)}>{whole ? "Show less" : "Show all"}</button>}
    </section>
  );
}

function TitleRow({ title, saved, chosen, disabled, onToggle, onFind, onRemove }: {
  title: PostTitle; saved: boolean; chosen: boolean; disabled: boolean; onToggle: () => void; onFind: () => void; onRemove: () => void;
}) {
  const { match } = title;
  const name = match?.title ?? title.title;
  const kind = (match?.mediaType ?? title.mediaType) === "tv" ? "Series" : (match?.mediaType ?? title.mediaType) === "movie" ? "Movie" : null;
  const active = chosen && !saved && Boolean(match);
  const details = (
    <>
      <span className="grid h-[84px] w-14 shrink-0 place-items-center overflow-hidden rounded bg-white/[0.07]">
        {match?.posterUrl ? <img src={match.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Film className="h-5 w-5 text-white/30" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-snug">{name}</span>
        <span className="block text-sm text-white/60">{[kind, match?.releaseYear ?? title.releaseYear].filter(Boolean).join(", ")}</span>
        {title.mention && title.mention.toLowerCase() !== name.toLowerCase() && <span className="block truncate text-xs text-white/45">In the post: “{title.mention}”</span>}
        <span className={cn("mt-0.5 block text-sm", saved ? "text-emerald-300" : !match || !title.certain ? "text-amber-200" : "text-white/60")}>
          {saved ? "In your library" : !match ? "Not found. Search for it" : title.certain ? "Matched" : "Please check this match"}
        </span>
      </span>
    </>
  );
  return (
    <li className={cn("rounded-xl border bg-white/[0.03]", active ? "border-primary" : "border-white/10")}>
      {saved ? <Link to={`/b/${title.bookmarkId}`} className="flex items-center gap-3 p-3">{details}</Link> : (
        <button type="button" disabled={disabled} className="flex w-full items-center gap-3 rounded-xl p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          {...(match ? { role: "checkbox", "aria-checked": active, onClick: onToggle } : { onClick: onFind })} aria-label={match ? name : `Find ${name}`}>
          {details}
          {match && <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border", active ? "border-primary bg-primary" : "border-white/35")}>{active && <Check className="h-4 w-4" aria-hidden="true" />}</span>}
        </button>
      )}
      {!saved && (
        <div className="flex gap-5 px-3 pb-2 text-sm">
          <button type="button" disabled={disabled} className="min-h-9 text-primary hover:underline" onClick={onFind} aria-label={`Change the match of ${name}`}>{match ? "Wrong title?" : "Search"}</button>
          <button type="button" disabled={disabled} className="min-h-9 text-white/55 hover:text-white" onClick={onRemove} aria-label={`Remove ${name}`}>Remove</button>
        </div>
      )}
    </li>
  );
}
