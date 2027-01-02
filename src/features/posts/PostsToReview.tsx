import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { openTitles, postHeading, postsToReview } from "@watchmarks/shared/posts";
import type { Bookmark } from "@/types/database";
import { usePosts } from "./usePosts";

/** Posts with titles that still wait for a choice. */
export function PostsToReview({ bookmarks, ready }: { bookmarks: Bookmark[]; ready: boolean }) {
  const posts = usePosts();
  const waiting = useMemo(() => {
    const ids = new Set(bookmarks.map((item) => item.id));
    return postsToReview(posts.data ?? [], ids).map((post) => ({ post, count: openTitles(post, ids).filter((title) => title.status === "pending").length }));
  }, [posts.data, bookmarks]);
  if (!ready || !waiting.length) return null;
  return (
    <section aria-labelledby="posts-to-review" className="rounded-xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
      <h2 id="posts-to-review" className="flex items-center gap-2 text-lg font-semibold"><ListChecks className="h-5 w-5 text-primary" aria-hidden="true" />Choose what to save</h2>
      <ul className="mt-2 divide-y divide-white/10">
        {waiting.slice(0, 5).map(({ post, count }) => (
          <li key={post.id}>
            <Link to={`/post/${post.id}`} className="flex min-h-12 items-center gap-4 py-2 hover:text-primary">
              <span className="min-w-0 flex-1 truncate">{postHeading(post)}</span>
              <span className="shrink-0 text-sm text-white/60">{count} {count === 1 ? "title" : "titles"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
