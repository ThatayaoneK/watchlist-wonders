import { describe, expect, it } from "vitest";
import type { Bookmark } from "@/types/database";
import {
  isReading, openTitles, parseSourcePost, postHeading, postProblem, postReadFrom, postsToReview, ReadPostRequestSchema, saveSummary, searchPosts, titlesToSuggest,
  type PostTitle, type SourcePost,
} from "@watchmarks/shared/posts";
import { readCaptureOutcome } from "@watchmarks/shared/capture";

const title = (id: string, name: string, extra: Partial<PostTitle> = {}): PostTitle => ({
  id, mention: name, title: name, mediaType: "tv", releaseYear: 2017, confidence: 1, certain: true, method: "caption", status: "pending",
  match: { tmdbId: 1, mediaType: "tv", title: name, releaseYear: 2017, posterUrl: null }, options: [], bookmarkId: null, ...extra,
});
const NOW = Date.parse("2027-01-02T12:00:00Z");
const post = (id: string, data: Record<string, unknown> = {}): SourcePost => parseSourcePost(id, {
  record: "post", url: `https://www.instagram.com/reel/${id}/`, platform: "instagram", kind: "social_post", author: "Film Fan", title: null, caption: null,
  capturedAt: new Date(NOW), updatedAt: new Date(NOW), extraction: { status: "completed", error: null }, titles: [], bookmarkIds: [], review: "done", ...data,
})!;
const item = (id: string, metadata: Record<string, unknown>): Bookmark => ({
  id, title: "Saved post", provider: "instagram", source_url: "https://www.instagram.com/p/Old1/", created_at: "2026-12-01T00:00:00.000Z", metadata, tags: [], mood_tags: [],
}) as unknown as Bookmark;

