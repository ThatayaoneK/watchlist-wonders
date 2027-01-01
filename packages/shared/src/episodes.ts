import type { Bookmark } from "./database";
import { buildLifecycleUpdate } from "./lifecycle";

/** The seasons of a series with the episodes that are out. */
export interface SeriesEpisodes { seasons: Array<{ number: number; episodes: number }>; /** True when no more will be made. */ ended: boolean }
export interface EpisodeRef { season: number; episode: number }

/** Reads TMDB's answer about a series. Specials do not count, and neither do episodes that are still to come. */
export function seriesEpisodes(detail: Record<string, unknown>): SeriesEpisodes | null {
  const latest = (detail.last_episode_to_air ?? {}) as { season_number?: unknown; episode_number?: unknown };
  const seasons = (Array.isArray(detail.seasons) ? detail.seasons as Array<{ season_number?: unknown; episode_count?: unknown }> : []).flatMap(({ season_number: number, episode_count: episodes }) => {
    if (!Number.isInteger(number) || !Number.isInteger(episodes) || Number(number) < 1) return [];
    if (Number.isInteger(latest.season_number) && Number(number) > Number(latest.season_number)) return [];
    // Some series number their episodes from the start of the show, so the latest number only ever lowers the count.
    const out = number === latest.season_number && Number.isInteger(latest.episode_number) ? Math.min(Number(episodes), Number(latest.episode_number)) : Number(episodes);
    return out > 0 ? [{ number: Number(number), episodes: out }] : [];
  }).sort((left, right) => left.number - right.number);
  return seasons.length ? { seasons, ended: detail.status === "Ended" || detail.status === "Canceled" } : null;
}

export const episodeTotal = ({ seasons }: SeriesEpisodes): number => seasons.reduce((sum, season) => sum + season.episodes, 0);

/** Which episode is the nth of the whole series. Null before the first and after the last. */
export function nthEpisode({ seasons }: SeriesEpisodes, nth: number): EpisodeRef | null {
  if (nth < 1) return null;
  let left = nth;
  for (const season of seasons) {
    if (left <= season.episodes) return { season: season.number, episode: left };
    left -= season.episodes;
  }
  return null;
}

/** How many episodes someone has seen who watched everything up to and including this one. */
export function episodesUpTo({ seasons }: SeriesEpisodes, { season, episode }: EpisodeRef): number {
  return seasons.filter((item) => item.number < season).reduce((sum, item) => sum + item.episodes, 0) + episode;
}

export const episodeName = ({ season, episode }: EpisodeRef): string => `S${season} E${episode}`;

const count = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0);

/** How many episodes of a series were watched. Marking the whole series as watched counts as all of them. */
export function episodesWatched(bookmark: Bookmark, total = count(bookmark.metadata?.total_episodes)): number {
  const watched = count(bookmark.metadata?.episodes_watched);
  if (bookmark.status === "done") return total || watched;
  return total ? Math.min(watched, total) : watched;
}

/** For a poster: how far someone is, or null when there is nothing to show. */
export function episodeProgress(bookmark: Bookmark): { watched: number; total: number } | null {
  const total = count(bookmark.metadata?.total_episodes);
  const watched = episodesWatched(bookmark);
  return bookmark.type === "series" && bookmark.status === "watching" && total && watched ? { watched, total } : null;
}

/** The edit for having watched this many. The first starts the series, and the last ends it unless more will be made. */
export function episodeUpdate(bookmark: Bookmark, series: SeriesEpisodes, watched: number, now = new Date()): Partial<Bookmark> {
  const total = episodeTotal(series);
  const seen = Math.max(0, Math.min(watched, total));
  const status = seen === 0 ? "backlog" : seen === total && series.ended ? "done" : "watching";
  const update = buildLifecycleUpdate(bookmark, status, now);
  return {
    ...update,
    ...(status === "watching" ? { progress_percent: Math.max(1, Math.round((seen / total) * 100)) } : {}),
    metadata: { ...update.metadata, episodes_watched: seen, total_episodes: total },
  };
}
