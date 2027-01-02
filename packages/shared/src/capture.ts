import { z } from "zod";
import { identifySource } from "./urls";

export const CaptureBookmarkSurfaceSchema = z.enum([
  "web_paste",
  "pwa_share",
  "flutter_share",
  "android_share",
  "ios_share",
  "import",
  "manual",
]);

/** Set only by a verified webhook, never accepted from a client. */
export const SocialCaptureSurfaceSchema = z.enum([
  "instagram_dm",
  "instagram_comment",
  "instagram_mention",
  "facebook_dm",
  "facebook_comment",
  "facebook_mention",
  "tiktok_dm",
]);

export const SocialPlatformSchema = z.enum(["instagram", "facebook", "tiktok"]);
export type SocialPlatform = z.infer<typeof SocialPlatformSchema>;

/** What the app may know about the optional Watchmarks social accounts. Never holds a token. */
export interface SocialConnectionStatus {
  platform: SocialPlatform;
  /** False until the operator has connected the Watchmarks account on that platform. */
  available: boolean;
  accountUsername: string | null;
  linked: boolean;
  linkedUsername: string | null;
}
export interface SocialStatusResponse { connections: SocialConnectionStatus[]; commands: string[] }
export interface SocialLinkCodeResponse { code: string; message: string; chatUrl: string | null; expiresAt: string }

export const CaptureRequestIdSchema = z.string().uuid();
const CaptureHttpUrlSchema = z.string().url().max(2048).refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === "http:" || protocol === "https:";
}, "Only HTTP and HTTPS URLs are supported.");

const trackingParamNames = new Set([
  "fbclid",
  "gclid",
  "igsh",
  "igshid",
  "si",
  "feature",
  "ref_src",
  "mc_cid",
  "mc_eid",
]);

export function extractSharedUrl(urlValue?: string | null, textValue?: string | null): string | null {
  const urlPattern = /https?:\/\/[^\s<>"']+/i;
  const candidates = [urlValue?.trim(), urlValue?.match(urlPattern)?.[0], textValue?.match(urlPattern)?.[0]];

  for (const rawCandidate of candidates) {
    const candidate = rawCandidate?.replace(/[),.;!?]+$/, "");
    if (!candidate) continue;

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
    } catch {
      continue;
    }
  }

  return null;
}

/** The link in what a person typed or pasted, also without its https://. Null means that it is a title. */
export function typedLink(text: string): string | null {
  const value = text.trim();
  return extractSharedUrl(null, value)
    ?? (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*$/i.test(value) || /^www\.[a-z0-9-]+\.[a-z.]{2,}$/i.test(value) ? extractSharedUrl(`https://${value}`) : null);
}

/** The page that names exactly one title, so that saving it can't end in another one with the same name. */
export const titlePage = (title: { mediaType: "movie" | "tv"; tmdbId: number }): string => `https://www.themoviedb.org/${title.mediaType}/${title.tmdbId}`;

export function normalizeSharedUrl(value: string): string {
  const parsed = new URL(value.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS links can be saved.");
  }

  parsed.hostname = parsed.hostname.toLowerCase().replace(/^(?:(?:www|m)\.)+/, "");
  parsed.hash = "";

  for (const key of [...parsed.searchParams.keys()]) {
    const normalizedKey = key.toLowerCase();
    if (normalizedKey.startsWith("utm_") || trackingParamNames.has(normalizedKey)) {
      parsed.searchParams.delete(key);
    }
  }

  if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.searchParams.sort();
  return parsed.toString();
}

/** The key two captures share when they point at the same post, video or page. */
export function sourceKeyForUrl(value: string): string {
  return identifySource(normalizeSharedUrl(value)).canonicalUrl;
}

/** A shared picture in base64. Phones make it smaller first, and it must fit in one database document. */
export const MAX_CAPTURE_IMAGE_LENGTH = 700_000;
export const CaptureImageSchema = z.object({
  mimeType: z.literal("image/jpeg"),
  // A JPEG always starts with these bytes.
  data: z.string().max(MAX_CAPTURE_IMAGE_LENGTH).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/),
}).strict();
export type CaptureImage = z.infer<typeof CaptureImageSchema>;

