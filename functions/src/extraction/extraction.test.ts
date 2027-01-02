import { describe, expect, it } from "vitest";
import { extractContent, type ExtractionInput } from "./index";
import { fakeWeb } from "./fakeWeb";
import { parsePage } from "./html";
import { toEnrichResponse } from "../enrich";

const run = (input: ExtractionInput, pages: Parameters<typeof fakeWeb>[0] = {}, options: Parameters<typeof fakeWeb>[1] & { youtubeApiKey?: string } = {}) =>
  extractContent(input, { fetcher: fakeWeb(pages, options).fetcher, tmdbApiKey: "k", youtubeApiKey: options.youtubeApiKey ?? null });
const head = (tags: string) => `<html><head>${tags}</head><body></body></html>`;
const og = (title: string, extra = "") => head(`<meta property="og:title" content="${title}">${extra}`);
const video = (title: string, extra: object = {}) => ({ "https://www.googleapis.com/youtube/v3/videos": { items: [{ snippet: { title, channelTitle: "Channel", description: "About it", publishedAt: "2024-01-05T00:00:00Z", thumbnails: { high: { url: "https://i.ytimg.com/vi/x/hq.jpg" } }, ...extra }, contentDetails: { duration: "PT2M31S" } }] } });

describe("title pages", () => {
  it("uses IMDb identifiers without guessing from text", async () => {
    const result = await run({ url: "https://m.imdb.com/title/tt0816692/?ref_=ext_shr" });
    expect(result).toMatchObject({ status: "matched", confidence: 1, candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 157336 }) }) });
    expect(result.source).toMatchObject({ platform: "imdb", externalId: "tt0816692", kind: "title_page" });
  });

  it("identifies a single episode from its IMDb id", async () => {
    const result = await run({ url: "https://www.imdb.com/title/tt2301451/" });
    expect(toEnrichResponse(result)).toMatchObject({ contentType: "episode", title: "Breaking Bad", matchCandidates: [{ seasonNumber: 5, episodeNumber: 14, episodeTitle: "Ozymandias" }] });
  });

  it("reads structured data on Netflix pages", async () => {
    const page = head(`<title>Watch Wednesday | Netflix Official Site</title><script type="application/ld+json">{"@type":"TVSeries","name":"Wednesday","dateCreated":"2022-11-23"}</script>`);
    const result = await run({ url: "https://www.netflix.com/title/81231974" }, { "https://www.netflix.com": page });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 119051, mediaType: "tv" }) }) });
  });

  it("falls back to the share text when Netflix refuses to be read", async () => {
    const result = await run({ url: "https://www.netflix.com/title/81231974", text: "Check out \"Wednesday\" on Netflix https://www.netflix.com/title/81231974" });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 119051 }) }) });
  });

  it("uses the year on Letterboxd to tell namesakes apart", async () => {
    const result = await run({ url: "https://letterboxd.com/film/dune-2021/" }, { "https://letterboxd.com": og("Dune (2021)") });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 438631 }) }) });
  });

  it("accepts direct TMDB links", async () => {
    expect(await run({ url: "https://www.themoviedb.org/movie/530915-1917" })).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 530915 }) }) });
  });
});

describe("YouTube", () => {
  it("keeps the video's own details and matches the film in the trailer", async () => {
    const result = await run({ url: "https://youtu.be/Way9Dexny3w?si=abc" }, video("Dune: Part Two | Official Trailer 3"), { youtubeApiKey: "y" });
    expect(result.source).toMatchObject({ kind: "trailer", externalId: "Way9Dexny3w", author: "Channel", durationSeconds: 151, title: "Dune: Part Two | Official Trailer 3" });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 693134 }) }) });
  });

  it.each([
    ["OPPENHEIMER - Movie Review", 872585],
    ["Blade Runner 2049 – Official Trailer | Warner Bros. Pictures", 335984],
    ["1917 - Official Trailer [HD]", 530915],
    ["Interstellar (2014) Ending Explained", 157336],
  ])("matches %s", async (title, tmdbId) => {
    const result = await run({ url: "https://www.youtube.com/shorts/abcdefghijk" }, video(title), { youtubeApiKey: "y" });
    expect(result).toMatchObject({ status: "matched", candidates: [{ tmdbId }] });
  });

  it("asks when two well-known titles share a name", async () => {
    const result = await run({ url: "https://www.youtube.com/watch?v=abcdefghijk" }, video("The Bear | Official Trailer", { publishedAt: "2026-01-01T00:00:00Z" }), { youtubeApiKey: "y" });
    expect(result.status).toBe("needs_selection");
    expect(result.candidates.map((item) => item.tmdbId).sort()).toEqual([136315, 500].sort());
  });

  it("leaves an ordinary video unmatched and keeps its real title", async () => {
    const result = await run({ url: "https://www.youtube.com/watch?v=abcdefghijk" }, video("I built a tiny home in 30 days"), { youtubeApiKey: "y" });
    const response = toEnrichResponse(result);
    expect(response).toMatchObject({ resolutionStatus: "unresolved", title: "I built a tiny home in 30 days", contentType: "video", posterUrl: "https://i.ytimg.com/vi/x/hq.jpg" });
    expect(response.tmdbId).toBeUndefined();
    expect(response.releaseYear).toBeUndefined();
  });

  it("works without an API key through oEmbed", async () => {
    const result = await run({ url: "https://youtube.com/watch?v=abcdefghijk" }, { "https://www.youtube.com/oembed": { title: "Interstellar - Official Trailer", author_name: "WB" } });
    expect(result).toMatchObject({ status: "matched", source: { author: "WB" } });
  });
});

