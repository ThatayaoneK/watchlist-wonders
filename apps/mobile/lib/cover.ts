export { shortTitle } from "@watchmarks/shared/library";

// Sites that ask people to sign in answer with their own logo instead of a picture of the post.
const SITE_LOGO = /^https?:\/\/static\.(cdninstagram|xx\.fbcdn)\.|\/rsrc\.php\/|\/favicon[^/]*\.(ico|png|svg)/i;

/** The picture of an item, or null when it has none of its own. */
export function coverUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) && !SITE_LOGO.test(url) ? url : null;
}
