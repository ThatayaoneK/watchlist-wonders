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

/** True when reading the link again could add a title, genres or a description. */
export function canLookUp(bookmark: Bookmark): boolean {
  if (isUnresolvedBookmark(bookmark)) return true;
  const { metadata } = bookmark;
  return Boolean(metadata?.tmdb_id) && metadata?.resolution_selected_by !== "manual"
    && !(Number(metadata?.resolution_version) >= 2) && (!bookmarkGenres(bookmark).length || !metadata?.overview);
}

export interface LookupProgress { done: number; total: number; found: number; toChoose: number }

/** An error that would repeat for every item, such as no connection or a lookup service that is not live. */
function stopsLookup(error: unknown, done: number): boolean {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  const name = code.replace("functions/", "");
  if (name === "failed-precondition" || name === "invalid-argument") return false;
  // The server names the missing item. A missing function gives only the code.
  if (name === "not-found") return !message.includes(" ");
  return name !== "internal" || done === 0;
}

/** Looks up many items, two at a time. An error about one item skips it; any other stops the run and is thrown. */
export async function lookUpAll(
  ids: string[],
  lookUp: (id: string) => Promise<{ status: string; candidates: unknown[] }>,
  onProgress: (progress: LookupProgress) => void,
): Promise<LookupProgress> {
  const progress: LookupProgress = { done: 0, total: ids.length, found: 0, toChoose: 0 };
  const queue = [...ids];
  const errors: unknown[] = [];
  const work = async () => {
    while (queue.length && !errors.length) {
      try {
        const result = await lookUp(queue.shift()!);
        if (result.status === "matched") progress.found += 1;
        else if (result.status === "needs_selection") progress.toChoose += 1;
      } catch (error) {
        if (stopsLookup(error, progress.done)) { errors.push(error); return; }
      }
      progress.done += 1;
      onProgress({ ...progress });
    }
  };
  await Promise.all([work(), work()]);
  if (errors.length) throw errors[0];
  return progress;
}

/** The outcome in words, for the web and the phone. */
export function lookupSummary({ total, found, toChoose }: LookupProgress): string {
  if (!found && !toChoose) return `Checked ${total}. No new titles found. Open an item to search for it by name.`;
  return [`Checked ${total}.`, found && `Filled in ${found}.`, toChoose && `${toChoose} ${toChoose === 1 ? "needs" : "need"} you to choose the title.`].filter(Boolean).join(" ");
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
    metadata?.source_title, metadata?.source_author, metadata?.original_title, bookmark.notes, term.includes(".") ? bookmark.source_url : null,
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

/** Leaves out "• Instagram reel" and the like, because the card already shows where an item is from. */
export function shortTitle(title: string): string {
  return title.replace(/\s*[•·|]\s*(Instagram|Facebook|TikTok|YouTube)( (reel|post|photo|video|short)s?)?\s*$/i, "").trim() || title;
}

export const COLLECTION_NAME_MAX = 40;

/** The most collections the database rules accept on one item. */
export const MAX_COLLECTIONS = 20;

/** An item's collections with one added, or null when it is already there. */
export function withCollection(bookmark: Pick<Bookmark, "collection_ids">, id: string): string[] | null {
  const ids = bookmark.collection_ids ?? [];
  if (ids.includes(id)) return null;
  if (ids.length >= MAX_COLLECTIONS) throw new Error(`An item can be in up to ${MAX_COLLECTIONS} collections.`);
  return [...ids, id];
}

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