describe("social posts", () => {
  it("follows TikTok short links, keeps the post and matches an explicit title and year", async () => {
    const result = await run({ url: "https://vm.tiktok.com/ZM123/" }, {
      "https://vm.tiktok.com": "->https://www.tiktok.com/@film.fan/video/7300000000000000001?is_from_webapp=1",
      "https://www.tiktok.com/oembed": { title: "you NEED to watch Past Lives (2023) 😭 #movietok #fyp", author_name: "film.fan", thumbnail_url: "https://p16.example.com/a.jpg" },
      "https://www.tiktok.com/@film.fan": og("TikTok - Make Your Day"),
    });
    expect(result.source).toMatchObject({ platform: "tiktok", externalId: "7300000000000000001", author: "film.fan", kind: "social_post" });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 666277 }) }) });
  });

  describe("TikTok's embed page", () => {
    const url = "https://www.tiktok.com/@film.fan/video/7300000000000000001";
    const page = (item: object) => `<html><body><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify({ source: { data: { "/embed/v2/7300000000000000001": { videoData: { itemInfos: { id: "7300000000000000001", ...item }, authorInfos: { uniqueId: "film.fan" } } } } } })}</script></body></html>`;
    const player = { version: "1.0", type: "video", html: "<iframe></iframe>" };

    it("gives the caption, creator and cover that oEmbed leaves out", async () => {
      const result = await run({ url }, { "https://www.tiktok.com/oembed": player, "https://www.tiktok.com/embed/v2/7300000000000000001": page({ text: "you NEED to watch\nPast Lives (2023) 😭 #movietok", covers: ["https://p16.example.com/a.jpg"] }) });
      expect(result).toMatchObject({ status: "matched", source: { author: "film.fan", caption: "you NEED to watch\nPast Lives (2023) 😭 #movietok", thumbnailUrl: "https://p16.example.com/a.jpg" }, candidates: { 0: { tmdbId: 666277 } } });
    });

    it.each([
      ["another video", page({ id: "1", text: "Past Lives (2023)" })],
      ["a changed page", "<html><body>Past Lives (2023)</body></html>"],
      ["broken data", `<script id="__FRONTITY_CONNECT_STATE__">{"source":</script>`],
      ["a video without words", page({ text: "", covers: [] })],
    ])("keeps the link without a title for %s", async (_name, html) => {
      const result = await run({ url }, { "https://www.tiktok.com/oembed": player, "https://www.tiktok.com/embed/": html });
      expect(result).toMatchObject({ status: "unresolved", source: { title: null, thumbnailUrl: null, platform: "tiktok" } });
    });
  });

  it("never auto-matches a hashtag", async () => {
    const result = await run({ url: "https://www.tiktok.com/@a/video/1" }, { "https://www.tiktok.com/oembed": { title: "best ending ever #Interstellar #fyp #movie", author_name: "a" } });
    expect(result).toMatchObject({ status: "needs_selection", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 157336 }) }) });
  });

  it("asks when a post lists several films", async () => {
    const result = await run({ url: "https://www.tiktok.com/@a/video/1" }, { "https://www.tiktok.com/oembed": { title: "Two favourites:\nParasite (2019)\nInterstellar (2014)", author_name: "a" } });
    expect(result.status).toBe("needs_selection");
    expect(result.candidates.map((item) => item.tmdbId)).toEqual(expect.arrayContaining([496243, 157336]));
  });

  it("reads an Instagram caption from link metadata but ignores a login wall", async () => {
    const url = "https://www.instagram.com/reel/Cabc123/?igsh=x";
    const open = await run({ url }, { "https://www.instagram.com": og("Film Club on Instagram: &quot;Oppenheimer (2023) in 70mm&quot;") });
    expect(open).toMatchObject({ status: "matched", source: { author: "Film Club", externalId: "Cabc123" } });
    const wall = await run({ url }, { "https://www.instagram.com": og("Login • Instagram") });
    expect(wall).toMatchObject({ status: "unresolved", source: { title: null, platform: "instagram" } });
  });

  it("finds a series that a caption names in the middle of a sentence", async () => {
    const url = "https://www.instagram.com/reel/Cabc124/";
    const caption = (words: string) => run({ url }, { "https://www.instagram.com": og(`Film Club on Instagram: &quot;${words}&quot;`) });
    for (const words of [
      "A kitchen may have rules. In The Bear (Season 1, Episode 3), Carmy faces criticism from Richie. Then he quits.",
      "What a scene from The Bear S1E3 with everyone shouting",
    ]) {
      expect(await caption(words)).toMatchObject({ status: "matched", candidates: { 0: { tmdbId: 136315, episode: { season: 1, episode: 3 } } } });
    }
    // Four titles share this name. The caption is about a series, and only one of the series is known.
    expect(await caption("A courtroom has rules, but a lawyer keeps asking. In The Good Daughter (Season 1, Episode 3), Miss Quinn faces the judge over her appearance."))
      .toMatchObject({ status: "matched", candidates: { 0: { tmdbId: 7002 } } });
    expect(await caption("Crying again. In Past Lives (2023), two friends meet")).toMatchObject({ status: "matched", candidates: { 0: { tmdbId: 666277 } } });
    expect((await caption("My favourite Season 2 of life has started")).status).not.toBe("matched");
  });

  it("reads X posts through oEmbed", async () => {
    const result = await run({ url: "https://x.com/a/status/99" }, { "https://publish.twitter.com/oembed": { html: "<blockquote><p lang=\"en\">Rewatched &quot;Parasite&quot; tonight</p>&mdash; A</blockquote>", author_name: "A" } });
    expect(result).toMatchObject({ status: "needs_selection", source: { author: "A", title: "Rewatched \"Parasite\" tonight" }, candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 496243 }) }) });
  });
});

