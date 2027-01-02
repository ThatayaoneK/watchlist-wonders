/** Offline stand-in for TMDB and the content sites, shared by the extraction tests. */
import type { Fetcher } from "./types";

type Row = { id: number; media_type: "movie" | "tv"; title: string; original?: string; date: string; votes: number; overview?: string; imdb?: string; alternatives?: string[] };

export const CATALOG: Row[] = [
  { id: 157336, media_type: "movie", title: "Interstellar", date: "2014-11-05", votes: 36000, imdb: "tt0816692" },
  { id: 438631, media_type: "movie", title: "Dune", date: "2021-09-15", votes: 13000 },
  { id: 841, media_type: "movie", title: "Dune", date: "1984-12-14", votes: 3100 },
  { id: 693134, media_type: "movie", title: "Dune: Part Two", date: "2024-02-27", votes: 7000, imdb: "tt15239678" },
  { id: 335984, media_type: "movie", title: "Blade Runner 2049", date: "2017-10-04", votes: 14000 },
  { id: 78, media_type: "movie", title: "Blade Runner", date: "1982-06-25", votes: 14000 },
  { id: 530915, media_type: "movie", title: "1917", date: "2019-12-25", votes: 12000 },
  { id: 666277, media_type: "movie", title: "Past Lives", date: "2023-06-02", votes: 2200 },
  { id: 111, media_type: "movie", title: "Past Lives", date: "2002-01-01", votes: 3 },
  { id: 872585, media_type: "movie", title: "Oppenheimer", date: "2023-07-19", votes: 9900 },
  { id: 119051, media_type: "tv", title: "Wednesday", date: "2022-11-23", votes: 9000 },
  { id: 1396, media_type: "tv", title: "Breaking Bad", date: "2008-01-20", votes: 15000, imdb: "tt0903747" },
  { id: 136315, media_type: "tv", title: "The Bear", date: "2022-06-23", votes: 1200 },
  { id: 500, media_type: "movie", title: "The Bear", date: "1988-10-19", votes: 700 },
  { id: 496243, media_type: "movie", title: "Parasite", original: "기생충", date: "2019-05-30", votes: 18000 },
  { id: 7001, media_type: "tv", title: "The Good Daughter", date: "2012-01-01", votes: 1 },
  { id: 7002, media_type: "tv", title: "The Good Daughter", date: "2026-10-01", votes: 62, overview: "Sisters Charlotte and Samantha Quinn have spent twenty-eight years trying to piece together the lives fractured by a single night of violence." },
  { id: 7003, media_type: "movie", title: "The Good Daughter", date: "2026-02-01", votes: 8 },
  { id: 2288, media_type: "tv", title: "Prison Break", date: "2005-08-29", votes: 5300 },
  { id: 70523, media_type: "tv", title: "Dark", date: "2017-12-01", votes: 7100 },
  { id: 95396, media_type: "tv", title: "Severance", date: "2022-02-17", votes: 3200 },
  { id: 100088, media_type: "tv", title: "The Last of Us", date: "2023-01-15", votes: 6400 },
  { id: 71446, media_type: "tv", title: "Money Heist", original: "La Casa de Papel", date: "2017-05-02", votes: 19000 },
  { id: 11324, media_type: "movie", title: "Shutter Island", date: "2010-02-14", votes: 24000, alternatives: ["La isla siniestra"] },
  { id: 900, media_type: "movie", title: "Home", date: "2015-03-18", votes: 3000 },
];

const tmdbRow = (row: Row) => ({
  id: row.id, media_type: row.media_type, overview: row.overview ?? "", poster_path: `/${row.id}.jpg`, backdrop_path: `/${row.id}-b.jpg`, vote_count: row.votes, popularity: 1,
  ...(row.media_type === "movie"
    ? { title: row.title, original_title: row.original ?? row.title, release_date: row.date }
    : { name: row.title, original_name: row.original ?? row.title, first_air_date: row.date }),
});
const words = (value: string) => new Set(value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" "));

function tmdb(url: URL): { status: number; body: unknown } {
  const path = url.pathname.replace("/3", "");
  const search = path.match(/^\/search\/(multi|movie|tv)$/)?.[1];
  if (search) {
    const query = [...words(url.searchParams.get("query") ?? "")];
    const year = url.searchParams.get("primary_release_year") ?? url.searchParams.get("first_air_date_year");
    const results = CATALOG.filter((row) => (search === "multi" || row.media_type === search) && (!year || row.date.startsWith(year)))
      .filter((row) => query.every((word) => words([row.title, row.original, ...(row.alternatives ?? [])].join(" ")).has(word)));
    return { status: 200, body: { results: results.map(tmdbRow) } };
  }
  const found = path.match(/^\/find\/(tt\d+)$/)?.[1];
  if (found === "tt2301451") {
    return { status: 200, body: { tv_episode_results: [{ show_id: 1396, season_number: 5, episode_number: 14, name: "Ozymandias", runtime: 48 }] } };
  }
  if (found) {
    const row = CATALOG.find((item) => item.imdb === found);
    return { status: 200, body: { [`${row?.media_type ?? "movie"}_results`]: row ? [tmdbRow(row)] : [] } };
  }
  const episode = path.match(/^\/tv\/(\d+)\/season\/(\d+)\/episode\/(\d+)$/);
  if (episode) return { status: 200, body: { name: `Episode ${episode[3]}`, runtime: 30 } };
  const names = path.match(/^\/(movie|tv)\/(\d+)\/alternative_titles$/);
  if (names) return { status: 200, body: { [names[1] === "tv" ? "results" : "titles"]: (CATALOG.find((item) => item.id === Number(names[2]))?.alternatives ?? []).map((title) => ({ title })) } };
  const detail = path.match(/^\/(movie|tv)\/(\d+)$/);
  const row = CATALOG.find((item) => item.media_type === detail?.[1] && item.id === Number(detail?.[2]));
  return row ? { status: 200, body: { ...tmdbRow(row), runtime: 120, episode_run_time: [45], genres: [{ name: "Drama" }], external_ids: { imdb_id: row.imdb ?? null } } } : { status: 404, body: {} };
}

export function fakeWeb(pages: Record<string, string | object | number>, options: { tmdbDown?: boolean } = {}) {
  const requests: string[] = [];
  const fetcher: Fetcher = async (value) => {
    requests.push(value);
    const url = new URL(value);
    if (url.hostname === "api.themoviedb.org") {
      const { status, body } = options.tmdbDown ? { status: 503, body: {} } : tmdb(url);
      return { url: value, status, text: () => JSON.stringify(body) };
    }
    const key = Object.keys(pages).find((prefix) => value.startsWith(prefix));
    if (!key) throw new Error("offline");
    const page = pages[key];
    if (typeof page === "number") return { url: value, status: page, text: () => "" };
    if (typeof page === "string" && page.startsWith("->")) return fetcher(page.slice(2));
    return { url: value, status: 200, text: () => (typeof page === "string" ? page : JSON.stringify(page)) };
  };
  return { fetcher, requests };
}
