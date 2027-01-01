import { describe, expect, it } from "vitest";
import { coverUrl, shortTitle } from "./cover";

describe("coverUrl", () => {
  it("keeps real pictures and drops site logos", () => {
    expect(coverUrl("https://image.tmdb.org/t/p/w500/a.jpg")).toBe("https://image.tmdb.org/t/p/w500/a.jpg");
    expect(coverUrl("https://scontent.cdninstagram.com/v/t51/a.jpg")).toBe("https://scontent.cdninstagram.com/v/t51/a.jpg");
    for (const logo of ["https://static.cdninstagram.com/rsrc.php/v4/yG/r/a.png", "https://www.instagram.com/favicon.ico", "", null, undefined, "data:image/png;base64,AA"]) expect(coverUrl(logo)).toBeNull();
  });
});

describe("shortTitle", () => {
  it("removes only the site at the end", () => {
    expect(shortTitle("Movie Clips (@epic.shorts.framez) • Instagram reel")).toBe("Movie Clips (@epic.shorts.framez)");
    expect(shortTitle("Dream Scenario #a24 | Brycejv")).toBe("Dream Scenario #a24 | Brycejv");
    expect(shortTitle("Instagram reel")).toBe("Instagram reel");
    expect(shortTitle("• Instagram reel")).toBe("• Instagram reel");
  });
});
