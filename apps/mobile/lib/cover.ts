import type { Bookmark } from "@watchmarks/shared/database";

// Sites that ask people to sign in answer with their own logo instead of a picture of the post.
const SITE_LOGO = /^https?:\/\/static\.(cdninstagram|xx\.fbcdn)\.|\/rsrc\.php\/|\/favicon[^/]*\.(ico|png|svg)/i;

/** The picture of an item, or null when it has none of its own. */
export function coverUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) && !SITE_LOGO.test(url) ? url : null;
}

/** Leaves out "• Instagram reel" and the like, because the card already shows where an item is from. */
export function shortTitle(title: string): string {
  return title.replace(/\s*[•·|]\s*(Instagram|Facebook|TikTok|YouTube)( (reel|post|photo|video|short)s?)?\s*$/i, "").trim() || title;
}

/** The web app's "Watch this next": the first saved title by priority, then the newest. It needs a known title and a picture. */
export function watchNext(bookmarks: Bookmark[], isUnresolved: (bookmark: Bookmark) => boolean): Bookmark | null {
  return bookmarks
    .filter((item) => (item.status === "backlog" || item.queue_status === "up_next") && !isUnresolved(item) && (coverUrl(item.backdrop_url) || coverUrl(item.poster_url)))
    .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0) || (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0))[0] ?? null;
}
