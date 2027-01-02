import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";
import { extractSharedUrl, type SourceKind } from "@watchmarks/shared";
import { UnsafeUrlError, validateExternalUrl } from "./enrichment/ssrfGuard";
import { extractContent, listedTitles, type Extraction, type ExtractionDeps, type ExtractionInput, type TitleCandidate } from "./extraction";
import { geminiClient, loadPicture } from "./extraction/recognise";
import { redactError, redactUrlForLog } from "./lib/logSafety";
import type { ConfidenceBand, ResolutionStatus } from "./resolution/scoring";
import { outcomeForScore } from "./resolution/scoreCandidates";

export const youtubeApiKey = defineSecret("YOUTUBE_API_KEY");
export const tmdbApiKey = defineSecret("TMDB_API_KEY");
export const geminiApiKey = defineSecret("GEMINI_API_KEY");
/** Everything runExtraction reads. */
export const extractionSecrets = [youtubeApiKey, tmdbApiKey, geminiApiKey];

export interface TmdbMatchCandidate {
  tmdbId: number;
  title: string;
  mediaType: "movie" | "tv";
  contentType?: "movie" | "series" | "episode";
  originalTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  imdbId?: string;
  releaseYear?: number;
  posterUrl?: string;
  backdropUrl?: string;
  description?: string;
  voteAverage?: number;
  runtimeMinutes?: number;
  genres?: string[];
  score?: number;
  scoreBreakdown?: Record<string, number>;
}

export interface EnrichResponse {
  title?: string;
  description?: string;
  posterUrl?: string;
  backdropUrl?: string;
  runtimeMinutes?: number;
  releaseYear?: number;
  contentType?: "movie" | "series" | "episode" | "video";
  mediaType?: "movie" | "tv" | "unknown";
  provider?: string;
  tmdbId?: number;
  canonicalUrl?: string;
  hashtags?: string[];
  genres?: string[];
  voteAverage?: number;
  matchConfidence?: ConfidenceBand;
  matchCandidates?: TmdbMatchCandidate[];
  resolutionStatus?: ResolutionStatus;
  confidenceScore?: number;
  confidenceBand?: ConfidenceBand;
  requiresUserSelection?: boolean;
  primaryCandidate?: TmdbMatchCandidate;
  alternatives?: TmdbMatchCandidate[];
  matchedBy?: "tmdb" | "metadata";
  sourceKind?: SourceKind;
  sourceTitle?: string;
  sourceAuthor?: string;
  /** Titles a list names. The person chooses from them after saving the post. */
  listedTitles?: string[];
  error?: { message: string };
}

const optional = <T>(value: T | null | undefined): T | undefined => value ?? undefined;

export function toMatchCandidate(candidate: TitleCandidate): TmdbMatchCandidate {
  const { episode, details } = candidate;
  const result: TmdbMatchCandidate = {
    tmdbId: candidate.tmdbId,
    title: candidate.title,
    mediaType: candidate.mediaType,
    contentType: episode ? "episode" : candidate.mediaType === "tv" ? "series" : "movie",
    originalTitle: candidate.originalTitle && candidate.originalTitle !== candidate.title ? candidate.originalTitle : undefined,
    seasonNumber: episode?.season,
    episodeNumber: episode?.episode,
    episodeTitle: optional(episode?.title)?.slice(0, 300),
    imdbId: optional(details?.imdbId),
    releaseYear: optional(candidate.year),
    posterUrl: optional(candidate.posterUrl),
    backdropUrl: optional(candidate.backdropUrl),
    description: optional(candidate.description)?.slice(0, 2000),
    voteAverage: optional(candidate.voteAverage),
    runtimeMinutes: optional(episode?.runtimeMinutes ?? details?.runtimeMinutes),
    genres: details?.genres.length ? details.genres : undefined,
    score: candidate.score,
    scoreBreakdown: candidate.breakdown,
  };
  // Firestore rejects undefined values, and candidates are stored as they are.
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)) as unknown as TmdbMatchCandidate;
}

