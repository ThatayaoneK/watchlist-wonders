import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LibraryCard } from "@/features/library/components/LibraryCard";
import { Selectable, SelectButton } from "@/features/library/components/Selectable";
import { useAllLibraryBookmarks } from "@/features/library/useLibraryBookmarks";
import { useCollections } from "@/features/library/useCollections";
import { bookmarkGenres, LIBRARY_SORTS } from "@watchmarks/shared/library";
import { PostResults } from "@/features/posts/PostResults";
import { browseLibrary, type LibraryFilters, type LibrarySort } from "../rankSavedBookmarks";

type Option = { value: string; label: string };
const FILTER_KEYS = ["genre", "provider", "status", "mood", "type", "collection", "attention"] as const;
const TYPES: Option[] = [
  { value: "movie", label: "Movies" }, { value: "series", label: "Series" }, { value: "episode", label: "Episodes" },
  { value: "video", label: "Videos" }, { value: "doc", label: "Documentaries" }, { value: "other", label: "Posts and links" },
];
const STATUSES: Option[] = [
  { value: "backlog", label: "Want to watch" }, { value: "watching", label: "Watching" }, { value: "done", label: "Watched" }, { value: "dropped", label: "Not for me" },
];

function options(values: Array<string | null | undefined>): Option[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort().map((value) => ({ value, label: value }));
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const filters: LibraryFilters = Object.fromEntries(FILTER_KEYS.flatMap((key) => (params.get(key) ? [[key, params.get(key)!]] : [])));
  const sort = LIBRARY_SORTS.find((item) => item.value === params.get("sort"))?.value ?? "newest";
  const isNarrowed = Boolean(query.trim()) || Object.keys(filters).length > 0 || sort !== "newest";
  const library = useAllLibraryBookmarks(isNarrowed);
  const collections = useCollections();
  const { bookmarks } = library;
  const visible = useMemo(() => bookmarks.filter((bookmark) => !bookmark.is_vaulted), [bookmarks]);
  const filterKey = JSON.stringify(filters);
  const results = useMemo(() => browseLibrary(visible, query, JSON.parse(filterKey) as LibraryFilters, sort), [visible, query, filterKey, sort]);
  const collectionName = collections.data?.find((item) => item.id === filters.collection)?.name;

  const set = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });

  return (
    <Selectable bookmarks={visible}>
    <main className="min-h-screen px-5 pb-24 pt-28 text-white sm:px-10 lg:px-14">
      <header className="mx-auto max-w-5xl">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">{collectionName ? "Collection" : "Your saved library"}</p>
        <h1 className="mt-2 text-3xl font-bold sm:text-4xl">{collectionName ?? (filters.attention ? "Needs attention" : "Find something you saved")}</h1>
        <label className="mt-7 flex min-h-12 items-center gap-3 rounded-xl border border-white/15 bg-white/[0.04] px-4 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30">
          <Search className="h-5 w-5 text-white/45" aria-hidden="true" />
          <span className="sr-only">Search saved titles</span>
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title, words from a post, creator, genre, or link" className="w-full bg-transparent py-3 text-base outline-none placeholder:text-white/35" />
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Search filters">
          <Filter label="Collection" all="All collections" value={filters.collection} options={[...(collections.data ?? []).map((item) => ({ value: item.id, label: item.name })), { value: "none", label: "In no collection" }]} onChange={(value) => set("collection", value)} />
          <Filter label="Type" all="All types" value={filters.type} options={TYPES} onChange={(value) => set("type", value)} />
          <Filter label="Provider" all="All providers" value={filters.provider} options={options(visible.map((item) => item.provider))} onChange={(value) => set("provider", value)} />
          <Filter label="Status" all="All statuses" value={filters.status} options={STATUSES} onChange={(value) => set("status", value)} />
          <Filter label="Genre" all="All genres" value={filters.genre} options={options(visible.flatMap(bookmarkGenres))} onChange={(value) => set("genre", value)} />
          <Filter label="Mood" all="All moods" value={filters.mood} options={options(visible.flatMap((item) => item.mood_tags))} onChange={(value) => set("mood", value)} />
          <Filter label="Match" all="Matched or not" value={filters.attention} options={[{ value: "yes", label: "Needs attention" }]} onChange={(value) => set("attention", value)} />
          <Filter label="Sort" value={sort} options={[...LIBRARY_SORTS]} onChange={(value) => set("sort", value === "newest" ? "" : value as LibrarySort)} />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <Link to="/collections" className="text-primary hover:underline">Manage collections</Link>
          <Link to="/captures" className="text-primary hover:underline">Save history</Link>
          {isNarrowed && <button type="button" className="text-white/60 hover:text-white" onClick={() => { setQuery(""); setParams({}, { replace: true }); }}>Clear filters</button>}
        </div>
      </header>

      <section className="mx-auto mt-10 max-w-7xl" aria-labelledby="saved-results-title">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <h2 id="saved-results-title" className="flex-1 text-xl font-semibold">Saved results</h2>
          {results.length > 0 && <SelectButton all={results.map((item) => item.id)} />}
          <span className="flex items-center gap-2 text-sm text-white/45" aria-live="polite">
            {library.isFetchingNextPage && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {results.length} found{isNarrowed && !library.isComplete ? " so far" : ""}
          </span>
        </div>
        {library.isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-white/45" aria-label="Loading saved titles" />
        ) : library.isError ? (
          <div role="alert"><p>Could not load your saved titles.</p><Button variant="outline" onClick={() => void library.refetch()}>Try again</Button></div>
        ) : results.length ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
            {results.map((bookmark) => <LibraryCard key={bookmark.id} bookmark={bookmark} />)}
          </div>
        ) : (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] p-8 text-center text-white/55">
            {isNarrowed && !library.isComplete ? "Looking through the rest of your library." : "No saved titles match yet."}
          </p>
        )}
        {query.trim() && !Object.keys(filters).length && <PostResults query={query} bookmarks={visible} />}
        {library.hasNextPage && !isNarrowed && (
          <div className="mt-10 flex justify-center">
            <Button variant="outline" onClick={() => void library.fetchNextPage()} disabled={library.isFetchingNextPage}>
              {library.isFetchingNextPage ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading</> : "Load more"}
            </Button>
          </div>
        )}
      </section>
    </main>
    </Selectable>
  );
}

function Filter({ label, all, value, options: items, onChange }: { label: string; all?: string; value?: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <label className="text-xs text-white/50">
      <span className="sr-only">{label}</span>
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value)} className="min-h-11 w-full rounded-lg border border-white/10 bg-[#19191c] px-3 text-sm capitalize text-white outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {all && <option value="">{all}</option>}
        {items.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}
