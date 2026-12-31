import { httpsCallable } from "firebase/functions";
import {
  CaptureBookmarkResponseSchema,
  withoutUndefined,
  type CaptureBookmarkRequest,
  type CaptureBookmarkResponse,
  type CaptureMatchCandidate,
  type RetryExtractionResponse,
  type SelectTitleResponse,
  type SocialLinkCodeResponse,
  type SocialPlatform,
  type SocialStatusResponse,
  type TitleSearchRequest,
  type TitleSearchResponse,
} from "@watchmarks/shared/capture";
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

export const retryExtraction = (bookmarkId: string): Promise<RetryExtractionResponse> => call("retryExtraction", { bookmarkId });

export async function searchTitles(text: string): Promise<CaptureMatchCandidate[]> {
  const match = text.match(/^(.*\S)\s*\((\d{4})\)\s*$/);
  const request: TitleSearchRequest = match ? { query: match[1], year: Number(match[2]) } : { query: text.trim() };
  return (await call<TitleSearchRequest, TitleSearchResponse>("searchTitles", request)).candidates;
}

export const getSocialStatus = (): Promise<SocialStatusResponse> => call("getSocialStatus", {}, 20_000);
export const createSocialLinkCode = (platform: SocialPlatform): Promise<SocialLinkCodeResponse> => call("createSocialLinkCode", { platform }, 20_000);
export const disconnectSocialAccount = (platform: SocialPlatform): Promise<{ ok: true }> => call("disconnectSocialAccount", { platform }, 20_000);

/** Only messages our own server wrote for people are shown; the rest are not helpful. */
export function errorText(error: unknown, fallback = "That didn't work. Please try again."): string {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  if (/^functions\/(not-found|failed-precondition|unavailable|resource-exhausted|invalid-argument)$/.test(code) && message.includes(" ")) return message;
  // Only a function that is not live answers "not found" without words of its own.
  if (code === "functions/not-found") return "This isn't switched on yet. It will work once the Watchmarks server is updated.";
  if (!code && message.length > 0 && message.length < 120) return message;
  return fallback;
}