export const CollectionIdSchema = z.string().min(1).max(128).regex(/^[^/]+$/);
export const MAX_BOOKMARK_COLLECTIONS = 20;

export const CaptureBookmarkRequestSchema = z.object({
  requestId: CaptureRequestIdSchema,
  expectedOwnerId: z.string().min(1).max(128).optional(),
  url: CaptureHttpUrlSchema.optional(),
  sharedText: z.string().max(10000).optional(),
  sharedTitle: z.string().max(500).optional(),
  /** A title the person typed. It always wins over extracted titles. */
  titleOverride: z.string().trim().min(1).max(300).optional(),
  /** The person saw the possible titles and none was right, so what they typed is kept and not looked up. */
  asTyped: z.literal(true).optional(),
  collectionIds: z.array(CollectionIdSchema).max(MAX_BOOKMARK_COLLECTIONS).optional(),
  /** A screenshot to recognise. It is deleted once it has been looked at. */
  image: CaptureImageSchema.optional(),
  surface: CaptureBookmarkSurfaceSchema,
  clientCapturedAt: z.string().datetime(),
}).strict().refine(
  (value) => Boolean(value.url || value.sharedText?.trim() || value.sharedTitle?.trim() || value.titleOverride || value.image),
  { message: "A URL, shared text, shared title, or picture is required." },
);

/** Firebase callables turn undefined into null, which optional fields reject. Every client sends through this. */
export function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

export type SharePayloadResult =
  | { ok: true; request: CaptureBookmarkRequest }
  | { ok: false; reason: "empty" | "unsupported" };

/** Turns whatever an app put on the share sheet into a valid capture request. */
export function buildShareRequest(input: {
  requestId: string;
  url?: string | null;
  text?: string | null;
  title?: string | null;
  surface: CaptureBookmarkSurface;
  capturedAt: string;
}): SharePayloadResult {
  const text = input.text?.trim().slice(0, 10000) || undefined;
  const title = input.title?.trim().slice(0, 500) || undefined;
  if (!text && !title && !input.url?.trim()) return { ok: false, reason: "empty" };
  const url = extractSharedUrl(input.url, text) ?? extractSharedUrl(null, title) ?? undefined;
  const parsed = CaptureBookmarkRequestSchema.safeParse({
    requestId: input.requestId, url, sharedText: text, sharedTitle: title,
    surface: input.surface, clientCapturedAt: input.capturedAt,
  });
  return parsed.success ? { ok: true, request: parsed.data } : { ok: false, reason: "unsupported" };
}

export const CaptureSurfaceSchema = z.enum([
  "web_quick_add",
  "pwa_share_target",
  "ios_share_extension",
  "android_share_intent",
]);
export const CaptureStatusSchema = z.enum([
  "auto_saved",
  "needs_selection",
  "unresolved",
  "duplicate",
]);

export const CAPTURE_SURFACES = CaptureSurfaceSchema.options;
export const CAPTURE_STATUSES = CaptureStatusSchema.options;
export type CaptureSurface = z.infer<typeof CaptureSurfaceSchema>;
export type CaptureStatus = z.infer<typeof CaptureStatusSchema>;

export const CaptureMatchCandidateSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string().min(1).max(300),
  mediaType: z.enum(["movie", "tv"]),
  contentType: z.enum(["movie", "series", "episode"]).optional(),
  originalTitle: z.string().max(300).optional(),
  seasonNumber: z.number().int().nonnegative().optional(),
  episodeNumber: z.number().int().nonnegative().optional(),
  episodeTitle: z.string().max(300).optional(),
  imdbId: z.string().max(20).optional(),
  releaseYear: z.number().int().optional(),
  posterUrl: z.string().url().optional(),
  backdropUrl: z.string().url().optional(),
  description: z.string().optional(),
  voteAverage: z.number().optional(),
  runtimeMinutes: z.number().positive().optional(),
  genres: z.array(z.string()).optional(),
  score: z.number().optional(),
  scoreBreakdown: z.record(z.number()).optional(),
});

