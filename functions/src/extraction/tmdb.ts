import type { Fetcher, MediaKind } from "./types";

const API = "https://api.themoviedb.org/3";
const IMAGES = "https://image.tmdb.org/t/p";

export class TmdbUnavailableError extends Error {
  constructor() {
    super("The title database is unavailable.");
    this.name = "TmdbUnavailableError";
  }
}

type Json = Record<string, unknown>;

export interface TmdbTitle {
  tmdbId: number;
  mediaType: MediaKind;
  title: string;
  originalTitle: string | null;
  alternativeTitles: string[];
  year: number | null;
  description: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  voteAverage: number | null;
  voteCount: number;
  popularity: number;
}

export interface TmdbDetails {
  runtimeMinutes: number | null;
  genres: string[];
  imdbId: string | null;
}

export interface TmdbEpisode { season: number; episode: number; title: string | null; runtimeMinutes: number | null }

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const image = (path: unknown, size: string): string | null => (text(path) ? `${IMAGES}/${size}${path}` : null);

export function toTmdbTitle(raw: Json, fallbackType?: MediaKind): TmdbTitle | null {
  const mediaType = raw.media_type === "movie" || raw.media_type === "tv" ? raw.media_type : raw.media_type === undefined ? fallbackType : undefined;
  const title = text(raw.title) ?? text(raw.name);
  const tmdbId = number(raw.id);
  if (!mediaType || !title || !Number.isInteger(tmdbId) || tmdbId <= 0 || raw.adult === true) return null;
  const year = Number((text(raw.release_date) ?? text(raw.first_air_date) ?? "").slice(0, 4));
  return {
    tmdbId, mediaType, title: title.slice(0, 300),
    originalTitle: (text(raw.original_title) ?? text(raw.original_name))?.slice(0, 300) ?? null,
    alternativeTitles: [],
    year: year >= 1880 ? year : null,
    description: text(raw.overview),
    posterUrl: image(raw.poster_path, "w500"),
    backdropUrl: image(raw.backdrop_path, "w1280"),
    voteAverage: number(raw.vote_average) || null,
    voteCount: number(raw.vote_count),
    popularity: number(raw.popularity),
  };
}

export interface TmdbClient {
  search(query: string, hint: { mediaType: MediaKind | null; year: number | null }): Promise<TmdbTitle[]>;
  byImdbId(imdbId: string): Promise<{ title: TmdbTitle; episode: TmdbEpisode | null } | null>;
  byId(mediaType: MediaKind, id: number): Promise<{ title: TmdbTitle; details: TmdbDetails } | null>;
  episode(showId: number, season: number, episode: number): Promise<TmdbEpisode | null>;
  /** Names a title has in other countries. */
  alternativeTitles(mediaType: MediaKind, id: number): Promise<string[]>;
}

export function createTmdbClient(fetcher: Fetcher, apiKey: string): TmdbClient {
  const get = async (path: string, params: Record<string, string> = {}): Promise<Json | null> => {
    const url = new URL(`${API}${path}`);
    url.searchParams.set("api_key", apiKey);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetcher(url.toString(), { timeoutMs: 8000 });
        if (response.status === 404) return null;
        if (response.status >= 200 && response.status < 300) return JSON.parse(response.text()) as Json;
        if (response.status !== 429 && response.status < 500) break;
      } catch { /* retry once, then report the outage */ }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
    }
    throw new TmdbUnavailableError();
  };
  const list = (value: unknown, type?: MediaKind): TmdbTitle[] => (Array.isArray(value) ? value : [])
    .map((item) => toTmdbTitle((item ?? {}) as Json, type)).filter((item): item is TmdbTitle => item !== null);

  const byId: TmdbClient["byId"] = async (mediaType, id) => {
    const raw = await get(`/${mediaType}/${id}`, { append_to_response: "external_ids" });
    const title = raw && toTmdbTitle({ ...raw, media_type: mediaType });
    if (!raw || !title) return null;
    const runtimes = Array.isArray(raw.episode_run_time) ? raw.episode_run_time : [];
    const runtime = mediaType === "tv" ? runtimes.find((value) => number(value) > 0) : raw.runtime;
    const genres = Array.isArray(raw.genres) ? raw.genres.map((genre) => text((genre as Json | null)?.name)) : [];
    return {
      title,
      details: {
        runtimeMinutes: number(runtime) > 0 ? Math.trunc(number(runtime)) : null,
        genres: genres.filter((name): name is string => name !== null).slice(0, 20),
        imdbId: text((raw.external_ids as Json | undefined)?.imdb_id) ?? text(raw.imdb_id),
      },
    };
  };

  return {
    byId,
    async search(query, hint) {
      const base = { query, include_adult: "false" };
      const multi = list((await get("/search/multi", base))?.results);
      if (!hint.year) return multi;
      // Popular namesakes push older films off the first page of a general search.
      const types: MediaKind[] = hint.mediaType ? [hint.mediaType] : ["movie", "tv"];
      const byYear = await Promise.all(types.map(async (type) => list((await get(`/search/${type}`, {
        ...base, [type === "movie" ? "primary_release_year" : "first_air_date_year"]: String(hint.year),
      }))?.results, type)));
      return [...multi, ...byYear.flat()];
    },
    async byImdbId(imdbId) {
      const found = await get(`/find/${encodeURIComponent(imdbId)}`, { external_source: "imdb_id" });
      if (!found) return null;
      const title = list(found.movie_results, "movie")[0] ?? list(found.tv_results, "tv")[0];
      if (title) return { title, episode: null };
      const raw = (Array.isArray(found.tv_episode_results) ? found.tv_episode_results[0] : null) as Json | null;
      const show = raw && number(raw.show_id) ? await byId("tv", number(raw.show_id)) : null;
      if (!raw || !show) return null;
      return {
        title: show.title,
        episode: {
          season: number(raw.season_number), episode: number(raw.episode_number),
          title: text(raw.name), runtimeMinutes: number(raw.runtime) || null,
        },
      };
    },
    async alternativeTitles(mediaType, id) {
      const raw = await get(`/${mediaType}/${id}/alternative_titles`);
      const found = raw?.titles ?? raw?.results;
      return (Array.isArray(found) ? found : []).map((item) => text((item as Json | null)?.title)).filter((item): item is string => item !== null).slice(0, 60);
    },
    async episode(showId, season, episode) {
      const raw = await get(`/tv/${showId}/season/${season}/episode/${episode}`);
      return raw ? { season, episode, title: text(raw.name), runtimeMinutes: number(raw.runtime) || null } : null;
    },
  };
}