/** Until a title is matched, the response describes the source itself and never a guess. */
export function toEnrichResponse(extraction: Extraction): EnrichResponse {
  const { source, status, confidence, web } = extraction;
  const candidates = extraction.candidates.map(toMatchCandidate);
  const match = status === "matched" ? candidates[0] : undefined;
  const outcome = outcomeForScore(confidence);
  const band: ConfidenceBand = outcome === "matched" ? "high" : outcome === "needs_selection" ? "medium" : "low";
  const isVideo = ["trailer", "review", "clip", "video"].includes(source.kind) && (source.platform === "youtube" || source.durationSeconds !== null)
    || source.platform === "tiktok";
  return {
    title: match?.title ?? web?.title ?? optional(source.title),
    description: match?.description ?? optional(web?.description) ?? optional(source.description),
    posterUrl: match?.posterUrl ?? optional(web?.posterUrl) ?? optional(source.thumbnailUrl),
    backdropUrl: match?.backdropUrl,
    runtimeMinutes: match?.runtimeMinutes ?? (!match && !web && source.durationSeconds ? Math.max(1, Math.round(source.durationSeconds / 60)) : undefined),
    releaseYear: match?.releaseYear ?? optional(web?.year),
    contentType: match?.contentType ?? (web ? (web.mediaType === "tv" ? "series" : "movie") : isVideo ? "video" : undefined),
    mediaType: match?.mediaType ?? web?.mediaType ?? "unknown",
    provider: source.platform,
    tmdbId: match?.tmdbId,
    canonicalUrl: match ? `https://www.themoviedb.org/${match.mediaType}/${match.tmdbId}` : web?.url ?? optional(source.canonicalUrl ?? (source.url || null)),
    genres: match?.genres,
    voteAverage: match?.voteAverage,
    matchConfidence: band,
    matchCandidates: candidates,
    resolutionStatus: status,
    confidenceScore: confidence,
    confidenceBand: band,
    requiresUserSelection: status !== "matched",
    primaryCandidate: candidates[0],
    alternatives: candidates.slice(1),
    matchedBy: match ? "tmdb" : "metadata",
    sourceKind: source.kind,
    sourceTitle: optional(source.title),
    sourceAuthor: optional(source.author),
    listedTitles: listedTitles(extraction).map((title) => title.candidates[0]?.title ?? title.title),
  };
}

const secret = (param: { value(): string }): string | null => {
  try { return param.value() || null; } catch { return null; }
};

/** The deployed provider keys. */
export function extractionDeps(): ExtractionDeps {
  const gemini = secret(geminiApiKey);
  return {
    tmdbApiKey: secret(tmdbApiKey), youtubeApiKey: secret(youtubeApiKey),
    recognise: gemini ? { ask: geminiClient(gemini), loadPicture } : null,
  };
}

/** Runs extraction with the deployed provider keys. */
export const runExtraction = (input: ExtractionInput): Promise<Extraction> => extractContent(input, extractionDeps());

export async function runEnrichmentRequest(data: { url?: unknown; title?: unknown }): Promise<EnrichResponse> {
  const typedTitle = typeof data.title === "string" ? data.title.trim().slice(0, 300) : "";
  if (!data.url && typedTitle) return toEnrichResponse(await runExtraction({ typedTitle }));
  if (typeof data.url !== "string" || data.url.length > 2048) throw new HttpsError("invalid-argument", "URL is required.");
  const url = extractSharedUrl(data.url);
  if (!url) throw new HttpsError("invalid-argument", "Only http:// and https:// URLs are supported.");
  try {
    await validateExternalUrl(url);
  } catch (error) {
    // An unknown host can still be saved; a private or malformed address can not.
    if (error instanceof UnsafeUrlError) throw new HttpsError("invalid-argument", error.message);
  }
  logger.info("Enriching URL:", redactUrlForLog(url));
  return toEnrichResponse(await runExtraction({ url }));
}

export const enrich = onCall(
  { memory: "256MiB", timeoutSeconds: 60, secrets: extractionSecrets },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    try {
      return await runEnrichmentRequest(request.data as { url?: unknown; title?: unknown });
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      logger.error("Enrichment error:", redactError(error));
      throw new HttpsError("internal", "Unable to enrich URL at this time.");
    }
  },
);
