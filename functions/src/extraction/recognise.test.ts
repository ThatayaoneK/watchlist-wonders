import { describe, expect, it, vi } from "vitest";
import { toEnrichResponse } from "../enrich";
import { buildBookmark } from "../capture/bookmarkFields";
import { normalizeCaptureRequest } from "../capture/normalizeCapture";
import { Timestamp } from "firebase-admin/firestore";
import { extractContent, type ExtractionInput } from "./index";
import { fakeWeb } from "./fakeWeb";
import { parseAnswer, type AskModel } from "./recognise";

const POST = "https://www.instagram.com/reel/ABC123/";
const post = (caption: string) => ({ [POST]: `<html><head><meta property="og:title" content="Film fan on Instagram: &quot;${caption}&quot;"><meta property="og:image" content="https://cdn.example.com/cover.jpg"></head></html>` });
const reply = (...titles: object[]) => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ titles }) }] } }] } });
const title = (name: string, year: number | null, extra: object = {}) => ({ title: name, year, type: "movie", certainty: "certain", seenIn: "text", ...extra });

function setup(answers: Array<{ status: number; body: unknown }>, pages: Parameters<typeof fakeWeb>[0] = post("This ending broke me")) {
  const ask = vi.fn<AskModel>(async () => answers.shift() ?? { status: 503, body: null });
  const loadPicture = vi.fn(async () => ({ mimeType: "image/jpeg", data: "AAAA" }));
  const run = (input: ExtractionInput = { url: POST }) =>
    extractContent(input, { fetcher: fakeWeb(pages).fetcher, tmdbApiKey: "k", youtubeApiKey: null, recognise: { ask, loadPicture } });
  return { ask, loadPicture, run };
}
const wiki = (...pages: object[]) => ({ ...post("This ending broke me"), "https://en.wikipedia.org/w/api.php": { query: { pages: Object.fromEntries(pages.map((page, index) => [index, { index, fullurl: "https://en.wikipedia.org/wiki/X", ...page }])) } } });

describe("a post whose text does not name the title", () => {
  it("fills in the title that can be read in the picture", async () => {
    const { run, ask, loadPicture } = setup([reply(title("Interstellar", 2014))]);
    expect(await run()).toMatchObject({ status: "matched", candidates: [{ tmdbId: 157336 }] });
    expect(loadPicture).toHaveBeenCalledWith("https://cdn.example.com/cover.jpg");
    expect(JSON.stringify(ask.mock.calls[0][1])).toContain("This ending broke me");
  });

  it("asks the person when only the scene was recognised", async () => {
    const { run } = setup([reply(title("Interstellar", 2014, { seenIn: "scene" }))]);
    expect(await run()).toMatchObject({ status: "needs_selection", candidates: [{ tmdbId: 157336 }] });
  });

  it("offers every title of a list", async () => {
    const { run } = setup([reply(title("Interstellar", 2014), title("Parasite", 2019))]);
    const result = await run();
    expect(result.status).toBe("needs_selection");
    expect(result.candidates.map((item) => item.tmdbId).sort()).toEqual([157336, 496243]);
  });

  it("finds a film by its original name", async () => {
    const { run } = setup([reply(title("Gisaengchung", 2019, { originalTitle: "기생충" }))]);
    expect((await run()).candidates[0]).toMatchObject({ tmdbId: 496243 });
  });

  it("does not look when the text already settles it", async () => {
    const { run, ask } = setup([], post("Interstellar (2014) is a masterpiece"));
    expect(await run()).toMatchObject({ status: "matched" });
    expect(ask).not.toHaveBeenCalled();
  });

  it("never replaces a typed title by itself", async () => {
    const { run } = setup([reply(title("Interstellar", 2014))]);
    expect((await run({ url: POST, typedTitle: "Holiday video" })).status).toBe("needs_selection");
  });

  it("asks the second model when the free amount is used up, and otherwise saves the post as before", async () => {
    const second = setup([{ status: 429, body: null }, reply(title("Interstellar", 2014))]);
    expect((await second.run()).status).toBe("matched");
    expect(second.ask).toHaveBeenCalledTimes(2);
    expect(await setup([]).run()).toMatchObject({ status: "unresolved", incomplete: false });
  });

  it("watches YouTube videos, and sees the cover when a video is blocked", async () => {
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    const pages = { "https://www.youtube.com/oembed": { title: "you need to see this", author_name: "Fan", thumbnail_url: "https://i.ytimg.com/vi/x/hq.jpg" } };
    const { run, ask } = setup([{ status: 403, body: null }, reply(title("Interstellar", 2014, { seenIn: "speech" }))], pages);
    expect((await run({ url })).status).toBe("matched");
    expect(JSON.stringify(ask.mock.calls[0][1])).toContain(`"fileUri":"${url}"`);
    expect(JSON.stringify(ask.mock.calls[1][1])).toContain("inlineData");
  });
});

