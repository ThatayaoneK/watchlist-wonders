import { ExternalLink } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CollectionPicker } from "@/features/library/components/CollectionPicker";
import { useToast } from "@/hooks/use-toast";
import { queryKeys } from "@/lib/queryKeys";
import { bookmarkService } from "@/services/bookmarks";
import { SavedFromPosts } from "@/features/posts/SavedFromPosts";
import type { Bookmark } from "@/types/database";

const KIND: Record<string, string> = {
  title_page: "Title page", trailer: "Trailer", review: "Review", clip: "Clip", video: "Video", social_post: "Post", article: "Article", website: "Website",
};

/** Where an item came from, what it was matched to, and which collections hold it. */
export function OrganizeCard({ bookmark, onFixMatch }: { bookmark: Bookmark; onFixMatch: () => void }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const { metadata } = bookmark;
  const collections = useMutation({
    mutationFn: (ids: string[]) => bookmarkService.updateBookmark(bookmark.id, { collection_ids: ids }),
    onSuccess: (updated) => {
      client.setQueryData(["bookmark", bookmark.id], updated);
      void client.invalidateQueries({ queryKey: queryKeys.bookmarks.all });
    },
    onError: () => toast({ title: "Couldn't update collections", description: "Please try again.", variant: "destructive" }),
  });
  const matched = metadata?.resolution_status === "matched";
  const status = matched
    ? metadata?.resolution_selected_by === "user" ? "You confirmed this title." : "Matched automatically."
    : metadata?.resolution_selected_by === "manual" ? "Kept as a link." : metadata?.resolution_status === "needs_selection" ? "Watchmarks found more than one possible title." : "No title found yet.";
  const isWeb = /^https?:\/\//i.test(bookmark.source_url ?? "");

  return (
    <section className="space-y-5 rounded-sm border border-white/[0.10] bg-[#141414] p-4 md:p-5" aria-label="Source, match and collections">
      {isWeb && (
        <div>
          <h3 className="font-bold text-white">Saved from</h3>
          {metadata?.source_title && <p className="mt-2 text-sm text-white/85">{metadata.source_title}</p>}
          <p className="mt-1 text-sm text-white/50">
            {[metadata?.source_kind && KIND[metadata.source_kind], metadata?.source_author && `by ${metadata.source_author}`].filter(Boolean).join(" ")}
          </p>
          <a href={bookmark.source_url!} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-9 items-center gap-1.5 text-sm text-primary hover:underline">
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />Open the original
          </a>
        </div>
      )}
      <SavedFromPosts bookmark={bookmark} />
      <div>
        <h3 className="font-bold text-white">Title match</h3>
        <p className="mt-1 text-sm text-white/60">{status}</p>
        <button type="button" onClick={onFixMatch} className="mt-2 min-h-9 text-sm text-primary hover:underline">
          {matched ? "Wrong title? Change it" : "Find the title"}
        </button>
      </div>
      <div>
        <h3 className="mb-3 font-bold text-white">Collections</h3>
        <CollectionPicker value={bookmark.collection_ids ?? []} onChange={(ids) => collections.mutate(ids)} disabled={collections.isPending} />
      </div>
    </section>
  );
}