export const CaptureDraftSchema = z.object({
  url: CaptureHttpUrlSchema.nullable(),
  title: z.string().max(500).nullable(),
  text: z.string().max(10000).nullable(),
}).strict();

const CaptureResponseBaseSchema = z.object({
  captureId: z.string().min(1).max(128),
}).strict();

export const CaptureBookmarkResponseSchema = z.discriminatedUnion("status", [
  CaptureResponseBaseSchema.extend({ status: z.literal("processing") }).strict(),
  CaptureResponseBaseSchema.extend({
    status: z.literal("saved"),
    bookmarkId: z.string().min(1).max(128),
  }).strict(),
  CaptureResponseBaseSchema.extend({
    status: z.literal("needs_selection"),
    bookmarkId: z.string().min(1).max(128),
    candidates: z.array(CaptureMatchCandidateSchema).max(20),
  }).strict(),
  CaptureResponseBaseSchema.extend({
    status: z.literal("unresolved"),
    bookmarkId: z.string().min(1).max(128),
    draft: CaptureDraftSchema,
  }).strict(),
  CaptureResponseBaseSchema.extend({
    status: z.literal("duplicate"),
    bookmarkId: z.string().min(1).max(128),
  }).strict(),
]);

export type SocialCaptureSurface = z.infer<typeof SocialCaptureSurfaceSchema>;
export type CaptureBookmarkSurface = z.infer<typeof CaptureBookmarkSurfaceSchema>;
export type CaptureBookmarkRequest = z.infer<typeof CaptureBookmarkRequestSchema>;
export type CaptureBookmarkResponse = z.infer<typeof CaptureBookmarkResponseSchema>;

/**
 * A post that names several titles: the person chooses which to save. It is kept in the capture record and not in
 * the response of `captureBookmark`, which stays as it is for app versions that are already installed.
 */
export interface PostReviewOutcome { status: "needs_review"; captureId: string; postId: string; titleCount: number }
export type CaptureOutcome = CaptureBookmarkResponse | PostReviewOutcome;

/** What became of a capture, from its record in the database. Null while that is not known. */
export function readCaptureOutcome(captureId: string, data: Record<string, unknown> | undefined): Exclude<CaptureOutcome, { status: "processing" }> | { status: "failed" } | null {
  if (data?.status === "failed") return { status: "failed" };
  if (data?.status === "needs_review" && typeof data.postId === "string") return { status: "needs_review", captureId, postId: data.postId, titleCount: Number(data.titleCount) || 0 };
  const parsed = CaptureBookmarkResponseSchema.safeParse(data?.response);
  return parsed.success && parsed.data.status !== "processing" ? parsed.data : null;
}

export type CaptureRecordStatus = CaptureOutcome["status"] | "failed";
export interface CaptureRecord {
  id: string;
  status: CaptureRecordStatus;
  surface: string;
  bookmarkId: string | null;
  /** The shared post, when it was kept. */
  postId: string | null;
  title: string | null;
  url: string | null;
  createdAt: Date | null;
  /** The original request, so a failed capture can be sent again under the same id. */
  request: CaptureBookmarkRequest | null;
}

export const CAPTURE_SURFACE_LABELS: Record<string, string> = {
  web_paste: "Pasted on the web", pwa_share: "Shared to the web app", flutter_share: "Shared from the app",
  android_share: "Shared from Android", ios_share: "Shared from iPhone", import: "Imported from a file", manual: "Added by hand",
  instagram_dm: "Instagram message", instagram_comment: "Instagram comment", instagram_mention: "Instagram mention",
  facebook_dm: "Messenger", facebook_comment: "Facebook comment", facebook_mention: "Facebook mention",
};
export const CAPTURE_STATUS_LABELS: Record<CaptureRecordStatus, string> = {
  processing: "Processing", saved: "Saved", needs_selection: "Choose a title", unresolved: "Saved as a link",
  duplicate: "Already saved", needs_review: "Choose what to save", failed: "Failed",
};

