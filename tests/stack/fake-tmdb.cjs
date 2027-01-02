// Loaded with NODE_OPTIONS=--require into the Functions emulator, so that end-to-end
// tests never call the real title database and need no API key.
const Module = require("node:module");
const titles = [
  { id: 329865, media_type: "movie", title: "Arrival", original_title: "Arrival", release_date: "2016-11-10", popularity: 60, vote_count: 18000, vote_average: 7.6, overview: "A linguist works with the military to communicate with visitors.", genre_ids: [18, 878], poster_path: null, backdrop_path: null, imdb_id: "tt2543164", runtime: 116 },
  { id: 438631, media_type: "movie", title: "Dune", original_title: "Dune", release_date: "2021-09-15", popularity: 90, vote_count: 12000, vote_average: 7.8, overview: "Paul Atreides travels to a dangerous planet.", genre_ids: [878, 12], poster_path: null, backdrop_path: null, imdb_id: "tt1160419", runtime: 155 },
  { id: 949, media_type: "movie", title: "Heat", original_title: "Heat", release_date: "1995-12-15", popularity: 60, vote_count: 7000, vote_average: 7.9, overview: "A detective follows a crew of thieves.", genre_ids: [80, 18], poster_path: null, backdrop_path: null, imdb_id: "tt0113277", runtime: 170 },
  { id: 2288, media_type: "tv", name: "Prison Break", original_name: "Prison Break", first_air_date: "2005-08-29", popularity: 50, vote_count: 5300, vote_average: 8.3, overview: "", genre_ids: [18], poster_path: null, backdrop_path: null, episode_run_time: [50] },
  { id: 70523, media_type: "tv", name: "Dark", original_name: "Dark", first_air_date: "2017-12-01", popularity: 50, vote_count: 7100, vote_average: 8.3, overview: "", genre_ids: [18], poster_path: null, backdrop_path: null, episode_run_time: [50] },
  { id: 95396, media_type: "tv", name: "Severance", original_name: "Severance", first_air_date: "2022-02-17", popularity: 50, vote_count: 3200, vote_average: 8.3, overview: "", genre_ids: [18], poster_path: null, backdrop_path: null, episode_run_time: [50] },
  { id: 100088, media_type: "tv", name: "The Last of Us", original_name: "The Last of Us", first_air_date: "2023-01-15", popularity: 50, vote_count: 6400, vote_average: 8.3, overview: "", genre_ids: [18], poster_path: null, backdrop_path: null, episode_run_time: [50] },
];
/** Null for any other host, which is then fetched normally. */
function answer(value) {
  const url = new URL(value);
  if (url.hostname !== "api.themoviedb.org") return null;
  const detail = url.pathname.match(/\/3\/(movie|tv)\/(\d+)$/);
  if (detail) {
    const found = titles.find((item) => item.media_type === detail[1] && item.id === Number(detail[2]));
    return found ? { status: 200, body: { ...found, genres: [{ id: 18, name: "Drama" }], external_ids: { imdb_id: found.imdb_id } } } : { status: 404, body: {} };
  }
  if (url.pathname.startsWith("/3/search/")) {
    const query = (url.searchParams.get("query") ?? "").toLowerCase();
    const type = url.pathname.split("/").pop();
    return { status: 200, body: { page: 1, results: titles.filter((item) => (type === "multi" || type === item.media_type) && query.includes((item.title ?? item.name).toLowerCase())) } };
  }
  return { status: 200, body: { results: [], movie_results: [], tv_results: [], tv_episode_results: [] } };
}

const load = Module._load;
Module._load = function patched(request, ...rest) {
  const loaded = load.call(this, request, ...rest);
  if (typeof loaded?.safeFetcher === "function" && !loaded.safeFetcher.isFake) {
    const real = loaded.safeFetcher;
    loaded.safeFetcher = Object.assign(async (url, options) => {
      const fake = answer(url);
      return fake ? { url, status: fake.status, text: () => JSON.stringify(fake.body) } : real(url, options);
    }, { isFake: true });
  }
  return loaded;
};
