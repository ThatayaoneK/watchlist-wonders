import { Link, useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { postHeading, postsNaming } from "@watchmarks/shared/posts";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { readPost } from "@/services/functions";
import type { Bookmark } from "@/types/database";
import { postSource } from "./names";
import { usePosts } from "./usePosts";

/** The posts that name an item, with their words. An older item can have its post read for more titles. */
export function SavedFromPosts({ bookmark }: { bookmark: Bookmark }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const posts = usePosts();
  const named = postsNaming(posts.data ?? [], bookmark.id);
  const look = useMutation({
    mutationFn: () => readPost({ bookmarkId: bookmark.id }),
    onSuccess: (result) => navigate(`/post/${result.postId}`),
    onError: (error) => toast({ title: "Couldn't read the post", description: getSafeErrorMessage(error, "Please try again."), variant: "destructive" }),
  });
  if (!posts.isSuccess) return null;
  if (!named.length) {
    if (!/^https?:/i.test(bookmark.source_url ?? "") || bookmark.metadata?.source_kind === "title_page") return null;
    return (
      <div>
        <h3 className="font-bold text-white">More in this post</h3>
        <button type="button" onClick={() => look.mutate()} disabled={look.isPending} className="mt-1 inline-flex min-h-9 items-center gap-2 text-sm text-primary hover:underline">
          {look.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}{look.isPending ? "Reading the post" : "Look for other titles"}
        </button>
      </div>
    );
  }
  return (
    <div>
      <h3 className="font-bold text-white">{named.length === 1 ? "From this post" : `From ${named.length} posts`}</h3>
      <ul className="mt-2 space-y-2">
        {named.map((post) => (
          <li key={post.id}>
            <Link to={`/post/${post.id}`} className="block rounded-md border border-white/10 p-3 text-sm hover:border-white/25">
              <span className="block text-xs text-white/50">{postSource(post)}</span>
              <span className="mt-1 line-clamp-2 break-words text-white/85">{postHeading(post)}</span>
              <span className="mt-1 block text-xs text-primary">Caption and other titles</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