export function parseCaptureRecord(id: string, data: Record<string, unknown>): CaptureRecord | null {
  const status = String(data.status) as CaptureRecordStatus;
  if (!(status in CAPTURE_STATUS_LABELS)) return null;
  const raw = (data.raw ?? {}) as Record<string, unknown>;
  const response = (data.response ?? {}) as Record<string, unknown>;
  const string = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const created = data.createdAt as { toDate?: () => Date } | undefined;
  const request = CaptureBookmarkRequestSchema.safeParse(raw);
  const text = string(raw.sharedText);
  return {
    id, status, surface: String(data.surface ?? ""),
    bookmarkId: string(response.bookmarkId),
    postId: string(data.postId),
    title: string(raw.titleOverride) ?? string(raw.sharedTitle) ?? (text && text.replace(/https?:\/\/\S+/g, "").trim().slice(0, 140) || null),
    url: string(raw.url) ?? extractSharedUrl(null, text),
    createdAt: created?.toDate?.() ?? null,
    request: request.success ? request.data : null,
  };
}

export const ConfirmCaptureCandidateRequestSchema = z.object({
  captureId: z.string().min(1).max(128),
  candidate: CaptureMatchCandidateSchema,
}).strict();

export const TitleSearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(200),
  year: z.number().int().min(1880).max(2200).optional(),
}).strict();
export type TitleSearchRequest = z.infer<typeof TitleSearchRequestSchema>;
export interface TitleSearchResponse { candidates: CaptureMatchCandidate[] }

export const SelectTitleRequestSchema = z.object({
  bookmarkId: z.string().min(1).max(128),
  action: z.enum(["selected", "skipped", "manual"]).default("selected"),
  candidate: z.object({
    tmdbId: z.number().int().positive(),
    mediaType: z.enum(["movie", "tv"]),
    seasonNumber: z.number().int().nonnegative().optional(),
    episodeNumber: z.number().int().nonnegative().optional(),
  }).optional(),
});
export interface SelectTitleResponse { ok: true; status: "saved" | "duplicate" | "unresolved" | "needs_selection"; bookmarkId: string }

export const RetryExtractionRequestSchema = z.object({
  bookmarkId: z.string().min(1).max(128),
  /** A screenshot of the post. It is looked at instead of the link, and not kept. */
  image: CaptureImageSchema.optional(),
}).strict();
export const RetryExtractionResponseSchema = z.object({
  status: z.enum(["matched", "needs_selection", "unresolved", "confirmed"]),
  candidates: z.array(CaptureMatchCandidateSchema).max(20),
}).strict();
export type RetryExtractionResponse = z.infer<typeof RetryExtractionResponseSchema>;
export type ConfirmCaptureCandidateRequest = z.infer<typeof ConfirmCaptureCandidateRequestSchema>;

export const CaptureShareRequestSchema = z.object({
  url: z.string().url().max(2048).optional(),
  text: z.string().max(10000).optional(),
  title: z.string().max(500).optional(),
  surface: CaptureSurfaceSchema,
  clientTimestamp: z.string().datetime(),
  deviceId: z.string().max(200).optional(),
});

export type CaptureMatchCandidate = z.infer<typeof CaptureMatchCandidateSchema>;
export type CaptureShareRequest = z.infer<typeof CaptureShareRequestSchema>;
export interface BookmarkOpenTarget { route: "bookmark"; bookmarkId: string }
export interface PostCaptureOpenTarget { route: "post_capture"; bookmarkId: string; status: CaptureStatus }
export type AppOpenTarget = BookmarkOpenTarget | PostCaptureOpenTarget;

export interface CaptureShareResult {
  status: CaptureStatus;
  bookmarkId?: string;
  duplicateOf?: string;
  resolvedTitle?: string;
  extractedTitle?: string;
  provider?: string;
  posterUrl?: string | null;
  candidateCount?: number;
  candidates?: CaptureMatchCandidate[];
  message?: string;
  openTarget?: AppOpenTarget;
}

export function isCaptureSurface(value: unknown): value is CaptureSurface {
  return CaptureSurfaceSchema.safeParse(value).success;
}

export function isCaptureStatus(value: unknown): value is CaptureStatus {
  return CaptureStatusSchema.safeParse(value).success;
}
