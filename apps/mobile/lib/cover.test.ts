import { describe, expect, it } from "vitest";
import type { Bookmark } from "@watchmarks/shared/database";
import { coverUrl, shortTitle, watchNext } from "./cover";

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

describe("watchNext", () => {
  const item = (id: string, extra: Partial<Bookmark>) => ({ id, status: "backlog", poster_url: "https://x.test/a.jpg", created_at: "2026-01-01", ...extra }) as Bookmark;
  it("follows priority, then the newest, and skips items without a title or picture", () => {
    const items = [item("old", {}), item("new", { created_at: "2026-02-01" }), item("unknown", { priority: 9 }), item("bare", { priority: 8, poster_url: null }), item("done", { priority: 7, status: "done" })];
    const unresolved = (entry: Bookmark) => entry.id === "unknown";
    expect(watchNext(items, unresolved)?.id).toBe("new");
    expect(watchNext([...items, item("first", { priority: 5 })], unresolved)?.id).toBe("first");
    expect(watchNext([], unresolved)).toBeNull();
  });
});
