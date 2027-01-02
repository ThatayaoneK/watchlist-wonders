import type { Bookmark, BookmarkCollection } from "./database";

const HEADERS = ["Title", "Type", "Saved from", "Status", "Runtime (min)", "Year", "My rating", "Notes", "Link", "Collections", "Added"];

/** One cell. Titles come from other people's posts, so nothing may start like a formula in a spreadsheet. */
function cell(value: unknown): string {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The whole library as a file that Excel, Google Sheets and Numbers open. */
export function libraryCsv(bookmarks: readonly Bookmark[], collections: readonly BookmarkCollection[]): string {
  const names = new Map(collections.map((item) => [item.id, item.name]));
  const rows = bookmarks.map((item) => [
    item.title, item.type, item.provider, item.status, item.runtime_minutes, item.release_year, item.user_rating, item.notes, item.source_url,
    (item.collection_ids ?? []).flatMap((id) => names.get(id) ?? []).join("; "),
    Date.parse(item.created_at) ? new Date(item.created_at).toISOString().slice(0, 10) : "",
  ]);
  // Without the mark at the start, Excel reads letters such as é wrongly.
  return `\uFEFF${[HEADERS, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
export const libraryFileName = (now = new Date()): string => `watchmarks-${now.toISOString().slice(0, 10)}.csv`;