describe("a screenshot", () => {
  const image = { mimeType: "image/jpeg", data: "/9j/AAAA" };

  it("is looked at instead of a link", async () => {
    const { run, ask, loadPicture } = setup([reply(title("Interstellar", 2014))]);
    expect(await run({ image })).toMatchObject({ status: "matched", candidates: [{ tmdbId: 157336 }] });
    expect(JSON.stringify(ask.mock.calls[0][1])).toContain("/9j/AAAA");
    expect(loadPicture).not.toHaveBeenCalled();
  });

  it("is tried again when there was no answer, but not when nothing was recognised", async () => {
    // A post sent in a message is only fetched when its words leave it open.
    const loadImage = vi.fn(async () => image);
    expect(await setup([reply()]).run({ loadImage })).toMatchObject({ status: "unresolved" });
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(await setup([]).run({ image })).toMatchObject({ status: "unresolved", incomplete: true });
    expect(await setup([reply()]).run({ image })).toMatchObject({ status: "unresolved", incomplete: false });
  });

  it("counts as a capture of its own", () => {
    const shared = (key?: string) => normalizeCaptureRequest({ requestId: "4ff8d3a6-6f0f-4b7e-9f57-0a4f8a1f0c11", surface: "instagram_dm", clientCapturedAt: "2026-12-31T10:00:00.000Z" }, key).fingerprint;
    expect(shared("a")).not.toBe(shared("b"));
    const print = (data: string) => normalizeCaptureRequest({ requestId: "4ff8d3a6-6f0f-4b7e-9f57-0a4f8a1f0c11", image: { mimeType: "image/jpeg", data }, surface: "android_share", clientCapturedAt: "2026-12-31T10:00:00.000Z" }).fingerprint;
    expect(print("/9j/AAAA")).not.toBe(print("/9j/BBBB"));
  });
});

describe("a title that TMDB does not have", () => {
  const answer = () => [reply(title("Village Nights", 2025))];

  it("comes from the one Wikipedia article that fits, and is saved", async () => {
    const { run } = setup(answer(), wiki({ title: "Village Nights (film)", description: "2025 Botswana film", extract: "Village Nights is a drama." }, { title: "Village", description: "Human settlement" }));
    const extraction = await run();
    expect(toEnrichResponse(extraction)).toMatchObject({ resolutionStatus: "matched", title: "Village Nights", releaseYear: 2025, contentType: "movie", matchCandidates: [] });
    const capture = normalizeCaptureRequest({ requestId: "4ff8d3a6-6f0f-4b7e-9f57-0a4f8a1f0c11", url: POST, surface: "web_paste", clientCapturedAt: "2026-12-31T10:00:00.000Z" });
    const saved = buildBookmark({ uid: "u", captureId: "c", surface: "web_paste", capture, extraction, now: Timestamp.now() });
    expect(saved).toMatchObject({ media: { title: "Village Nights", type: "movie", releaseYear: 2025 }, resolution: { status: "matched", provider: null, selectedBy: "auto" } });
  });

  it.each([
    ["another year", { title: "Village Nights", description: "1994 film" }],
    ["something else", { title: "Village Nights", description: "2025 album" }],
    ["another name", { title: "Village Days", description: "2025 film" }],
  ])("is not taken from %s", async (_name, page) => {
    expect((await setup(answer(), wiki(page)).run()).status).toBe("unresolved");
  });
});

it("drops answers that are not in the agreed shape", () => {
  const text = (value: string) => ({ candidates: [{ content: { parts: [{ text: value }] } }] });
  expect(parseAnswer(text("I think it is Dune"))).toEqual([]);
  expect(parseAnswer(text('{"titles":[{"title":"Dune","certainty":"maybe"},{"title":7,"certainty":"certain"}]}'))).toEqual([]);
  expect(parseAnswer(null)).toEqual([]);
  expect(parseAnswer(text('```json\n{"titles":[{"title":"Dune","year":"2021","certainty":"likely","seenIn":"text"}]}\n```'))).toMatchObject([{ title: "Dune", year: 2021, named: false, strength: "mention" }]);
});
