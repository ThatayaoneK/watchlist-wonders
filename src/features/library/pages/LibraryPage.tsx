import { Link } from "react-router-dom";
import { FolderOpen, Loader2, Plus, Search, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMemo, useState } from "react";
import { buildLibraryGroups } from "../model";
import { useAllLibraryBookmarks } from "../useLibraryBookmarks";
import { canLookUp } from "@watchmarks/shared/library";
import { FindDetails } from "../components/FindDetails";
import { HiddenItems } from "../components/HiddenItems";
import { Selectable, SelectButton } from "../components/Selectable";
import { LibraryRail } from "../components/LibraryRail";
import { PostsToReview } from "@/features/posts/PostsToReview";

export default function LibraryPage() {
  // Every page is loaded, because a pick from only the newest items would not be a fair one.
  const query = useAllLibraryBookmarks(true);
  // Keeps the result on screen after the last item was filled in.
  const [lookedUp, setLookedUp] = useState(false);
  const uniqueBookmarks = query.bookmarks;
  const groups = useMemo(() => buildLibraryGroups(uniqueBookmarks), [uniqueBookmarks]);
  const next = query.isComplete || query.isError ? groups.watchNext : null;

  if (query.isLoading) {
    return <main className="flex min-h-screen items-center justify-center pt-[72px]"><Loader2 className="h-6 w-6 animate-spin text-white/50" aria-label="Loading library" /></main>;
  }

  return (
    <Selectable bookmarks={uniqueBookmarks}>
    <main className="min-h-screen pb-24 pt-[72px] text-white">
      {next ? (
        <section className="relative min-h-[42vh] overflow-hidden border-b border-white/[0.06] px-5 py-12 sm:px-10 lg:px-14" aria-labelledby="watch-next-title">
          {next.bookmark.backdrop_url && <img src={next.bookmark.backdrop_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25" />}
          <div className="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/20" />
          <div className="relative max-w-2xl">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Watch this next</p>
            <h1 id="watch-next-title" className="text-4xl font-black sm:text-6xl">{next.bookmark.title}</h1>
            <p className="mt-4 max-w-xl text-white/65">{next.reason}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button asChild><Link to={`/b/${next.bookmark.id}`}>Open details</Link></Button>
              <Button asChild variant="outline"><Link to="/tonight"><Sparkles className="mr-2 h-4 w-4" />Help me pick</Link></Button>
            </div>
          </div>
        </section>
      ) : groups.allSaved.length > 0 && !query.isComplete && !query.isError ? (
        <div className="min-h-[42vh] border-b border-white/[0.06]" />
      ) : groups.allSaved.length === 0 && !query.isError ? (
        <section className="px-5 py-16 text-center sm:px-10">
          <h1 className="text-3xl font-bold">Your library is ready for its first save</h1>
          <p className="mx-auto mt-3 max-w-lg text-white/55">Paste a link or add a title manually. Saved items stay separate from recommendations.</p>
          <Button asChild className="mt-6"><Link to="/new"><Plus className="mr-2 h-4 w-4" />Add a title</Link></Button>
        </section>
      ) : null}

      <div className="space-y-10 px-5 py-10 sm:px-10 lg:px-14">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold">Your saved library</h1>
          <div className="flex flex-wrap gap-2">
            {groups.allSaved.length > 0 && <SelectButton />}
            <Button asChild variant="outline"><Link to="/collections"><FolderOpen className="mr-2 h-4 w-4" />Collections</Link></Button>
            <Button asChild variant="outline"><Link to="/search"><Search className="mr-2 h-4 w-4" />Search</Link></Button>
          </div>
        </div>
        {(lookedUp || uniqueBookmarks.some(canLookUp) || query.hasNextPage) && <FindDetails known={uniqueBookmarks.some(canLookUp)} onStart={() => setLookedUp(true)} />}
        <PostsToReview bookmarks={uniqueBookmarks} ready={query.isComplete} />
        <HiddenItems bookmarks={uniqueBookmarks} />
        <LibraryRail title="Continue Watching" bookmarks={groups.continueWatching} />
        <LibraryRail title="Recently Saved" bookmarks={groups.recentlySaved} />
        {groups.savedByGenreOrMood.map((group) => <LibraryRail key={group.title} title={group.title} bookmarks={group.bookmarks} />)}
        <LibraryRail title="Needs Attention" bookmarks={groups.unresolved} />
        {groups.unresolved.length > 0 && <Link to="/search?attention=yes" className="!mt-0 inline-block text-sm text-primary hover:underline">Review everything that needs attention</Link>}
        <LibraryRail title="All saved" bookmarks={groups.allSaved} />
        {query.isError && <p role="alert" className="text-sm text-destructive">Could not load your saved library. Try again.</p>}
      </div>
    </main>
    </Selectable>
  );
}
