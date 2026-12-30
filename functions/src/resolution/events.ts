import { createHash } from "node:crypto";
import { getFirestore, type DocumentData } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { incrementMetric } from "../admin/metrics";
import type { ResolutionCandidate } from "../pipeline/types";
import { SelectTitleRequestSchema, type SelectTitleResponse } from "@watchmarks/shared";
import { applyTitle, loadTitle, rejectTitles, upgradeBookmark } from "../capture/resolveTitle";
import { tmdbApiKey } from "../enrich";

type ResolutionAction =
  | "auto_matched"
  | "needs_selection"
  | "unresolved"
  | "user_selected"
  | "user_skipped"
  | "manual";

type ResolutionEventInput = {
  userId: string;
  bookmarkId: string;
  action: ResolutionAction;
  status: "matched" | "needs_selection" | "unresolved";
  platform?: string | null;
  rawTitle?: string | null;
  sourceUrl?: string | null;
  confidence?: number | null;
  confidenceBand?: "high" | "medium" | "low" | null;
  candidates?: unknown[];
  selectedCandidate?: unknown | null;
  selectedRank?: number | null;
};

function urlHash(url: string | null | undefined): string | null {
  if (!url) return null;
  return createHash("sha1").update(url.trim().toLowerCase()).digest("hex");
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function candidateRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function normalizeCandidate(input: unknown): ResolutionCandidate | null {
  const candidate = candidateRecord(input);
  const tmdbId = asNumber(candidate.tmdbId ?? candidate.id);
  const title = asString(candidate.title);
  const mediaType =
    candidate.mediaType === "tv" || candidate.type === "tv"
      ? "tv"
      : candidate.mediaType === "movie" || candidate.type === "movie"
        ? "movie"
        : null;

  if (!tmdbId || !title || !mediaType) return null;

  const confidence = asNumber(candidate.score ?? candidate.confidence) ?? 1;
  return {
    source: "tmdb",
    id: String(Math.trunc(tmdbId)),
    tmdbId: Math.trunc(tmdbId),
    type: mediaType,
    title,
    year: asNumber(candidate.releaseYear ?? candidate.year),
    poster: asString(candidate.posterUrl ?? candidate.poster),
    confidence,
    scoreBreakdown: {
      title: asNumber(candidate.scoreBreakdown && candidateRecord(candidate.scoreBreakdown).title) ?? 0,
      year: asNumber(candidate.scoreBreakdown && candidateRecord(candidate.scoreBreakdown).year) ?? 0,
      popularity: asNumber(candidate.scoreBreakdown && candidateRecord(candidate.scoreBreakdown).popularity) ?? 0,
      embedding: asNumber(candidate.scoreBreakdown && candidateRecord(candidate.scoreBreakdown).embedding) ?? 0,
      total: confidence,
    },
  };
}

function summarizeCandidate(input: unknown): Record<string, unknown> | null {
  const normalized = normalizeCandidate(input);
  if (!normalized) return null;
  return {
    source: normalized.source,
    id: normalized.id,
    tmdbId: normalized.tmdbId,
    type: normalized.type,
    title: normalized.title,
    year: normalized.year,
    confidence: normalized.confidence,
  };
}

export async function logResolutionEvent(input: ResolutionEventInput): Promise<void> {
  try {
    const candidates = (input.candidates ?? [])
      .map((candidate) => summarizeCandidate(candidate))
      .filter((candidate): candidate is Record<string, unknown> => candidate !== null)
      .slice(0, 8);
    await getFirestore().collection("resolutionEvents").add({
      user_id: input.userId,
      bookmark_id: input.bookmarkId,
      action: input.action,
      status: input.status,
      platform: input.platform ?? null,
      raw_title: input.rawTitle ?? null,
      url_hash: urlHash(input.sourceUrl),
      confidence: input.confidence ?? null,
      confidence_band: input.confidenceBand ?? null,
      candidate_count: candidates.length,
      candidates,
      selected_candidate: summarizeCandidate(input.selectedCandidate),
      selected_rank: input.selectedRank ?? null,
      created_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("[resolutionEvents.log] failed", err instanceof Error ? err.message : err);
  }
}

async function selectV2(uid: string, bookmarkId: string, request: unknown, data: DocumentData): Promise<SelectTitleResponse> {
  const parsed = SelectTitleRequestSchema.safeParse(request);
  if (!parsed.success) throw new HttpsError("invalid-argument", "A valid title is required.");
  const { action, candidate } = parsed.data;
  const candidates: unknown[] = Array.isArray(data.resolution?.candidates) ? data.resolution.candidates : [];
  const event = {
    userId: uid, bookmarkId, platform: data.source?.platform ?? null, rawTitle: data.source?.rawTitle ?? null,
    sourceUrl: data.source?.originalUrl ?? null, candidates,
  };
  if (action === "skipped") {
    // Deciding later changes nothing, and must never undo a match.
    await incrementMetric("resolution.user_skipped");
    const current = data.resolution?.status ?? data.metadata?.resolution_status;
    const status = current === "matched" ? "saved" : current === "needs_selection" ? "needs_selection" : "unresolved";
    return { ok: true, status, bookmarkId };
  }
  if (action === "manual") {
    await rejectTitles(uid, bookmarkId);
    await incrementMetric("resolution.user_manual");
    await logResolutionEvent({ ...event, action: "manual", status: "unresolved" });
    return { ok: true, status: "unresolved", bookmarkId };
  }
  if (!candidate) throw new HttpsError("invalid-argument", "A valid title is required.");
  const title = await loadTitle(candidate);
  const result = await applyTitle(uid, bookmarkId, title);
  const rank = candidates.findIndex((item) => {
    const known = normalizeCandidate(item);
    return known?.tmdbId === candidate.tmdbId && known.type === candidate.mediaType;
  }) + 1;
  await incrementMetric("resolution.user_selected");
  await logResolutionEvent({ ...event, action: "user_selected", status: "matched", confidence: 1, confidenceBand: "high", selectedCandidate: title, selectedRank: rank || null });
  return { ok: true, ...result };
}

export const selectResolutionCandidate = onCall<{
  bookmarkId?: string;
  action?: "selected" | "skipped" | "manual";
  candidate?: unknown;
}>(
  { timeoutSeconds: 30, memory: "256MiB", cors: true, secrets: [tmdbApiKey] },
  async (request): Promise<SelectTitleResponse> => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");
    const uid = request.auth.uid;
    const bookmarkId = asString(request.data?.bookmarkId);
    if (!bookmarkId) throw new HttpsError("invalid-argument", "bookmarkId is required.");

    const action = request.data?.action ?? "selected";
    if (action !== "selected" && action !== "skipped" && action !== "manual") {
      throw new HttpsError("invalid-argument", "Unsupported resolution action.");
    }

    const ref = getFirestore().collection("users").doc(uid).collection("bookmarks").doc(bookmarkId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError("not-found", "Bookmark not found.");
    const data = snap.data() ?? {};
    // Items from the first versions are brought to the current shape, so a chosen title gets the same details.
    return selectV2(uid, bookmarkId, request.data, action === "skipped" ? data : await upgradeBookmark(uid, bookmarkId));
  },
);
