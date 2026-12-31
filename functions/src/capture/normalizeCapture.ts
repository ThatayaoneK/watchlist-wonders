import { createHash } from "node:crypto";
import { extractSharedUrl, sourceKeyForUrl, type CaptureBookmarkRequest } from "@watchmarks/shared";

export function normalizeCaptureRequest(request: Omit<CaptureBookmarkRequest, "surface"> & { surface: string }, mediaKey?: string) {
  const rawUrl = extractSharedUrl(request.url, request.sharedText);
  let url: string | null = null;
  if (rawUrl) {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    url = parsed.toString();
  }
  const dedupeUrl = url ? sourceKeyForUrl(url) : null;
  const title = request.sharedTitle?.trim() || null;
  const text = request.sharedText?.trim() || null;
  // With no link, the title field of a manual save is what the person typed.
  const typedTitle = request.titleOverride ?? (request.surface === "manual" && !url ? title : null);
  // Two different screenshots without text are two different captures.
  const picture = request.image ? `\nimage:${createHash("sha256").update(request.image.data).digest("hex")}` : mediaKey ? `\nmedia:${mediaKey}` : "";
  const fingerprintBasis = dedupeUrl ?? `${typedTitle ?? title ?? ""}\n${text ?? ""}`.trim().toLowerCase().replace(/\s+/g, " ").concat(picture);
  return {
    ...request,
    url,
    dedupeUrl,
    sharedTitle: title,
    sharedText: text,
    titleOverride: request.titleOverride ?? null,
    typedTitle,
    fingerprint: createHash("sha256").update(fingerprintBasis).digest("hex"),
  };
}

export type NormalizedCapture = ReturnType<typeof normalizeCaptureRequest>;
