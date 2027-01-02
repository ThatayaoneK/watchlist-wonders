import { BookmarkV2Schema, CaptureMatchCandidateSchema, MAX_BOOKMARK_COLLECTIONS, type BookmarkV2, type CaptureMatchCandidate } from "@watchmarks/shared";
import type { DocumentData, Timestamp } from "firebase-admin/firestore";
import { toMatchCandidate, type TmdbMatchCandidate } from "../enrich";
import type { Extraction } from "../extraction";
import type { WebTitle } from "../extraction/recognise";
import type { SourceDetails } from "../extraction/types";
import type { NormalizedCapture } from "./normalizeCapture";

/** `resolution.version` of an item whose link was read by the capture engine. Older items have a lower one. */
export const LOOKUP_VERSION = 2;

const PLATFORM_NAMES: Record<string, string> = {
  youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", x: "X", tiktok: "TikTok", reddit: "Reddit",
  letterboxd: "Letterboxd", rottentomatoes: "Rotten Tomatoes", netflix: "Netflix", imdb: "IMDb",
};

function httpUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 2048) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** A plain description of an unreadable link. It never pretends to know the content. */
export function fallbackTitle(source: Pick<SourceDetails, "platform" | "kind">, url: string | null): string {
  const name = PLATFORM_NAMES[source.platform];
  if (name) return `${name} ${source.kind === "title_page" ? "title" : source.platform === "youtube" || source.platform === "tiktok" ? "video" : "post"}`;
  try { return url ? new URL(url).hostname.replace(/^www\./, "") : "Saved item"; } catch { return "Saved item"; }
}

const SITE_WORDS = "instagram|facebook|youtube|tiktok|twitter|x|reddit|netflix|imdb|letterboxd|rotten tomatoes";
const PLACEHOLDER = new RegExp(`^(untitled|(saved|shared) (link|item)|website|(log ?in\\W+(to )?)?(${SITE_WORDS})( (post|video|reel|title|link))?|https?://\\S+|[\\w-]+(\\.[\\w-]+)+)$`, "i");

/** True for a title that only says where a link came from, such as "instagram.com". */
export const isPlaceholderTitle = (title: unknown): boolean => typeof title !== "string" || !title.trim() || PLACEHOLDER.test(title.trim());

export function sourceTitle(source: Pick<SourceDetails, "platform" | "kind" | "title">, url: string | null): string {
  return (source.title?.trim() || fallbackTitle(source, url)).slice(0, 300);
}

export function sourceMedia(source: SourceDetails, url: string | null): BookmarkV2["media"] {
  const video = source.platform === "youtube" || source.platform === "tiktok" || source.durationSeconds !== null;
  return {
    type: video ? "video" : "other",
    title: sourceTitle(source, url),
    posterUrl: httpUrl(source.thumbnailUrl),
    backdropUrl: null,
    releaseYear: null,
    runtimeMinutes: source.durationSeconds ? Math.min(10000, Math.max(1, Math.round(source.durationSeconds / 60))) : null,
  };
}

/** A title that only Wikipedia knows. It has no genres or runtime there, so those stay empty. */
export function webMedia(title: WebTitle): BookmarkV2["media"] {
  return {
    type: title.mediaType === "tv" ? "series" : "movie", title: title.title.slice(0, 300), posterUrl: httpUrl(title.posterUrl), backdropUrl: null,
    releaseYear: title.year, runtimeMinutes: null, description: title.description,
  };
}

export function candidateMedia(candidate: TmdbMatchCandidate): BookmarkV2["media"] {
  const isDocumentary = candidate.mediaType === "movie" && candidate.genres?.some((genre) => genre.toLowerCase() === "documentary");
  const episode = candidate.contentType === "episode" && candidate.seasonNumber !== undefined && candidate.episodeNumber !== undefined;
  const year = candidate.releaseYear;
  return {
    type: episode ? "episode" : candidate.mediaType === "tv" ? "series" : isDocumentary ? "documentary" : "movie",
    title: candidate.title.slice(0, 300),
    posterUrl: httpUrl(candidate.posterUrl),
    backdropUrl: httpUrl(candidate.backdropUrl),
    releaseYear: year && year >= 1880 && year <= 2200 ? year : null,
    runtimeMinutes: candidate.runtimeMinutes ? Math.min(10000, Math.max(1, Math.trunc(candidate.runtimeMinutes))) : null,
    originalTitle: candidate.originalTitle ?? null,
    description: candidate.description ?? null,
    genres: (candidate.genres ?? []).map((genre) => genre.slice(0, 60)).slice(0, 20),
    imdbId: candidate.imdbId ?? null,
    ...(episode ? { seasonNumber: candidate.seasonNumber, episodeNumber: candidate.episodeNumber, episodeTitle: candidate.episodeTitle ?? null } : {}),
  };
}

export const candidateCanonicalUrl = (candidate: TmdbMatchCandidate): string =>
  `https://www.themoviedb.org/${candidate.mediaType}/${candidate.tmdbId}`;

/** What makes two saves the same title. Episodes of one series stay separate. */
export function candidateKey(candidate: Pick<TmdbMatchCandidate, "tmdbId" | "mediaType" | "contentType" | "seasonNumber" | "episodeNumber">): string {
  const base = `tmdb:${candidate.mediaType}:${candidate.tmdbId}`;
  return candidate.contentType === "episode" && candidate.seasonNumber !== undefined && candidate.episodeNumber !== undefined
    ? `${base}:s${candidate.seasonNumber}e${candidate.episodeNumber}` : base;
}

