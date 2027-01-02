import { httpsCallable } from "firebase/functions";
import { fbFunctions } from "@/lib/firebase";
import { withoutUndefined } from "@watchmarks/shared/capture";
import type {
  CaptureImage, CaptureMatchCandidate, RetryExtractionResponse, SelectTitleResponse, SocialLinkCodeResponse, SocialPlatform,
  SocialStatusResponse, TitleSearchRequest, TitleSearchResponse,
} from "@watchmarks/shared/capture";
import type { ReadPostRequest, ReadPostResponse, ReviewPostRequest, ReviewPostResponse } from "@watchmarks/shared/posts";

export interface EnrichResponse {
  [key: string]: unknown;
}

export async function enrichUrl(url: string): Promise<EnrichResponse> {
  const enrichCallable = httpsCallable<{ url: string }, EnrichResponse>(fbFunctions, "enrich");
  const result = await enrichCallable({ url });
  return result.data as EnrichResponse;
}

async function call<Request extends object, Response>(name: string, data: Request): Promise<Response> {
  return (await httpsCallable<Request, Response>(fbFunctions, name)(withoutUndefined(data))).data;
}

export function selectResolutionCandidate(
  bookmarkId: string,
  action: "selected" | "skipped" | "manual",
  candidate?: unknown,
): Promise<SelectTitleResponse> {
  return call("selectResolutionCandidate", { bookmarkId, action, candidate });
}

export const skipResolutionSelection = async (bookmarkId: string): Promise<void> => {
  await selectResolutionCandidate(bookmarkId, "skipped");
};

/** Reads the saved link again, or looks for the title in a screenshot of it. */
export const retryExtraction = (bookmarkId: string, image?: CaptureImage): Promise<RetryExtractionResponse> => call("retryExtraction", { bookmarkId, image });

/** Reads a saved post again, or reads text that was pasted for it. */
export const readPost = (request: ReadPostRequest): Promise<ReadPostResponse> => call("readPost", request);
export const reviewPost = (request: ReviewPostRequest): Promise<ReviewPostResponse> => call("reviewPost", request);

export async function searchTitles(query: string): Promise<CaptureMatchCandidate[]> {
  const year = query.match(/\((\d{4})\)\s*$/)?.[1];
  const response = await call<TitleSearchRequest, TitleSearchResponse>("searchTitles", {
    query: year ? query.replace(/\(\d{4}\)\s*$/, "").trim() || query : query, ...(year ? { year: Number(year) } : {}),
  });
  return response.candidates;
}

export const getSocialStatus = (): Promise<SocialStatusResponse> => call("getSocialStatus", {});
export const createSocialLinkCode = (platform: SocialPlatform): Promise<SocialLinkCodeResponse> => call("createSocialLinkCode", { platform });
/** Admins only. Returns the Meta sign-in page for the Watchmarks account itself. */
export const startSocialConnection = (platform: SocialPlatform): Promise<{ url: string }> => call("startSocialConnection", { platform });
export const disconnectSocialAccount = (platform: SocialPlatform): Promise<{ ok: true }> => call("disconnectSocialAccount", { platform });

export interface SearchBookmarksResponse {
  results: Array<{
    id: string;
    title: string;
    poster_url: string | null;
    type: string;
    provider: string;
    tags: string[];
    auto_tags: string[];
    canonical_entity: unknown | null;
    cluster_id: string | null;
    score: number;
    breakdown: {
      semantic: number;
      recency: number;
      engagement: number;
      importance: number;
    };
    reason: string;
  }>;
}

export async function semanticSearchBookmarks(
  queryStr: string,
  options?: { topK?: number; mode?: string },
): Promise<SearchBookmarksResponse> {
  const callable = httpsCallable<
    { query: string; topK?: number; mode?: string },
    SearchBookmarksResponse
  >(fbFunctions, 'searchBookmarks');
  const result = await callable({
    query: queryStr,
    topK: options?.topK,
    mode: options?.mode,
  });
  return result.data;
}

export async function recordBookmarkView(bookmarkId: string): Promise<void> {
  const callable = httpsCallable<{ bookmarkId: string }, { ok: boolean }>(
    fbFunctions,
    'recordView',
  );
  await callable({ bookmarkId });
}

export async function setBookmarkSharing(
  bookmarkId: string,
  action: "publish" | "revoke",
): Promise<{ shareToken: string | null }> {
  const callable = httpsCallable<
    { bookmarkId: string; action: "publish" | "revoke" },
    { shareToken: string | null }
  >(fbFunctions, "setBookmarkSharing");
  return (await callable({ bookmarkId, action })).data;
}

export interface PublicBookmarkResult {
  shareToken: string;
  schemaVersion: 1;
  ownerDisplayName: string | null;
  title: string;
  mediaType: "movie" | "series" | "video" | "other";
  posterUrl: string | null;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  canonicalUrl: string | null;
  createdAt: unknown;
}

export async function listPublicBookmarks(uid: string, limit = 50): Promise<PublicBookmarkResult[]> {
  const callable = httpsCallable<
    { uid: string; limit: number },
    { bookmarks: PublicBookmarkResult[] }
  >(fbFunctions, "listPublicBookmarks");
  return (await callable({ uid, limit })).data.bookmarks;
}

export async function reportClientError(payload: {
  fingerprint: string;
  url: string | null;
  error: unknown;
  context: Record<string, unknown>;
}): Promise<void> {
  const callable = httpsCallable<typeof payload, { accepted: true }>(fbFunctions, "reportClientError");
  await callable(payload);
}

/** Deletes the library, the files and the sign-in. It cannot be undone. */
export const deleteAccount = (): Promise<{ ok: true }> => call("deleteAccount", { confirm: "DELETE" });

export const getProfilePicture = async (): Promise<string | null> => (await call<object, { image: string | null }>("profilePicture", {})).image;
/** Null removes it. */
export const setProfilePicture = async (image: string | null): Promise<string | null> => (await call<object, { image: string | null }>("profilePicture", { image })).image;
