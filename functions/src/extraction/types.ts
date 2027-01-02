import type { SourceKind, SourcePlatform } from "@watchmarks/shared";

export type MediaKind = "movie" | "tv";

export interface FetchedDocument {
  /** Final URL after validated redirects. */
  url: string;
  status: number;
  text(): string;
}
export type Fetcher = (url: string, options?: { timeoutMs?: number }) => Promise<FetchedDocument>;

/** What the shared post, video or page itself is. Never holds guessed movie data. */
export interface SourceDetails {
  platform: SourcePlatform;
  kind: SourceKind;
  url: string;
  canonicalUrl: string | null;
  externalId: string | null;
  title: string | null;
  author: string | null;
  description: string | null;
  /** The words of the post exactly as it has them, line breaks included. */
  caption?: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  publishedAt: string | null;
}

/**
 * A title the source might be about.
 * - `structured`: the page is the title's own page, or the share text names it.
 * - `pattern`: a conventional phrase such as "X | Official Trailer" or "X (2023)".
 * - `mention`: a quoted phrase, hashtag or loose caption. Never saved without asking.
 */
export interface TitleSignal {
  title: string;
  year: number | null;
  mediaType: MediaKind | null;
  strength: "structured" | "pattern" | "mention";
  season: number | null;
  episode: number | null;
}

export interface KnownIds {
  imdbId?: string;
  tmdb?: { id: number; mediaType: MediaKind };
}

export interface ProviderResult {
  source: SourceDetails;
  signals: TitleSignal[];
  ids: KnownIds;
}
