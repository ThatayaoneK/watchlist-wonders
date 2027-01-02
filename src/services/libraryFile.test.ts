import { expect, it } from "vitest";
import { libraryCsv, libraryFileName } from "@watchmarks/shared/libraryFile";
import type { Bookmark, BookmarkCollection } from "@/types/database";

it("writes every bookmark as one row, whatever its text holds", () => {
  const items = [
    { title: 'Say "hi", Amélie', type: "movie", provider: "imdb", status: "done", runtime_minutes: 122, release_year: 2001, user_rating: 5, notes: "two\nlines", source_url: "https://a.example/?x=1,2", collection_ids: ["c1", "gone", "c2"], created_at: "2027-01-02T10:00:00.000Z" },
    { title: '=HYPERLINK("https://bad.example")', type: "video", provider: "tiktok", status: "backlog", created_at: "" },
  ] as unknown as Bookmark[];
  const collections = [{ id: "c1", name: "French" }, { id: "c2", name: "Sunday" }] as BookmarkCollection[];
  expect(libraryCsv(items, collections)).toBe([
    "\uFEFFTitle,Type,Saved from,Status,Runtime (min),Year,My rating,Notes,Link,Collections,Added",
    '"Say ""hi"", Amélie",movie,imdb,done,122,2001,5,"two\nlines","https://a.example/?x=1,2",French; Sunday,2027-01-02',
    `"'=HYPERLINK(""https://bad.example"")",video,tiktok,backlog,,,,,,,`, "",
  ].join("\r\n"));
  expect(libraryFileName(new Date("2027-01-02T10:00:00Z"))).toBe("watchmarks-2027-01-02.csv");
});
