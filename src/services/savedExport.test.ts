import { describe, expect, it } from "vitest";
import { parseSavedExport } from "@watchmarks/shared";

describe("saved-items export", () => {
  it("reads Instagram saved posts and collections, and joins them by link", () => {
    const json = JSON.stringify({
      saved_saved_media: [{ title: "filmfan", string_map_data: { "Saved on": { href: "https://www.instagram.com/reel/AAA111/", timestamp: 1 } } }],
      saved_saved_collections: [
        { title: "Collection", string_map_data: { Name: { value: "Films to w\u00c3\u00a1tch" } } },
        { string_map_data: { Name: { href: "https://www.instagram.com/reel/AAA111/", value: "filmfan" }, "Added Time": { timestamp: 2 } } },
        { string_map_data: { Name: { href: "https://www.instagram.com/p/BBB222/", value: "other" } } },
      ],
    });
    expect(parseSavedExport(json)).toEqual([
      { url: "https://www.instagram.com/reel/AAA111/", title: "filmfan", collection: "Films to wátch" },
      { url: "https://www.instagram.com/p/BBB222/", title: null, collection: "Films to wátch" },
    ]);
  });

  it("reads HTML exports and ignores profile and unsafe links", () => {
    const html = `<html><a href="https://www.facebook.com/watch/?v=123&amp;x=1">a</a><a href="https://www.instagram.com/someone">b</a><a href="javascript:alert(1)">c</a></html>`;
    expect(parseSavedExport(html).map((item) => item.url)).toEqual(["https://www.facebook.com/watch/?v=123&x=1"]);
  });

  it("finds nothing in unrelated files and rejects broken JSON", () => {
    expect(parseSavedExport("{\"messages\":[]}")).toEqual([]);
    expect(() => parseSavedExport("{oops")).toThrow();
  });
});
