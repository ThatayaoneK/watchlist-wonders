import { describe, expect, it, vi } from "vitest";
import { extractContent, listedTitles, officialComments, readText } from ".";
import { fakeWeb } from "./fakeWeb";
import type { AskModel } from "./recognise";
import { mentionsFromText } from "./titles";

const reply = (...titles: object[]) => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ titles }) }] } }] } });
const named = (title: string, extra: object = {}) => ({ mention: title, title, originalTitle: null, year: null, type: "series", season: null, episode: null, certainty: "certain", seenIn: "caption", main: true, ...extra });
const deps = (answer?: ReturnType<typeof reply> | null, down = false) => ({
  fetcher: fakeWeb({}, { tmdbDown: down }).fetcher, tmdbApiKey: "k", youtubeApiKey: null,
  recognise: answer === undefined ? undefined : { ask: vi.fn<AskModel>(async () => answer ?? { status: 503, body: null }), loadPicture: async () => null },
});
const names = (text: string) => mentionsFromText(text).map((item) => item.title);

describe("lists read without a model", () => {
  it.each([
    ["numbers", "5 series you must watch 🔥\n\n1. Prison Break\n2. Dark (2017) - time travel\n3) Severance\n4. The Last of Us\n5. Breaking Bad\n\n#series #netflix"],
    ["bullets", "Save this\n• Prison Break\n• Dark\n• Severance\n• The Last of Us\n• Breaking Bad\nFollow for more"],
    ["emoji numbers", "1️⃣ Prison Break\n2️⃣ Dark\n3️⃣ Severance\n4️⃣ The Last of Us\n5️⃣ Breaking Bad"],
    ["one line", "My top 5: 1. Prison Break 2. Dark 3. Severance 4. The Last of Us 5. Breaking Bad"],
    ["lines under a heading", "Best shows ever:\nPrison Break\nDark\nSeverance\nThe Last of Us\nBreaking Bad\n\nWhich one is yours?"],
  ])("reads %s", (_kind, text) => {
    expect(names(text)).toEqual(["Prison Break", "Dark", "Severance", "The Last of Us", "Breaking Bad"]);
  });

  it("finds nothing in ordinary words", () => {
    expect(names("What a weekend with friends ❤️\n\nFollow for more\n#movies #weekend")).toEqual([]);
  });
});

describe("posts that name several titles", () => {
  it("keeps the caption as it is and looks every title up on its own", async () => {
    const text = "My list 🎬\n\n1. Interstelar\n2. La isla siniestra\n3. Dark\n4. Something Nobody Filmed\n\nwith Leonardo DiCaprio #netflix";
    const result = await extractContent({ text }, deps(reply(
      named("Interstellar", { mention: "Interstelar", type: "movie" }), named("La isla siniestra", { type: "movie" }), named("Dark"), named("Something Nobody Filmed"),
    )));
    expect(result.source.caption).toBe(text);
    const found = listedTitles(result);
    expect(found.map((item) => [item.mention, item.candidates[0]?.title ?? null, item.candidates[0]?.mediaType ?? null, item.certain])).toEqual([
      ["Interstelar", "Interstellar", "movie", true], ["La isla siniestra", "Shutter Island", "movie", true], ["Dark", "Dark", "tv", true], ["Something Nobody Filmed", null, null, false],
    ]);
    expect(result.reading).toMatchObject({ reader: "answered", picture: false, video: false });
  });

  it("offers a choice when two titles have the same name", async () => {
    const result = await extractContent({ text: "1. Dune\n2. Dark" }, deps(reply(named("Dune", { type: "movie" }), named("Dark"))));
    const [dune] = listedTitles(result);
    expect(dune.certain).toBe(false);
    expect(dune.candidates.slice(0, 2).map((item) => item.year).sort()).toEqual([1984, 2021]);
  });

  it("does not take a title mentioned in passing for a list", async () => {
    const result = await extractContent({ text: "Interstellar (2014) is the best film of the last twenty years, and it is so much better than Oppenheimer, which everybody keeps telling me to like for some reason I can't understand." },
      deps(reply(named("Interstellar", { type: "movie", year: 2014 }), named("Oppenheimer", { type: "movie", main: false }))));
    expect(result.status).toBe("matched");
    expect(listedTitles(result)).toEqual([]);
  });

  it("still reads a clear list when the model is busy, but not a shopping list", async () => {
    const list = await extractContent({ text: "Watch these:\n1. Dark\n2. Severance" }, deps(null));
    expect(listedTitles(list).map((item) => item.candidates[0]?.title)).toEqual(["Dark", "Severance"]);
    expect(list.reading?.reader).toBe("busy");
    const shopping = await extractContent({ text: "For the cake:\n- two eggs\n- brown sugar\n- flour" }, deps(null));
    expect(listedTitles(shopping)).toEqual([]);
  });

  it("does not believe a model that sees no titles when the words already gave one", async () => {
    const list = await extractContent({ text: "You have to watch Interstellar (2014)\n\nAlso good:\n1. Dark\n2. Severance" }, deps(reply()));
    expect(list.status).toBe("matched");
    expect(listedTitles(list).map((item) => item.candidates[0]?.title)).toEqual(expect.arrayContaining(["Dark", "Severance"]));
    expect(listedTitles(await extractContent({ text: "Packing list:\n1. Dark\n2. Severance" }, deps(reply())))).toEqual([]);
  });
});

describe("pasted text", () => {
  it("marks titles from comments and transcripts as such", async () => {
    const { titles } = await readText("@sam: it's Severance\nno, Dark!", "comment", deps(reply(named("Severance"), named("Dark"))));
    expect(titles.map((item) => [item.title, item.method])).toEqual([["Severance", "comment"], ["Dark", "comment"]]);
  });
  it("says when the title database is away", async () => {
    await expect(readText("1. Dark\n2. Severance", "caption", deps(null, true))).rejects.toThrow();
  });
  it("reads comments only from YouTube's own service, and only with a key", async () => {
    const api = "https://www.googleapis.com/youtube/v3/commentThreads";
    const web = fakeWeb({ [api]: { items: [{ snippet: { topLevelComment: { snippet: { textDisplay: "It's Severance" } } } }] } });
    const base = { fetcher: web.fetcher, tmdbApiKey: "k" };
    expect(await officialComments("https://youtu.be/abcdefghijk", { ...base, youtubeApiKey: "y" })).toBe("It's Severance");
    expect(await officialComments("https://youtu.be/abcdefghijk", { ...base, youtubeApiKey: null })).toBeNull();
    expect(await officialComments("https://www.instagram.com/reel/AbC123/", { ...base, youtubeApiKey: "y" })).toBeNull();
    expect(web.requests).toHaveLength(1);
  });
});
