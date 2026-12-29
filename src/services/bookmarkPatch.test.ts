import { describe, expect, it } from "vitest";
import { buildBookmarkPatch } from "@watchmarks/shared/bookmarkPatch";

const now = new Date("2026-12-29T00:00:00.000Z");

describe("buildBookmarkPatch", () => {
  it("maps edits to the v2 schema and drops server-owned fields", () => {
    expect(buildBookmarkPatch({ schemaVersion: 2, resolution: { status: "unresolved" } }, {
      title: "A", status: "done", type: "doc", collection_ids: ["c"], watched_at: "2026-12-01T00:00:00.000Z",
      poster_url: "https://x", metadata: { episodes_watched: 2, lifecycle_state: "completed", tmdb_id: 9 },
    }, now)).toEqual({
      updatedAt: now, "media.title": "A", "library.state": "watched", "media.type": "documentary", "library.collectionIds": ["c"],
      "library.watchedAt": new Date("2026-12-01T00:00:00.000Z"), "library.episodesWatched": 2,
    });
  });
  it("does not change the type or year of a matched title", () => {
    expect(buildBookmarkPatch({ schemaVersion: 2, resolution: { status: "matched" } }, { type: "series", release_year: 2020 }, now)).toEqual({ updatedAt: now });
  });
  it("keeps the older schema's field names", () => {
    expect(buildBookmarkPatch({}, { status: "done", notes: null, type: "movie", metadata: { lifecycle_state: "completed", tmdb_id: 1 } }, now))
      .toEqual({ updated_at: now.toISOString(), status: "done", notes: null, "metadata.lifecycle_state": "completed" });
  });
});
