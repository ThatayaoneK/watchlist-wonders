import type { Bookmark, DigestPreferences } from "./database";

export interface LibraryFilters {
  genre?: string;
  provider?: string;
  status?: string;
  mood?: string;
  type?: string;
  /** A collection id, or "none" for items in no collection. */
  collection?: string;
  /** "yes" shows only items whose title still has to be chosen or found. */
  attention?: string;
}
export type LibrarySort = "newest" | "oldest" | "title" | "year";
export const LIBRARY_SORTS: ReadonlyArray<{ value: LibrarySort; label: string }> = [
  { value: "newest", label: "Newest saved" },
  { value: "oldest", label: "Oldest saved" },
  { value: "title", label: "Title A to Z" },
  { value: "year", label: "Release year" },
];

const normalize = (value: string): string => value.trim().toLocaleLowerCase();
const savedAt = (bookmark: Bookmark): number => Date.parse(bookmark.created_at) || 0;

export function bookmarkGenres(bookmark: Bookmark): string[] {
  const raw = bookmark.metadata?.genres;
  return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string") : [];
}

/** True while Watchmarks does not know the title and the person has not said "keep it as a link". */
export function isUnresolvedBookmark(bookmark: Bookmark): boolean {
  const { metadata } = bookmark;
  if (metadata?.resolution_selected_by === "manual") return false;
  if (metadata?.resolution_status === "matched") return false;
  return bookmark.enriched === false || Boolean(bookmark.enrich_fail_reason)
    || ["unresolved", "needs_selection", "pending", "failed"].includes(String(metadata?.resolution_status));
}

function fuzzyIncludes(haystack: string, needle: string): boolean {
  let index = 0;
  for (const character of haystack) {
    if (character === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return false;
}

function matchesFilters(bookmark: Bookmark, filters: LibraryFilters): boolean {
  const collections = bookmark.collection_ids ?? [];
  if (filters.provider && bookmark.provider !== filters.provider) return false;
  if (filters.status && bookmark.status !== filters.status) return false;
  if (filters.type && bookmark.type !== filters.type) return false;
  if (filters.collection === "none" ? collections.length > 0 : filters.collection && !collections.includes(filters.collection)) return false;
  if (filters.attention === "yes" && !isUnresolvedBookmark(bookmark)) return false;
  if (filters.mood && !bookmark.mood_tags.some((mood) => normalize(mood) === normalize(filters.mood!))) return false;
  if (filters.genre && !bookmarkGenres(bookmark).some((genre) => normalize(genre) === normalize(filters.genre!))) return false;
  return true;
}

function relevance(bookmark: Bookmark, term: string): number {
  if (!term) return 0;
  const title = normalize(bookmark.title);
  const { metadata } = bookmark;
  const searchable = [
    title, bookmark.provider, bookmark.type, ...bookmark.tags, ...bookmark.mood_tags, ...bookmarkGenres(bookmark),
    metadata?.source_title, metadata?.source_author, metadata?.original_title, bookmark.notes,
  ].filter((value): value is string => typeof value === "string").map(normalize);
  if (title === term) return 0;
  if (title.startsWith(term)) return 1;
  if (searchable.some((value) => value.startsWith(term))) return 2;
  if (searchable.some((value) => value.includes(term))) return 3;
  return fuzzyIncludes(title, term) ? 5 : Number.POSITIVE_INFINITY;
}

const compare: Record<LibrarySort, (left: Bookmark, right: Bookmark) => number> = {
  newest: (left, right) => savedAt(right) - savedAt(left),
  oldest: (left, right) => savedAt(left) - savedAt(right),
  title: (left, right) => left.title.localeCompare(right.title),
  year: (left, right) => (right.release_year ?? 0) - (left.release_year ?? 0),
};

/** The one search, filter and sort used by the web and mobile library. */
export function browseLibrary(bookmarks: Bookmark[], query: string, filters: LibraryFilters = {}, sort: LibrarySort = "newest"): Bookmark[] {
  const term = normalize(query);
  return bookmarks
    .filter((bookmark) => matchesFilters(bookmark, filters))
    .map((bookmark) => ({ bookmark, score: relevance(bookmark, term) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((left, right) => left.score - right.score || compare[sort](left.bookmark, right.bookmark) || left.bookmark.title.localeCompare(right.bookmark.title))
    .map(({ bookmark }) => bookmark);
}

export const COLLECTION_NAME_MAX = 40;

export function cleanCollectionName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (!cleaned) throw new Error("Give the collection a name.");
  if (cleaned.length > COLLECTION_NAME_MAX) throw new Error(`Collection names can be up to ${COLLECTION_NAME_MAX} characters.`);
  return cleaned;
}

export function defaultDigest(): DigestPreferences {
  let timeZone = "UTC";
  try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { /* Very old engines keep UTC. */ }
  return { enabled: false, hour: 18, time_zone: timeZone, push: true, email: false };
}
