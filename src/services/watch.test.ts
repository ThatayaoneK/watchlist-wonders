import { describe, expect, it } from "vitest";
import { guessCountry, titleRef, watchOptions, type WatchProvider } from "@watchmarks/shared/watch";
import type { Bookmark } from "@/types/database";

const service = (provider_id: number, provider_name: string): WatchProvider => ({ provider_id, provider_name, logo_path: "/a.jpg", logoUrl: "https://image.tmdb.org/t/p/original/a.jpg" });

describe("watchOptions", () => {
  it("lists each service once, streaming first, and links to the service itself where that works", () => {
    const result = watchOptions({ flatrate: [service(8, "Netflix")], rent: [service(2, "Apple TV"), service(8, "Netflix"), service(55, "Showmax")], buy: [service(2, "Apple TV")], link: "https://www.themoviedb.org/movie/1/watch", resolvedRegion: "BW" }, "Heat & Dust", "BW");
    expect(result.isOwnCountry).toBe(true);
    expect(result.options.map(({ name, note, url }) => [name, note, url])).toEqual([
      ["Netflix", "Stream", "https://www.netflix.com/search?q=Heat%20%26%20Dust"],
      ["Apple TV", "Rent or buy", "https://tv.apple.com/search?term=Heat%20%26%20Dust"],
      ["Showmax", "Rent", "https://www.themoviedb.org/movie/1/watch"],
    ]);
    expect(result.options[0].logoUrl).toBe("https://image.tmdb.org/t/p/w92/a.jpg");
  });
  it("says when the services are for another country", () => {
    expect(watchOptions({ flatrate: [service(8, "Netflix")], rent: [], buy: [], resolvedRegion: "ZA" }, "Heat", "BW")).toMatchObject({ country: "ZA", isOwnCountry: false });
    expect(watchOptions({ flatrate: [], rent: [], buy: [] }, "Heat", "BW")).toEqual({ country: "BW", isOwnCountry: true, options: [] });
  });
});

it("guesses the country from the time zone before the language", () => {
  expect(guessCountry({ locale: "en-US", timeZone: "Africa/Gaborone" })).toBe("BW");
  expect(guessCountry({ locale: "en-GB", timeZone: "Etc/UTC" })).toBe("GB");
  expect(guessCountry({ locale: "zh-Hant-HK" })).toBe("HK");
  expect(guessCountry({ locale: "en", timeZone: "UTC" })).toBe("US");
});

it("gives no title for an item that is not matched", () => {
  const item = (type: Bookmark["type"], metadata: Bookmark["metadata"]) => ({ type, metadata }) as Bookmark;
  expect(titleRef(item("series", { tmdb_id: 5, resolution_status: "matched" }))).toEqual({ tmdbId: 5, mediaType: "tv" });
  expect(titleRef(item("movie", { tmdb_id: 5, resolution_status: "needs_selection" }))).toBeNull();
  expect(titleRef(item("movie", {}))).toBeNull();
});
