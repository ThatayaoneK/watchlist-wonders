import { httpsCallable } from "firebase/functions";
import {
  CaptureBookmarkResponseSchema,
  withoutUndefined,
  type CaptureBookmarkRequest,
  type CaptureBookmarkResponse,
  type CaptureImage,
  type CaptureMatchCandidate,
  type RetryExtractionResponse,
  type SelectTitleResponse,
  type SocialLinkCodeResponse,
  type SocialPlatform,
  type SocialStatusResponse,
  type TitleSearchRequest,
  type TitleSearchResponse,
} from "@watchmarks/shared/capture";
import { trailerLinks, type SimilarTitle, type TitleDetailsResponse, type TitleRef, type TrailerResponse, type WatchProvidersResponse } from "@watchmarks/shared/watch";
import type { ReadPostRequest, ReadPostResponse, ReviewPostRequest, ReviewPostResponse } from "@watchmarks/shared/posts";
import { functions } from "./firebase";

async function call<Request extends object, Response>(name: string, data: Request, timeout = 70_000): Promise<Response> {
  return (await httpsCallable<Request, Response>(functions, name, { timeout })(withoutUndefined(data))).data;
}

export async function captureBookmark(input: CaptureBookmarkRequest): Promise<CaptureBookmarkResponse> {
  return CaptureBookmarkResponseSchema.parse(await call("captureBookmark", input, 20_000));
}

export const selectTitle = (bookmarkId: string, candidate: CaptureMatchCandidate): Promise<SelectTitleResponse> =>
  call("selectResolutionCandidate", { bookmarkId, action: "selected", candidate });

/** Keeps the item without a title. It can still be matched later. */
export const keepAsLink = (bookmarkId: string): Promise<SelectTitleResponse> =>
  call("selectResolutionCandidate", { bookmarkId, action: "manual" });

/** Reads the saved link again, or looks for the title in a screenshot of it. */
export const retryExtraction = (bookmarkId: string, image?: CaptureImage): Promise<RetryExtractionResponse> => call("retryExtraction", { bookmarkId, image });

/** Reads a saved post again, or reads text that was pasted for it. */
export const readPost = (request: ReadPostRequest): Promise<ReadPostResponse> => call("readPost", request);
export const reviewPost = (request: ReviewPostRequest): Promise<ReviewPostResponse> => call("reviewPost", request);

export async function searchTitles(text: string): Promise<CaptureMatchCandidate[]> {
  const match = text.match(/^(.*\S)\s*\((\d{4})\)\s*$/);
  const request: TitleSearchRequest = match ? { query: match[1], year: Number(match[2]) } : { query: text.trim() };
  return (await call<TitleSearchRequest, TitleSearchResponse>("searchTitles", request)).candidates;
}

export const getSocialStatus = (): Promise<SocialStatusResponse> => call("getSocialStatus", {}, 20_000);
export const createSocialLinkCode = (platform: SocialPlatform): Promise<SocialLinkCodeResponse> => call("createSocialLinkCode", { platform }, 20_000);
export const disconnectSocialAccount = (platform: SocialPlatform): Promise<{ ok: true }> => call("disconnectSocialAccount", { platform }, 20_000);

/** Deletes the library, the files and the sign-in. It cannot be undone. */
export const deleteAccount = (): Promise<{ ok: true }> => call("deleteAccount", { confirm: "DELETE" }, 120_000);

export const getProfilePicture = async (): Promise<string | null> => (await call<object, { image: string | null }>("profilePicture", {}, 20_000)).image;
/** Null removes it. */
export const setProfilePicture = async (image: string | null): Promise<string | null> => (await call<object, { image: string | null }>("profilePicture", { image }, 30_000)).image;

/** Only messages our own server wrote for people are shown; the rest are not helpful. */
export function errorText(error: unknown, fallback = "That didn't work. Please try again."): string {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  if (/^functions\/(not-found|failed-precondition|unavailable|resource-exhausted|invalid-argument)$/.test(code) && message.includes(" ")) return message;
  // Only a function that is not live answers "not found" without words of its own.
  if (code === "functions/not-found") return "This isn't switched on yet. It will work once the Watchmarks server is updated.";
  if (code === "functions/deadline-exceeded") return "That took too long, so it was stopped. Please try again.";
  if (!code && message.length > 0 && message.length < 120) return message;
  return fallback;
}

const answers = new Map<string, Promise<unknown>>();
/** Facts about a title hardly change, so each is asked once while the app is open. A failed call can be tried again. */
function ask<Response>(action: string, { tmdbId, mediaType }: TitleRef, extra: { preferredRegion?: string } = {}): Promise<Response> {
  const key = [action, mediaType, tmdbId, extra.preferredRegion].join(":");
  let answer = answers.get(key);
  if (!answer) {
    answer = call("tmdbProxy", { action, tmdbId, mediaType, ...extra }, 20_000);
    answers.set(key, answer);
    answer.catch(() => answers.delete(key));
  }
  return answer as Promise<Response>;
}
export const getWatchProviders = (title: TitleRef, country: string): Promise<WatchProvidersResponse> => ask("watchProviders", title, { preferredRegion: country });
export const getTitleDetails = (title: TitleRef): Promise<TitleDetailsResponse> => ask("details", title);
export const getSimilarTitles = async (title: TitleRef): Promise<SimilarTitle[]> => (await ask<{ items?: SimilarTitle[] }>("similarTitles", title)).items ?? [];
export const getTrailer = async (title: TitleRef): Promise<string | null> => trailerLinks((await ask<TrailerResponse>("trailer", title)).embedUrl)?.watch ?? null;
