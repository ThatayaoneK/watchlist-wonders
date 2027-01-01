import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { episodeName, episodesUpTo, episodesWatched, episodeTotal, episodeUpdate, nthEpisode, type SeriesEpisodes } from "@watchmarks/shared/episodes";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { bookmarkService } from "@/services/bookmarks";
import type { Bookmark } from "@/types/database";

/** Where someone is in a series. */
export function EpisodeTracker({ bookmark, series }: { bookmark: Bookmark; series: SeriesEpisodes }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [chosen, setChosen] = useState<number | null>(null);
  const save = useMutation({
    mutationFn: (count: number) => bookmarkService.updateBookmark(bookmark.id, episodeUpdate(bookmark, series, count)),
    onSuccess: (updated) => queryClient.setQueryData(["bookmark", bookmark.id], updated),
    onError: () => toast({ title: "Couldn't save the episode", description: "Please try again.", variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["bookmarks"] }),
  });

  const total = episodeTotal(series);
  const watched = save.isPending ? save.variables : episodesWatched(bookmark, total);
  const last = nthEpisode(series, watched);
  const next = nthEpisode(series, watched + 1);
  const number = chosen ?? (next ?? last)?.season;
  const season = series.seasons.find((item) => item.number === number) ?? series.seasons[0];
  const before = episodesUpTo(series, { season: season.number, episode: 0 });

  return (
    <section aria-labelledby="episodes-title" className="space-y-4 rounded-sm border border-white/[0.10] bg-[#141414] p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[12rem] flex-1">
          <h3 id="episodes-title" className="text-sm font-semibold text-white">Episodes</h3>
          <p aria-live="polite" className="mt-1 text-sm text-white/70">{last ? next ? `You stopped at ${episodeName(last)}` : series.ended ? "You watched all of it" : "You are up to date" : "Not started"} · {watched} of {total}</p>
        </div>
        {next && <Button disabled={save.isPending} onClick={() => { setChosen(null); save.mutate(watched + 1); }}><Check className="mr-2 h-4 w-4" />I watched {episodeName(next)}</Button>}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-primary" style={{ width: `${(watched / total) * 100}%` }} /></div>
      {series.seasons.length > 1 && (
        <label className="flex items-center gap-3 text-sm text-white/60">
          Season
          <select value={season.number} onChange={(event) => setChosen(Number(event.target.value))} className="min-h-10 rounded-md border border-white/10 bg-[#19191c] px-2 text-sm text-white outline-none focus-visible:ring-2 focus-visible:ring-primary">
            {series.seasons.map((item) => <option key={item.number} value={item.number}>{item.number}</option>)}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: season.episodes }, (_, index) => {
          const nth = before + index + 1;
          const seen = nth <= watched;
          return (
            <button
              key={index}
              type="button"
              role="checkbox"
              aria-checked={seen}
              aria-label={`Season ${season.number}, episode ${index + 1}`}
              disabled={save.isPending}
              // Clicking the last watched one takes it off again.
              onClick={() => { setChosen(season.number); save.mutate(nth === watched ? nth - 1 : nth); }}
              className={`h-10 w-10 rounded-full text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white ${seen ? "bg-primary text-white hover:bg-primary/80" : "bg-white/10 text-white/70 hover:bg-white/20"}`}
            >
              {index + 1}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-white/50">Choose the last episode you watched. The ones before it count too.</p>
    </section>
  );
}
