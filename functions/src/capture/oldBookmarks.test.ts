import { describe, expect, it } from "vitest";
import { convertBookmarkToV2 } from "../bookmarkV2";
import { isPlaceholderTitle, matchedKey } from "./bookmarkFields";

describe("items from the first versions", () => {
  it("knows titles that only name the site", () => {
    for (const title of ["", "Untitled", "instagram.com", "www.youtube.com", "Instagram", "Login • Instagram", "Instagram post", "Saved link", "https://x.com/a/1", null]) {
      expect(isPlaceholderTitle(title), String(title)).toBe(true);
    }
    for (const title of ["Dune (2021)", "Mr. Robot", "It", "Up", "X-Men", "The Social Network", "Instagram: the film about it"]) {
      expect(isPlaceholderTitle(title), title).toBe(false);
    }
  });

  it("keeps genres, description, collections and a title id that had no status", () => {
    const value = convertBookmarkToV2({
      title: "Arrival", type: "video", provider: "youtube", source_url: "https://youtu.be/abc", collection_ids: ["weekend"],
      metadata: { tmdb_id: 329865, media_type: "movie", overview: "A linguist." },
      tmdb: { genres: ["Drama"], posterUrl: "https://image.tmdb.org/a.jpg" }, enriched: false,
    }, "user-a");
    expect(value.media).toMatchObject({ type: "movie", genres: ["Drama"], description: "A linguist.", posterUrl: "https://image.tmdb.org/a.jpg" });
    expect(value.library.collectionIds).toEqual(["weekend"]);
    expect(matchedKey(value)).toBe("tmdb:movie:329865");
  });

  it("keeps a stored title that a later lookup marked unresolved", () => {
    const old = { title: "Dune", type: "movie", metadata: { tmdb_id: 438631, resolution_status: "unresolved" }, enriched: false };
    expect(matchedKey(convertBookmarkToV2(old, "user-a"))).toBe("tmdb:movie:438631");
    expect(matchedKey(convertBookmarkToV2({ ...old, metadata: { ...old.metadata, resolution_selected_by: "manual" } }, "user-a"))).toBeNull();
  });

  it("does not treat a suggested title as the match", () => {
    const value = convertBookmarkToV2({ title: "A reel", type: "video", canonical_entity: { source: "tmdb", id: "5", suggested: true }, enriched: false }, "user-a");
    expect(matchedKey(value)).toBeNull();
  });
});
