import type { Bookmark } from "./database";
import { bookmarkGenres, isUnresolvedBookmark } from "./library";

export interface PickFilters { minutes?: number; genre?: string }
export interface Pick { bookmark: Bookmark; reason: string }

/** How much time the person has. */
export const PICK_TIMES: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 30, label: "30 min" }, { minutes: 60, label: "1 hour" }, { minutes: 90, label: "1½ hours" }, { minutes: 120, label: "2 hours" }, { minutes: 180, label: "3 hours" },
];
/** A title someone swapped away stays away this long. */
export const PICK_SKIP_MS = 7 * 86_400_000;

const WATCHABLE: ReadonlySet<Bookmark["type"]> = new Set(["movie", "series", "episode", "doc", "video"]);
const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

/** Saved titles with a known name that nobody started, dropped or planned for a later day. */
function waiting(bookmarks: readonly Bookmark[]): Bookmark[] {
  return bookmarks.filter((item) => item.status === "backlog" && !item.is_vaulted && WATCHABLE.has(item.type) && !isUnresolvedBookmark(item));
}

/** The genres there is something to pick from, most common first. */
export function pickGenres(bookmarks: readonly Bookmark[]): string[] {
  const counts = new Map<string, number>();
  for (const item of waiting(bookmarks)) for (const genre of new Set(bookmarkGenres(item))) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([genre]) => genre);
}

/** What the person thinks of a title, from -2 to 2. */
function opinion(item: Bookmark): number {
  if (item.user_rating) return item.user_rating - 3;
  if (item.status === "done" || item.status === "watching") return 0.5;
  return item.status === "dropped" ? -1 : 0;
}

function tastes(bookmarks: readonly Bookmark[]): Map<string, number> {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const item of bookmarks) {
    const value = opinion(item);
    if (!value) continue;
    for (const genre of bookmarkGenres(item)) {
      const total = totals.get(genre) ?? { sum: 0, count: 0 };
      totals.set(genre, { sum: total.sum + value, count: total.count + 1 });
    }
  }
  // One opinion says less about a genre than many.
  return new Map([...totals].map(([genre, { sum, count }]) => [genre, sum / (count + 1)]));
}

/** From 0 to 1. The same all day for one title, so that picks do not jump around but do change tomorrow. */
function chance(id: string, now: Date): number {
  let hash = 2166136261;
  for (const character of `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}:${id}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967295;
}

function savedAgo(weeks: number): string {
  if (weeks < 1) return "Saved this week";
  if (weeks < 9) return `Saved ${Math.floor(weeks) === 1 ? "a week" : `${Math.floor(weeks)} weeks`} ago`;
  return `Waiting for ${Math.floor(weeks / 4.35)} months`;
}

/**
 * Saved titles to watch now, best first. It looks at the genres of what the person rated, watched and dropped,
 * and gives titles that have waited long a better chance. A title of unknown length comes after those that surely fit.
 */
export function pickTitles(bookmarks: readonly Bookmark[], filters: PickFilters = {}, now = new Date(), skipped: ReadonlySet<string> = new Set()): Pick[] {
  const taste = tastes(bookmarks);
  const liked = bookmarks.filter((item) => (item.user_rating ?? 0) >= 4);
  const { minutes, genre } = filters;
  return waiting(bookmarks)
    .filter((item) => !skipped.has(item.id))
    .filter((item) => !genre || bookmarkGenres(item).some((value) => same(value, genre)))
    .filter((item) => !minutes || !item.runtime_minutes || item.runtime_minutes <= minutes)
    .map((bookmark) => {
      const genres = bookmarkGenres(bookmark);
      const fondness = genres.length ? genres.reduce((sum, value) => sum + (taste.get(value) ?? 0), 0) / genres.length : 0;
      const weeks = Math.max(0, (now.getTime() - (Date.parse(bookmark.created_at) || now.getTime())) / (7 * 86_400_000));
      const first = bookmark.queue_status === "up_next";
      const score = (first ? 10 : 0) + fondness * 3 + Math.min(weeks, 8) * 0.25 - Math.min(bookmark.shown_count || 0, 5) * 0.4 + chance(bookmark.id, now) * 1.5
        - (minutes && !bookmark.runtime_minutes ? 100 : 0);
      // Names the liked title that has the most in common.
      const shared = (item: Bookmark) => bookmarkGenres(item).filter((value) => genres.includes(value)).length;
      const like = fondness > 0.4 ? [...liked].sort((left, right) => shared(right) - shared(left))[0] : undefined;
      const reason = first ? "You put this up next" : like && shared(like) ? `Because you liked ${like.title}` : savedAgo(weeks);
      return { bookmark, reason, score };
    })
    .sort((left, right) => right.score - left.score || left.bookmark.id.localeCompare(right.bookmark.id))
    .map(({ bookmark, reason }) => ({ bookmark, reason }));
}

/** The one title shown at the top of the library. */
export const watchNext = (bookmarks: readonly Bookmark[], now = new Date(), fits: (bookmark: Bookmark) => boolean = () => true): Pick | null =>
  pickTitles(bookmarks, {}, now).find((pick) => fits(pick.bookmark)) ?? null;

/** Keeps the titles that were swapped away in the last week. Stored as id and time. */
export function recentSkips(stored: unknown, now = Date.now()): Record<string, number> {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, number] => typeof entry[1] === "number" && now - entry[1] < PICK_SKIP_MS));
}