/** The key of the title a bookmark is matched to now, if any. */
export function matchedKey(value: DocumentData): string | null {
  const { resolution, media } = value;
  if (resolution?.provider !== "tmdb" || !resolution.externalId || resolution.status !== "matched") return null;
  const tv = media?.type === "series" || media?.type === "episode";
  return candidateKey({
    tmdbId: Number(resolution.externalId), mediaType: tv ? "tv" : "movie",
    contentType: media?.type === "episode" ? "episode" : undefined,
    seasonNumber: media?.seasonNumber ?? undefined, episodeNumber: media?.episodeNumber ?? undefined,
  });
}

export function parseCandidates(value: unknown): CaptureMatchCandidate[] {
  return (Array.isArray(value) ? value : []).flatMap((candidate) => {
    const parsed = CaptureMatchCandidateSchema.safeParse(candidate);
    return parsed.success ? [parsed.data] : [];
  }).slice(0, 20);
}

export function unionCollections(current: unknown, added: string[] | undefined): string[] {
  const existing = Array.isArray(current) ? current.filter((id): id is string => typeof id === "string") : [];
  return [...new Set([...existing, ...(added ?? [])])].slice(0, MAX_BOOKMARK_COLLECTIONS);
}

export function sourceFields(source: SourceDetails) {
  return {
    kind: source.kind,
    externalId: source.externalId?.slice(0, 200) ?? null,
    title: source.title?.slice(0, 500) ?? null,
    author: source.author?.slice(0, 200) ?? null,
    description: source.description?.slice(0, 5000) ?? null,
    thumbnailUrl: httpUrl(source.thumbnailUrl),
    durationSeconds: source.durationSeconds,
    publishedAt: source.publishedAt?.slice(0, 40) ?? null,
  };
}

export function resolutionFields(extraction: Extraction): BookmarkV2["resolution"] {
  const candidates = extraction.candidates.map(toMatchCandidate);
  const match = extraction.status === "matched" ? candidates[0] : undefined;
  return {
    status: extraction.status,
    provider: match ? "tmdb" : null,
    externalId: match ? String(match.tmdbId) : null,
    confidence: extraction.confidence,
    version: LOOKUP_VERSION,
    candidates: candidates as unknown as Record<string, unknown>[],
    selectedBy: extraction.status === "matched" ? "auto" : null,
  };
}

/** True for a title that is saved as the person typed it, because none that was found is right. */
export const isTypedOnly = (capture: Pick<NormalizedCapture, "asTyped" | "titleOverride" | "url">): boolean =>
  Boolean(capture.asTyped && capture.titleOverride && !capture.url);

export function buildBookmark(input: {
  uid: string;
  captureId: string;
  surface: string;
  capture: NormalizedCapture;
  extraction: Extraction;
  now: Timestamp;
}): BookmarkV2 {
  const { uid, captureId, capture, extraction, now } = input;
  const candidates = extraction.candidates.map(toMatchCandidate);
  const match = extraction.status === "matched" ? candidates[0] : undefined;
  const media = match ? candidateMedia(match) : extraction.web ? webMedia(extraction.web) : sourceMedia(extraction.source, capture.url);
  // "Dune (2021)" is how a person asks for Dune. The year is already a field of its own.
  const typed = capture.titleOverride;
  const asksForMatch = match && typed?.replace(/\s*\(\d{4}\)\s*$/, "").trim().toLowerCase() === media.title.toLowerCase();
  // A shared caption is kept as the source description. Notes stay for the person's own words.
  return BookmarkV2Schema.parse({
    schemaVersion: 2,
    ownerId: uid,
    source: {
      originalUrl: capture.url,
      canonicalUrl: match ? candidateCanonicalUrl(match) : httpUrl(extraction.web?.url) ?? httpUrl(extraction.source.canonicalUrl) ?? capture.url,
      platform: extraction.source.platform,
      rawTitle: (capture.sharedTitle ?? extraction.source.title)?.slice(0, 500) ?? null,
      capturedAt: now,
      captureId,
      surface: input.surface,
      ...sourceFields(extraction.source),
    },
    media: { ...media, title: asksForMatch ? media.title : typed ?? media.title },
    // The person already said that no title fits, so this does not ask for one again.
    resolution: { ...resolutionFields(extraction), ...(isTypedOnly(capture) ? { selectedBy: "manual" as const } : {}) },
    library: {
      state: "saved", scheduledAt: null, progressPercent: 0, priority: 100, queueState: "queued",
      tags: [], moodTags: [], notes: null, rating: null, review: null, watchedAt: null, lastShownAt: null, shownCount: 0,
      collectionIds: capture.collectionIds ?? [],
    },
    visibility: { isPublic: false, isVaulted: false, shareToken: null },
    availability: null,
    intelligence: {
      autoTags: [], embeddingRef: null, fingerprint: { source: capture.fingerprint }, clusterId: null,
      importanceScore: null, pendingClusterAssignment: true, pipelineVersion: 0, lastViewedAt: null, viewCount: 0,
    },
    createdAt: now,
    updatedAt: now,
  });
}