describe("searching saved posts", () => {
  const list = post("List1", { caption: "Series to binge 🔥\n\n1. Prision Break\n2. Dark", titles: [title("a", "Prison Break", { mention: "Prision Break" }), title("b", "Dark")] });
  const trip = post("Trip1", { caption: "A weekend in Lisboa with Zoë. The best pastéis I ever had.", author: "Ana Viaja" });
  const guess = post("Guess1", { caption: "Guess the show", comments: "@sam it's Severance", transcript: "and then he opens the hatch" });
  const all = [list, trip, guess];
  const found = (query: string) => searchPosts(all, query).map((hit) => [hit.post.id, hit.foundIn]);

  it("finds titles, misspellings of the post, captions, comments, transcripts and creators", () => {
    expect(found("prison break")).toEqual([["List1", "title"]]);
    expect(found("prision")).toEqual([["List1", "title"]]);
    expect(found("binge")).toEqual([["List1", "caption"]]);
    expect(found("severance")).toEqual([["Guess1", "comments"]]);
    expect(found("the hatch")).toEqual([["Guess1", "transcript"]]);
    expect(found("ana viaja")).toEqual([["Trip1", "creator"]]);
  });
  it("finds a post without titles, whatever the accents, capitals or order", () => {
    expect(found("ZOE")).toEqual([["Trip1", "caption"]]);
    expect(found("pasteis lisboa")).toEqual([["Trip1", "caption"]]);
  });
  it("finds a link, also with tracking in it", () => {
    expect(found("https://instagram.com/p/List1?igsh=abc")).toEqual([["List1", "link"]]);
    expect(found("instagram.com/reel/Trip1")).toEqual([["Trip1", "link"]]);
  });
  it("does not find parts inside a word, removed titles or single letters", () => {
    expect(found("isboa")).toEqual([]);
    expect(searchPosts([post("x", { titles: [title("a", "Dark", { status: "rejected" })] })], "dark")).toEqual([]);
    expect(found("a")).toEqual([]);
  });
  it("searches the words of items saved before posts were kept, once", () => {
    const old = item("old", { source_description: "My comfort shows this winter", source_kind: "social_post" });
    expect(searchPosts([], "comfort shows", [old])).toMatchObject([{ bookmarkId: "old", foundIn: "caption" }]);
    expect(searchPosts([post("Old1", { caption: "My comfort shows this winter", bookmarkIds: ["old"] })], "comfort", [old])).toMatchObject([{ bookmarkId: null }]);
  });
  it("shows the words around what was found in a long caption", () => {
    const [hit] = searchPosts([post("Long", { caption: `${"word ".repeat(80)}hidden gem ${"more ".repeat(80)}` })], "hidden gem");
    expect(hit.excerpt).toContain("hidden gem");
    expect(hit.excerpt.length).toBeLessThan(150);
  });
  it("is quick with a thousand long posts", () => {
    const many = Array.from({ length: 1000 }, (_, index) => post(`p${index}`, { caption: `${"some words about a film ".repeat(40)} number${index}` }));
    const start = performance.now();
    expect(searchPosts(many, "number512")).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("choosing what to save", () => {
  const list = post("List2", { review: "open", bookmarkIds: ["b1", "gone"], titles: [
    title("sure", "Dark"), title("doubt", "Dune", { certain: false }), title("none", "Nobody Knows", { match: null, certain: false }),
    title("saved", "Severance", { status: "saved", bookmarkId: "b1" }), title("deleted", "Lost", { status: "saved", bookmarkId: "gone" }), title("no", "Heat", { status: "rejected" }),
  ] });
  const library = new Set(["b1"]);
  it("suggests only what is sure and new, and offers the rest", () => {
    expect(titlesToSuggest(list, library)).toEqual(["sure"]);
    expect(openTitles(list, library).map((item) => item.id)).toEqual(["sure", "doubt", "none", "deleted"]);
    expect(postsToReview([list, post("x")], library)).toEqual([list]);
  });
  it("says what was saved", () => {
    expect(saveSummary({ saved: 4, already: 1 })).toBe("4 titles saved. 1 title was already in your library.");
    expect(saveSummary({ saved: 0, already: 2 })).toBe("2 titles were already in your library, and are now linked to this post.");
  });
});

describe("what a post says about itself", () => {
  it("never claims that a video or comments were looked at when they were not", () => {
    expect(postReadFrom(post("a", { caption: "x" }))).toBe("Read from the caption. What is said in the video was not heard.");
    expect(postReadFrom(post("a", { caption: "x", kind: "video", platform: "youtube", seen: { video: true } }))).toBe("Read from the caption and the first minutes of the video.");
    expect(postReadFrom(post("a", { caption: "x", platform: "reddit", comments: "y" }))).toBe("Read from the caption and comments.");
  });
  it("explains each problem, and notices a reading that was cut off", () => {
    const reading = post("a", { extraction: { status: "processing", error: null } });
    expect(isReading(reading, NOW + 10_000)).toBe(true);
    expect(postProblem(reading, NOW + 10_000)).toBeNull();
    expect(postProblem(reading, NOW + 200_000)).toContain("interrupted");
    expect(postProblem(post("a", { extraction: { status: "failed", error: "no_text" } }), NOW)).toContain("paste them here");
    expect(postProblem(post("a", { extraction: { status: "failed", error: "title_database" } }), NOW)).toContain("Nothing was lost");
  });
  it("has a name without a caption, and skips what it can't read", () => {
    expect(postHeading(post("a"))).toBe("Post by Film Fan");
    expect(postHeading(post("a", { caption: "https://x.com/a\n\nFive films" }))).toBe("Five films");
    expect(post("a", { titles: [{ broken: true }, title("ok", "Dark")], platform: "unknown" })).toMatchObject({ platform: "generic", titles: [{ id: "ok" }] });
    expect(parseSourcePost("a", { status: "saved" })).toBeNull();
  });
  it("asks for what a pasted text is", () => {
    expect(ReadPostRequestSchema.safeParse({ postId: "a", text: "Dark" }).success).toBe(false);
    expect(ReadPostRequestSchema.safeParse({ postId: "a", bookmarkId: "b" }).success).toBe(false);
    expect(ReadPostRequestSchema.safeParse({ postId: "a", method: "comment", text: "Dark" }).success).toBe(true);
  });
});

describe("the outcome of a capture", () => {
  it("knows a list that waits for a choice, and the older answers", () => {
    expect(readCaptureOutcome("c", { status: "needs_review", postId: "post_1", titleCount: 5, response: { status: "processing", captureId: "c" } })).toEqual({ status: "needs_review", captureId: "c", postId: "post_1", titleCount: 5 });
    expect(readCaptureOutcome("c", { status: "saved", response: { status: "saved", bookmarkId: "b", captureId: "c" } })).toMatchObject({ status: "saved", bookmarkId: "b" });
    expect(readCaptureOutcome("c", { status: "processing", response: { status: "processing", captureId: "c" } })).toBeNull();
    expect(readCaptureOutcome("c", { status: "failed" })).toEqual({ status: "failed" });
  });
});
