import { useMemo } from "react";
import { Link } from "react-router-dom";
import { FOUND_IN_LABELS, searchPosts } from "@watchmarks/shared/posts";
import { postSource } from "./names";
import type { Bookmark } from "@/types/database";
import { usePosts } from "./usePosts";

const SHOWN = 30;

/** Posts whose words, creator or link fit the search. Kept apart from the saved titles above it. */
export function PostResults({ query, bookmarks }: { query: string; bookmarks: Bookmark[] }) {
  const posts = usePosts();
  const hits = useMemo(() => searchPosts(posts.data ?? [], query, bookmarks), [posts.data, query, bookmarks]);
  if (posts.isError) return <p role="alert" className="mt-10 text-sm text-destructive">Could not search your saved posts.</p>;
  if (!hits.length) return null;
  return (
    <section className="mt-12" aria-labelledby="post-results-title">
      <h2 id="post-results-title" className="text-xl font-semibold">Posts you saved <span className="ml-1 text-sm font-normal text-white/45">{hits.length}</span></h2>
      <ul className="mt-4 grid gap-3 md:grid-cols-2">
        {hits.slice(0, SHOWN).map(({ post, bookmarkId, foundIn, excerpt }) => (
          <li key={post.id} className="min-w-0">
            <Link to={bookmarkId ? `/b/${bookmarkId}` : `/post/${post.id}`} className="block h-full rounded-xl border border-white/10 bg-white/[0.03] p-4 hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <span className="block text-xs text-white/50">{[postSource(post), FOUND_IN_LABELS[foundIn]].filter(Boolean).join(" · ")}</span>
              <span className="mt-1.5 line-clamp-3 break-words text-sm text-white/85">{excerpt}</span>
              {post.titles.length > 0 && <span className="mt-2 block truncate text-xs text-white/50">{post.titles.filter((title) => title.status !== "rejected").map((title) => title.title).join(", ")}</span>}
            </Link>
          </li>
        ))}
      </ul>
      {hits.length > SHOWN && <p className="mt-3 text-sm text-white/50">Showing the best {SHOWN}. Add a word to narrow it down.</p>}
    </section>
  );
}