it("offers the title after the word movie in a caption", async () => {
  const url = "https://www.facebook.com/page/videos/1/";
  const result = await run({ url }, { [url]: og("Just saw this clip on the movie Past Lives and had to share.") });
  expect(result).toMatchObject({ status: "needs_selection", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 666277 }) }) });
});

describe("websites", () => {
  it("saves ordinary pages as pages, not as films with the same name", async () => {
    const result = await run({ url: "https://acme.example/home" }, { "https://acme.example": og("Home") });
    expect(result).toMatchObject({ status: "unresolved", candidates: [], source: { title: "Home", kind: "website" } });
  });

  it("offers but does not assume the film in an article", async () => {
    const result = await run({ url: "https://news.example/a" }, { "https://news.example": og("Oppenheimer review: a towering film", `<meta property="og:type" content="article">`) });
    expect(result).toMatchObject({ status: "needs_selection", source: { kind: "review" }, candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 872585 }) }) });
  });

  it("survives unreachable sites and a title database outage", async () => {
    expect(await run({ url: "https://gone.example/x" })).toMatchObject({ status: "unresolved", incomplete: false, source: { url: "https://gone.example/x" } });
    expect(await run({ url: "https://www.imdb.com/title/tt0816692/" }, {}, { tmdbDown: true })).toMatchObject({ status: "unresolved", incomplete: true });
  });

  it("prefers Open Graph, then JSON-LD, then the HTML title", () => {
    const jsonLd = `<script type="application/ld+json">{"@graph":[{"@type":"Movie","name":"Arrival","datePublished":"2016-11-11"}]}</script>`;
    expect(parsePage(head(`<title>T</title>${jsonLd}<meta property='og:title' content='OG &amp; Co'>`), "https://a.example/").title).toBe("OG & Co");
    expect(parsePage(head(`<title>T</title>${jsonLd}`), "https://a.example/")).toMatchObject({ title: "Arrival", structured: { mediaType: "movie", year: 2016 } });
    expect(parsePage(head("<title> Plain &#39;page&#39; </title>"), "https://a.example/").title).toBe("Plain 'page'");
    expect(parsePage(head(`<link rel="canonical" href="javascript:alert(1)"><meta property="og:image" content="/p.jpg">`), "https://a.example/x")).toMatchObject({ canonicalUrl: null, image: "https://a.example/p.jpg" });
  });
});

describe("typed titles", () => {
  it("matches an unambiguous title, original titles and explicit years", async () => {
    expect(await run({ typedTitle: "interstellar" })).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 157336 }) }) });
    expect(await run({ typedTitle: "기생충" })).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 496243 }) }) });
    expect(await run({ typedTitle: "Dune (1984)" })).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 841 }) }) });
    expect((await run({ typedTitle: "Dune" })).status).toBe("needs_selection");
  });

  it("finds a specific episode", async () => {
    const result = await run({ typedTitle: "Breaking Bad S05E14" });
    expect(result).toMatchObject({ status: "matched", candidates: expect.objectContaining({ 0: expect.objectContaining({ tmdbId: 1396, episode: expect.objectContaining({ season: 5, episode: 14 }) }) }) });
  });

  it("does not match a title with the wrong year", async () => {
    expect((await run({ typedTitle: "Interstellar (1990)" })).status).toBe("needs_selection");
  });
});
