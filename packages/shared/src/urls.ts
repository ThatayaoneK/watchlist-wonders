import type { SourcePlatform } from "./media";

const PLATFORM_HOSTS: ReadonlyArray<readonly [SourcePlatform, readonly string[]]> = [
  ["youtube", ["youtube.com", "youtu.be", "youtube-nocookie.com"]],
  ["netflix", ["netflix.com"]],
  ["imdb", ["imdb.com"]],
  ["letterboxd", ["letterboxd.com", "boxd.it"]],
  ["instagram", ["instagram.com", "instagr.am"]],
  ["facebook", ["facebook.com", "fb.watch", "fb.com"]],
  ["x", ["x.com", "twitter.com", "t.co"]],
  ["tiktok", ["tiktok.com"]],
  ["reddit", ["reddit.com", "redd.it"]],
  ["rottentomatoes", ["rottentomatoes.com"]],
];

export function hostMatches(hostname: string, host: string): boolean {
  const value = hostname.toLowerCase();
  return value === host || value.endsWith(`.${host}`);
}

/** Exact-domain detection: "netflix.com.example.org" is not Netflix. */
export function detectSourcePlatform(value: string): SourcePlatform {
  try {
    const { hostname } = new URL(value);
    return PLATFORM_HOSTS.find(([, hosts]) => hosts.some((host) => hostMatches(hostname, host)))?.[0] ?? "generic";
  } catch {
    return "generic";
  }
}

/** Links whose destination is only known after following a redirect. */
export function isShortLink(value: string): boolean {
  try {
    const { hostname, pathname } = new URL(value);
    if (["fb.watch", "t.co", "boxd.it", "bit.ly", "tinyurl.com", "vm.tiktok.com", "vt.tiktok.com", "redd.it"].some((host) => hostMatches(hostname, host))) return true;
    if (hostMatches(hostname, "tiktok.com")) return /^\/t\//.test(pathname);
    if (hostMatches(hostname, "reddit.com")) return /\/s\/[^/]+/.test(pathname);
    if (hostMatches(hostname, "facebook.com")) return /^\/share\//.test(pathname);
    return false;
  } catch {
    return false;
  }
}

export function youtubeVideoId(value: string): string | null {
  try {
    const url = new URL(value);
    let id: string | null | undefined;
    if (hostMatches(url.hostname, "youtu.be")) id = url.pathname.split("/")[1];
    else if (hostMatches(url.hostname, "youtube.com") || hostMatches(url.hostname, "youtube-nocookie.com")) {
      id = url.pathname === "/watch"
        ? url.searchParams.get("v")
        : url.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/]+)/)?.[1];
    }
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function imdbTitleId(value: string): string | null {
  return value.match(/imdb\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(tt\d{5,12})/i)?.[1].toLowerCase() ?? null;
}

export interface SourceIdentity {
  platform: SourcePlatform;
  /** The provider's own id for the post, video or title, when the URL holds one. */
  externalId: string | null;
  /** One URL for every equivalent link to the same source. */
  canonicalUrl: string;
}

/**
 * Collapses equivalent links (youtu.be, /shorts, /reel, localized paths) to one
 * identity. Expects a URL that already passed normalizeSharedUrl.
 */
export function identifySource(normalizedUrl: string): SourceIdentity {
  const platform = detectSourcePlatform(normalizedUrl);
  const url = new URL(normalizedUrl);
  const path = url.pathname;
  const identity = (externalId: string, canonicalUrl: string): SourceIdentity => ({ platform, externalId, canonicalUrl });

  switch (platform) {
    case "youtube": {
      const id = youtubeVideoId(normalizedUrl);
      if (id) return identity(id, `https://youtube.com/watch?v=${id}`);
      break;
    }
    case "instagram": {
      const id = path.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/)?.[1];
      if (id && id !== "audio") return identity(id, `https://instagram.com/p/${id}`);
      break;
    }
    case "tiktok": {
      const id = path.match(/\/(?:video|photo)\/(\d+)/)?.[1];
      if (id) return identity(id, `https://tiktok.com/video/${id}`);
      break;
    }
    case "x": {
      const id = path.match(/\/status(?:es)?\/(\d+)/)?.[1];
      if (id) return identity(id, `https://x.com/i/status/${id}`);
      break;
    }
    case "reddit": {
      const id = path.match(/\/comments\/([a-z0-9]+)/i)?.[1]?.toLowerCase();
      if (id) return identity(id, `https://reddit.com/comments/${id}`);
      break;
    }
    case "imdb": {
      const id = imdbTitleId(normalizedUrl);
      if (id) return identity(id, `https://imdb.com/title/${id}`);
      break;
    }
    case "netflix": {
      const watch = path.match(/\/watch\/(\d+)/)?.[1];
      if (watch) return identity(watch, `https://netflix.com/watch/${watch}`);
      const id = path.match(/\/title\/(\d+)/)?.[1] ?? url.searchParams.get("jbv")?.match(/^\d+$/)?.[0];
      if (id) return identity(id, `https://netflix.com/title/${id}`);
      break;
    }
    case "letterboxd": {
      const slug = path.match(/\/film\/([^/]+)/)?.[1]?.toLowerCase();
      if (slug) return identity(slug, `https://letterboxd.com/film/${slug}`);
      break;
    }
    case "facebook": {
      const id = path.match(/\/(?:reel|videos)\/(?:[^/]+\/)?(\d+)/)?.[1] ?? (path.startsWith("/watch") ? url.searchParams.get("v") : null);
      if (id) return identity(id, `https://facebook.com/watch?v=${id}`);
      break;
    }
  }
  return { platform, externalId: null, canonicalUrl: normalizedUrl };
}
