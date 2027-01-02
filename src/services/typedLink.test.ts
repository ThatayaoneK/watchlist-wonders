import { describe, expect, it } from "vitest";
import { titlePage, typedLink } from "@watchmarks/shared/capture";

describe("typedLink", () => {
  it.each([
    ["https://youtu.be/abc", "https://youtu.be/abc"],
    ["Watch this https://youtu.be/abc", "https://youtu.be/abc"],
    ["youtube.com/watch?v=abc", "https://youtube.com/watch?v=abc"],
    ["www.imdb.com", "https://www.imdb.com/"],
  ])("sees a link in %s", (text, link) => expect(typedLink(text)).toBe(link));
  it.each(["Dune", "Dune (2021)", "Mr. Robot", "S.W.A.T.", "Face/Off", "E.T.", "Fate/stay night", "50/50", ""])("takes %s for a title", (text) => expect(typedLink(text)).toBeNull());
  it("names one title by its own page", () => expect(titlePage({ mediaType: "tv", tmdbId: 5 })).toBe("https://www.themoviedb.org/tv/5"));
});
