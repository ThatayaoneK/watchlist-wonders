import type { SourcePost } from "@watchmarks/shared/posts";

const PROVIDER_NAMES: Record<SourcePost["platform"], string> = {
  youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", x: "X", tiktok: "TikTok", reddit: "Reddit", letterboxd: "Letterboxd",
  rottentomatoes: "Rotten Tomatoes", netflix: "Netflix", imdb: "IMDb", generic: "Web",
};

/** Where a post is from. One without a link is text that was shared. */
export const postSource = (post: SourcePost): string => [post.url ? PROVIDER_NAMES[post.platform] : "Shared text", post.author].filter(Boolean).join(" · ");
