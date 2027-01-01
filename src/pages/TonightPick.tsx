import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Film, Play, RefreshCw, Shuffle } from "lucide-react";
import { shortTitle } from "@watchmarks/shared/library";
import { PICK_TIMES, pickGenres, pickTitles, recentSkips, type Pick } from "@watchmarks/shared/picks";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useToast } from "@/hooks/use-toast";
import { storage } from "@/lib/storage";
import { cn, formatRuntime } from "@/lib/utils";
import { bookmarkService } from "@/services/bookmarks";

const SKIPS_KEY = "wm_pick_skips";
const FILTERS_KEY = "wm_pick_filters";
const TYPES: Record<string, string> = { movie: "Movie", series: "Series", episode: "Episode", doc: "Documentary", video: "Video" };

export default function TonightPick() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState(() => storage.get<{ minutes?: number; genre?: string }>(FILTERS_KEY, { fallback: {} }));
  const [skips, setSkips] = useState(() => storage.get<Record<string, number>>(SKIPS_KEY, { fallback: {}, validate: recentSkips }));
  const [page, setPage] = useState(0);
  const library = useQuery({ queryKey: ["bookmarks"], queryFn: () => bookmarkService.getBookmarks() });
  const genres = useMemo(() => pickGenres(library.data ?? []).slice(0, 12), [library.data]);
  const minutes = filters.minutes;
  // A genre that ran out must not keep the list empty without a chip to take it off.
  const genre = genres.includes(filters.genre ?? "") ? filters.genre : undefined;
  const picks = useMemo(() => pickTitles(library.data ?? [], { minutes, genre }, new Date(), new Set(Object.keys(skips))), [library.data, minutes, genre, skips]);
  const pages = Math.max(1, Math.ceil(picks.length / 3));
  const shown = picks.slice((page % pages) * 3, (page % pages) * 3 + 3);

  const choose = (next: typeof filters) => { setFilters(next); storage.set(FILTERS_KEY, next); setPage(0); };
  const keepSkips = (next: Record<string, number>) => { setSkips(next); storage.set(SKIPS_KEY, next); };
  const swap = ({ bookmark }: Pick) => {
    const before = skips;
    keepSkips({ ...skips, [bookmark.id]: Date.now() });
    toast({ title: `${shortTitle(bookmark.title)} is out for a week`, action: <Button size="sm" variant="outline" onClick={() => keepSkips(before)}>Undo</Button> });
  };
  const status = useMutation({
    mutationFn: ({ id, to }: { id: string; to: "watching" | "done" }) => bookmarkService.updateStatus(id, to),
    onSuccess: (bookmark, { to }) => toast({ title: to === "done" ? "Marked as watched" : "Added to Continue Watching", description: bookmark.title }),
    onError: () => toast({ title: "That change could not be saved", description: "Please try again.", variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["bookmarks"] }),
  });

  return (
    <main className="min-h-screen px-5 pb-28 pt-24 text-white sm:px-10 lg:px-14">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-bold sm:text-4xl">What to watch tonight</h1>
        <p className="mt-2 text-white/65">Picked from what you saved.</p>
        <div className="mt-7 space-y-5">
          <Choices title="How much time do you have?" options={PICK_TIMES.map((item) => ({ value: item.minutes, label: item.label }))} value={minutes} onPick={(value) => choose({ genre, minutes: value })} any="Any length" />
          {genres.length > 1 && <Choices title="What are you in the mood for?" options={genres.map((value) => ({ value, label: value }))} value={genre} onPick={(value) => choose({ minutes, genre: value })} any="Anything" />}
        </div>

        {library.isLoading ? <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
          : library.isError ? (
            <div role="alert" className="py-20 text-center"><p>Couldn't load your library.</p><Button className="mt-4" variant="outline" onClick={() => void library.refetch()}>Try again</Button></div>
          ) : shown.length === 0 ? (
            <div className="mt-10 rounded-xl border border-white/10 bg-white/[0.03] p-10 text-center">
              <p className="text-lg font-semibold">{minutes || genre ? "Nothing you saved fits this" : "Nothing to pick from yet"}</p>
              <p className="mx-auto mt-2 max-w-md text-white/65">{minutes || genre ? "Try more time or another genre." : Object.keys(skips).length ? "You swapped everything away this week." : "Save a movie or series first. Items that still need a title are not picked."}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                {(minutes || genre) ? <Button variant="outline" onClick={() => choose({})}>Show everything</Button>
                  : Object.keys(skips).length ? <Button variant="outline" onClick={() => keepSkips({})}>Bring them back</Button>
                  : <Button asChild><Link to="/new">Add a title</Link></Button>}
              </div>
            </div>
          ) : (
            <>
              <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {shown.map((pick) => <PickCard key={pick.bookmark.id} pick={pick} onSwap={() => swap(pick)} onStatus={(to) => status.mutate({ id: pick.bookmark.id, to })} busy={status.isPending} />)}
              </ul>
              {pages > 1 && <div className="mt-8 text-center"><Button variant="outline" size="lg" onClick={() => setPage(page + 1)}><RefreshCw className="mr-2 h-4 w-4" />Show others</Button></div>}
            </>
          )}
      </div>
    </main>
  );
}

function PickCard({ pick: { bookmark, reason }, onSwap, onStatus, busy }: { pick: Pick; onSwap: () => void; onStatus: (to: "watching" | "done") => void; busy: boolean }) {
  const picture = bookmark.backdrop_url ?? bookmark.poster_url;
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-white/[0.04]">
      <Link to={`/b/${bookmark.id}`} className="block outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
        <div className="relative aspect-video bg-white/[0.06]">
          {picture ? <img src={picture} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-white/30"><Film className="h-10 w-10" aria-hidden="true" /></div>}
          <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-xs"><Clock className="h-3 w-3" aria-hidden="true" />{bookmark.runtime_minutes ? formatRuntime(bookmark.runtime_minutes) : "Length unknown"}</span>
        </div>
        <div className="p-4 pb-0">
          <p className="text-xs font-medium text-[#C8A96B]">{reason}</p>
          <h2 className="mt-1 line-clamp-2 text-lg font-semibold">{shortTitle(bookmark.title)}</h2>
          <p className="text-sm text-white/60">{[TYPES[bookmark.type], bookmark.release_year].filter(Boolean).join(" · ")}</p>
        </div>
      </Link>
      <div className="mt-auto flex flex-wrap gap-2 p-4">
        <Button className="flex-1" onClick={() => onStatus("watching")} disabled={busy}><Play className="mr-2 h-4 w-4" />Start</Button>
        <Button variant="secondary" size="icon" onClick={() => onStatus("done")} disabled={busy} aria-label={`I already watched ${bookmark.title}`} title="Already watched"><Check className="h-4 w-4" /></Button>
        <Button variant="secondary" size="icon" onClick={onSwap} aria-label={`Not ${bookmark.title}, show another`} title="Not this one"><Shuffle className="h-4 w-4" /></Button>
      </div>
    </li>
  );
}

function Choices<T extends string | number>({ title, options, value, onPick, any }: { title: string; options: Array<{ value: T; label: string }>; value: T | undefined; onPick: (value: T | undefined) => void; any: string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm text-white/65">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {[{ value: undefined, label: any }, ...options].map((option) => (
          <button key={option.label} type="button" aria-pressed={value === option.value} onClick={() => onPick(option.value)}
            className={cn("min-h-10 rounded-full border px-4 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary", value === option.value ? "border-transparent bg-white text-black" : "border-white/15 text-white/80 hover:bg-white/10")}>
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
