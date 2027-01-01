import { describe, expect, it } from "vitest";
import { buildBookmarkPatch } from "@watchmarks/shared/bookmarkPatch";
import type { Bookmark } from "@watchmarks/shared/database";
import { episodeProgress, episodesUpTo, episodesWatched, episodeTotal, episodeUpdate, nthEpisode, seriesEpisodes } from "@watchmarks/shared/episodes";
import { trailerLinks } from "@watchmarks/shared/watch";

const detail = (extra = {}) => ({
  status: "Ended",
  seasons: [{ season_number: 0, episode_count: 4 }, { season_number: 2, episode_count: 10 }, { season_number: 1, episode_count: 9 }],
  last_episode_to_air: { season_number: 2, episode_number: 10 }, ...extra,
});
const series = seriesEpisodes(detail())!;
const bookmark = (extra: Partial<Bookmark> = {}) => ({ id: "a", type: "series", status: "backlog", metadata: {}, ...extra }) as Bookmark;

describe("episodes", () => {
  it("leaves out specials and episodes that are not out yet", () => {
    expect(series).toEqual({ seasons: [{ number: 1, episodes: 9 }, { number: 2, episodes: 10 }], ended: true });
    expect(seriesEpisodes(detail({ status: "Returning Series", last_episode_to_air: { season_number: 2, episode_number: 3 } }))).toEqual({ seasons: [{ number: 1, episodes: 9 }, { number: 2, episodes: 3 }], ended: false });
    expect(seriesEpisodes({ seasons: [] })).toBeNull();
    expect(seriesEpisodes({})).toBeNull();
  });

  it("counts across seasons both ways", () => {
    expect(episodeTotal(series)).toBe(19);
    expect(nthEpisode(series, 9)).toEqual({ season: 1, episode: 9 });
    expect(nthEpisode(series, 10)).toEqual({ season: 2, episode: 1 });
    expect(nthEpisode(series, 0)).toBeNull();
    expect(nthEpisode(series, 20)).toBeNull();
    expect(episodesUpTo(series, { season: 2, episode: 1 })).toBe(10);
  });

  it("starts, continues and ends a series", () => {
    expect(episodeUpdate(bookmark(), series, 1)).toMatchObject({ status: "watching", progress_percent: 5, metadata: { episodes_watched: 1, total_episodes: 19 } });
    expect(episodeUpdate(bookmark({ status: "watching" }), series, 19)).toMatchObject({ status: "done", progress_percent: 100 });
    expect(episodeUpdate(bookmark({ status: "watching" }), { ...series, ended: false }, 19).status).toBe("watching");
    expect(episodeUpdate(bookmark({ status: "watching" }), series, 0)).toMatchObject({ status: "backlog", metadata: { episodes_watched: 0 } });
  });

  it("writes only fields the database accepts", () => {
    const patch = buildBookmarkPatch({ schemaVersion: 2, resolution: { status: "matched" } }, episodeUpdate(bookmark(), series, 12));
    expect(patch).toMatchObject({ "library.episodesWatched": 12, "library.totalEpisodes": 19, "library.state": "watching", "library.queueState": "in_progress" });
    expect(Object.keys(patch).filter((key) => key.includes("lifecycle"))).toEqual([]);
  });

  it("shows progress only while watching", () => {
    const metadata = { episodes_watched: 5, total_episodes: 19 };
    expect(episodeProgress(bookmark({ status: "watching", metadata }))).toEqual({ watched: 5, total: 19 });
    expect(episodeProgress(bookmark({ status: "done", metadata }))).toBeNull();
    expect(episodesWatched(bookmark({ status: "done", metadata }))).toBe(19);
  });
});

describe("trailerLinks", () => {
  it("plays with controls and sound, and refuses anything that is not a YouTube trailer", () => {
    expect(trailerLinks("https://www.youtube.com/embed/tFMo3UJ4B4g?autoplay=1&mute=1&controls=0")).toEqual({ embed: "https://www.youtube-nocookie.com/embed/tFMo3UJ4B4g?autoplay=1&rel=0&playsinline=1", watch: "https://www.youtube.com/watch?v=tFMo3UJ4B4g" });
    expect(trailerLinks("https://example.com/embed/tFMo3UJ4B4g")).toBeNull();
    expect(trailerLinks(null)).toBeNull();
  });
});
