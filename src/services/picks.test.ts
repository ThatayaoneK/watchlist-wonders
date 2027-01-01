import { describe, expect, it } from "vitest";
import { pickGenres, pickTitles, recentSkips, watchNext } from "@watchmarks/shared/picks";
import type { Bookmark } from "@/types/database";

const NOW = new Date("2027-01-10T19:00:00Z");
const item = (id: string, extra: Partial<Bookmark> & { genres?: string[] } = {}): Bookmark => {
  const { genres, ...rest } = extra;
  return {
    id, title: id, type: "movie", status: "backlog", created_at: "2027-01-09T10:00:00Z", runtime_minutes: 110, tags: [], mood_tags: [], shown_count: 0,
    metadata: { resolution_status: "matched", ...(genres ? { genres } : {}) }, ...rest,
  } as Bookmark;
};
const ids = (picks: Array<{ bookmark: Bookmark }>) => picks.map((pick) => pick.bookmark.id);

describe("pickTitles", () => {
  it("offers only known titles that nobody started, planned, dropped or hid", () => {
    const items = [
      item("yes"), item("watching", { status: "watching" }), item("done", { status: "done" }), item("dropped", { status: "dropped" }), item("planned", { status: "scheduled" }),
      item("hidden", { is_vaulted: true }), item("post", { type: "other" }), item("unknown", { metadata: { resolution_status: "needs_selection" } }),
    ];
    expect(ids(pickTitles(items, {}, NOW))).toEqual(["yes"]);
  });

  it("includes long films unless less time is chosen, and puts unknown lengths last", () => {
    const items = [item("long", { runtime_minutes: 170 }), item("unknown", { runtime_minutes: null, queue_status: "up_next" }), item("short", { runtime_minutes: 85 })];
    expect(ids(pickTitles(items, {}, NOW))).toHaveLength(3);
    expect(ids(pickTitles(items, { minutes: 90 }, NOW))).toEqual(["short", "unknown"]);
  });

  it("follows the chosen genre and leaves out what was swapped away", () => {
    const items = [item("drama", { genres: ["Drama"] }), item("comedy", { genres: ["Comedy"] }), item("both", { genres: ["Comedy", "Drama"] })];
    expect(ids(pickTitles(items, { genre: "comedy" }, NOW)).sort()).toEqual(["both", "comedy"]);
    expect(ids(pickTitles(items, { genre: "Comedy" }, NOW, new Set(["both"])))).toEqual(["comedy"]);
    expect(pickGenres(items)).toEqual(["Comedy", "Drama"]);
  });

  it("learns from ratings and says why", () => {
    const items = [
      item("Heat", { status: "done", user_rating: 5, genres: ["Crime"] }), item("Bad", { status: "done", user_rating: 1, genres: ["Romance"] }),
      item("romance", { genres: ["Romance"] }), item("crime", { genres: ["Crime"] }),
    ];
    const picks = pickTitles(items, {}, NOW);
    expect(picks[0]).toMatchObject({ bookmark: { id: "crime" }, reason: "Because you liked Heat" });
    expect(picks[1].reason).toBe("Saved this week");
  });

  it("does not always choose the newest, keeps its choice all day, and honours what was put up next", () => {
    const items = Array.from({ length: 12 }, (_, index) => item(`film-${index}`, { created_at: new Date(NOW.getTime() - index * 6 * 86_400_000).toISOString() }));
    expect(watchNext(items, NOW)?.bookmark.id).not.toBe("film-0");
    expect(ids(pickTitles(items, {}, NOW))).toEqual(ids(pickTitles([...items].reverse(), {}, new Date(NOW.getTime() + 3_600_000))));
    const days = Array.from({ length: 10 }, (_, day) => watchNext(items, new Date(NOW.getTime() + day * 86_400_000))?.bookmark.id);
    expect(new Set(days).size).toBeGreaterThan(1);
    expect(watchNext([...items, item("first", { queue_status: "up_next" })], NOW)).toMatchObject({ bookmark: { id: "first" }, reason: "You put this up next" });
  });
});

it("forgets swapped titles after a week", () => {
  expect(recentSkips({ new: NOW.getTime() - 1000, old: NOW.getTime() - 8 * 86_400_000, odd: "x" }, NOW.getTime())).toEqual({ new: NOW.getTime() - 1000 });
  expect(recentSkips(null)).toEqual({});
});
