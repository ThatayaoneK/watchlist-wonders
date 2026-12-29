import { FieldValue, getFirestore, Timestamp, type DocumentData, type DocumentReference, type Transaction, type UpdateData } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import {
  RetryExtractionRequestSchema,
  sourceKeyForUrl,
  TitleSearchRequestSchema,
  type CaptureMatchCandidate,
  type RetryExtractionResponse,
  type SelectTitleResponse,
  type TitleSearchResponse,
} from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";
import { runExtraction, tmdbApiKey, toMatchCandidate, youtubeApiKey, type TmdbMatchCandidate } from "../enrich";
import { safeFetcher } from "../extraction/http";
import { createTmdbClient, TmdbUnavailableError, type TmdbClient } from "../extraction/tmdb";
import type { SourceDetails } from "../extraction/types";
import type { Extract } from "./captureBookmark";
import { candidateCanonicalUrl, candidateKey, candidateMedia, fallbackTitle, matchedKey, parseCandidates, resolutionFields, sourceFields, sourceMedia, unionCollections } from "./bookmarkFields";
import { identityRef, readIdentityOwner } from "./deduplicate";

export interface TitleRef { tmdbId: number; mediaType: "movie" | "tv"; seasonNumber?: number; episodeNumber?: number }

const deployedClient = (): TmdbClient => createTmdbClient(safeFetcher, tmdbApiKey.value());

/** Looks the title up on the server, so a client can only choose a title and never supply its details. */
export async function loadTitle(ref: TitleRef, client: TmdbClient = deployedClient()): Promise<TmdbMatchCandidate> {
  try {
    const found = await client.byId(ref.mediaType, ref.tmdbId);
    if (!found) throw new HttpsError("not-found", "That title no longer exists on TMDB.");
    const wantsEpisode = ref.mediaType === "tv" && ref.seasonNumber !== undefined && ref.episodeNumber !== undefined;
    const episode = wantsEpisode ? await client.episode(ref.tmdbId, ref.seasonNumber!, ref.episodeNumber!) : null;
    return toMatchCandidate({ ...found.title, details: found.details, episode, score: 1, breakdown: { title: 1, year: 1, type: 1, overview: 1, total: 1 } });
  } catch (error) {
    if (error instanceof TmdbUnavailableError) throw new HttpsError("unavailable", "The title database is not reachable. Please try again.");
    throw error;
  }
}

/** A bookmark can be folded into its twin only while the person has added nothing of their own to it. */
export function isUntouched(value: DocumentData): boolean {
  const library = value.library ?? {};
  return !library.notes && !library.review && !library.rating && !library.scheduledAt && !library.watchedAt
    && library.state === "saved" && !(library.progressPercent > 0) && !library.tags?.length && !library.moodTags?.length
    && !value.visibility?.isPublic && !value.visibility?.isVaulted;
}

function sourceOf(value: DocumentData): SourceDetails {
  const source = value.source ?? {};
  return {
    platform: source.platform ?? "generic", kind: source.kind ?? "website", url: source.originalUrl ?? "",
    canonicalUrl: null, externalId: source.externalId ?? null, title: source.title ?? source.rawTitle ?? null,
    author: source.author ?? null, description: source.description ?? null, thumbnailUrl: source.thumbnailUrl ?? null,
    durationSeconds: source.durationSeconds ?? null, publishedAt: source.publishedAt ?? null,
  };
}

/** Moves a bookmark's title key. Reads happen before writes, as transactions require. */
async function releaseKey(tx: Transaction, uid: string, bookmarkId: string, key: string | null): Promise<() => void> {
  if (!key) return () => undefined;
  const ref = identityRef(getFirestore(), uid, key);
  const mine = (await tx.get(ref)).get("bookmarkId") === bookmarkId;
  return () => { if (mine) tx.delete(ref); };
}

const bookmarkRef = (uid: string, id: string): DocumentReference => getFirestore().doc(`users/${uid}/bookmarks/${id}`);

/** Applies the person's choice. From here on, only the person can change the match. */
export async function applyTitle(uid: string, bookmarkId: string, title: TmdbMatchCandidate): Promise<{ status: "saved" | "duplicate"; bookmarkId: string }> {
  const db = getFirestore();
  const ref = bookmarkRef(uid, bookmarkId);
  const key = candidateKey(title);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Bookmark not found.");
    const value = snapshot.data()!;
    const ownerId = await readIdentityOwner(tx, db, uid, [key]);
    const now = Timestamp.now();
    const captureId = value.source?.captureId;
    const captureRef = typeof captureId === "string" ? db.doc(`users/${uid}/captures/${captureId}`) : null;
    const capture = captureRef ? await tx.get(captureRef) : null;

    if (ownerId && ownerId !== bookmarkId && isUntouched(value)) {
      const owner = await tx.get(bookmarkRef(uid, ownerId));
      const release = await releaseKey(tx, uid, bookmarkId, matchedKey(value));
      release();
      if (value.source?.originalUrl) tx.set(identityRef(db, uid, `url:${sourceKeyForUrl(value.source.originalUrl)}`), { bookmarkId: ownerId, updatedAt: now });
      const ids = value.library?.collectionIds;
      if (ids?.length) {
        const v2 = owner.get("schemaVersion") === 2;
        tx.update(owner.ref, v2
          ? { "library.collectionIds": unionCollections(owner.get("library.collectionIds"), ids), updatedAt: now }
          : { collection_ids: unionCollections(owner.get("collection_ids"), ids), updated_at: now.toDate().toISOString() });
      }
      if (capture?.exists) tx.update(capture.ref, { status: "duplicate", response: { status: "duplicate", captureId, bookmarkId: ownerId }, updatedAt: now });
      tx.delete(ref);
      return { status: "duplicate" as const, bookmarkId: ownerId };
    }

    const previous = matchedKey(value);
    const release = await releaseKey(tx, uid, bookmarkId, previous === key ? null : previous);
    release();
    if (!ownerId || ownerId === bookmarkId) tx.set(identityRef(db, uid, key), { bookmarkId, updatedAt: now });
    const history = parseCandidates(value.resolution?.candidates);
    const offered = history.some((item) => candidateKey(item) === key);
    tx.update(ref, {
      media: candidateMedia(title),
      "source.canonicalUrl": candidateCanonicalUrl(title),
      "resolution.status": "matched",
      "resolution.provider": "tmdb",
      "resolution.externalId": String(title.tmdbId),
      "resolution.confidence": 1,
      "resolution.selectedBy": "user",
      "resolution.candidates": offered ? history : [title, ...history].slice(0, 20),
      updatedAt: now,
    } as UpdateData<DocumentData>);
    if (capture?.exists) tx.update(capture.ref, { status: "saved", response: { status: "saved", captureId, bookmarkId }, updatedAt: now });
    return { status: "saved" as const, bookmarkId };
  });
}

/** "None of these": keeps the link and shows the source itself instead of a title. */
export async function rejectTitles(uid: string, bookmarkId: string): Promise<void> {
  const db = getFirestore();
  const ref = bookmarkRef(uid, bookmarkId);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Bookmark not found.");
    const value = snapshot.data()!;
    const release = await releaseKey(tx, uid, bookmarkId, matchedKey(value));
    release();
    const url = value.source?.originalUrl ?? null;
    // Unmatched items can carry a title the person typed. Only a matched title is replaced.
    const media = value.resolution?.status === "matched" ? sourceMedia(sourceOf(value), url) : value.media;
    tx.update(ref, {
      media, "source.canonicalUrl": url,
      "resolution.status": "unresolved", "resolution.provider": null, "resolution.externalId": null,
      "resolution.confidence": null, "resolution.selectedBy": "manual", updatedAt: Timestamp.now(),
    });
  });
}

/** Reads the source again. A title the person confirmed is left exactly as it is. */
export async function retryBookmark(uid: string, bookmarkId: string, extract: Extract = runExtraction): Promise<RetryExtractionResponse> {
  const ref = bookmarkRef(uid, bookmarkId);
  const before = await ref.get();
  const old = before.data();
  if (!old) throw new HttpsError("not-found", "Bookmark not found.");
  if (old.schemaVersion !== 2) throw new HttpsError("failed-precondition", "Open this item once in the app before trying again.");
  if (old.resolution?.selectedBy === "user") return { status: "confirmed", candidates: parseCandidates(old.resolution.candidates) };
  const captureId = old.source?.captureId;
  const raw = captureId ? (await getFirestore().doc(`users/${uid}/captures/${captureId}`).get()).get("raw") : null;
  const url: string | null = old.source?.originalUrl ?? null;
  const extraction = await extract({
    url, text: raw?.sharedText ?? null, title: raw?.sharedTitle ?? (url ? null : old.source?.rawTitle ?? null),
    typedTitle: raw?.titleOverride ?? (url ? null : old.media?.title ?? null),
  });
  if (extraction.incomplete) throw new HttpsError("unavailable", "The title database is not reachable. Please try again.");
  const match = extraction.status === "matched" ? toMatchCandidate(extraction.candidates[0]) : null;
  const key = match ? candidateKey(match) : null;
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const value = snapshot.data();
    if (!value) throw new HttpsError("not-found", "Bookmark not found.");
    if (value.resolution?.selectedBy === "user") return { status: "confirmed" as const, candidates: parseCandidates(value.resolution.candidates) };
    const previous = matchedKey(value);
    const taken = key ? await readIdentityOwner(tx, db, uid, [key]) : null;
    // Another saved item already is this title, so ask instead of making a silent duplicate.
    const conflict = Boolean(taken && taken !== bookmarkId);
    const release = await releaseKey(tx, uid, bookmarkId, previous && previous !== key ? previous : null);
    const now = Timestamp.now();
    // A site that refuses to answer now must not erase details that were read earlier.
    const fresh = sourceFields(extraction.source);
    const merged = Object.fromEntries(Object.entries(fresh).map(([name, next]) => [name, next ?? value.source?.[name] ?? null]));
    const automatic = [value.source?.title, value.source?.rawTitle, fallbackTitle(sourceOf(value), url)];
    const typed = raw?.titleOverride ?? (previous || automatic.includes(value.media?.title) ? null : value.media?.title);
    const media = match && !conflict ? candidateMedia(match) : sourceMedia({ ...sourceOf(value), ...merged } as SourceDetails, url);
    const resolution = resolutionFields(extraction);
    release();
    if (key && !conflict) tx.set(identityRef(db, uid, key), { bookmarkId, updatedAt: now });
    tx.update(ref, {
      media: typed ? { ...media, title: typed } : media,
      source: { ...value.source, ...merged, canonicalUrl: match && !conflict ? candidateCanonicalUrl(match) : extraction.source.canonicalUrl ?? url },
      resolution: conflict ? { ...resolution, status: "needs_selection", provider: null, externalId: null, selectedBy: null } : resolution,
      updatedAt: now,
    });
    return { status: conflict ? "needs_selection" as const : extraction.status, candidates: parseCandidates(resolution.candidates) };
  });
}

export const retryExtraction = onCall<unknown, Promise<RetryExtractionResponse>>(
  { timeoutSeconds: 60, memory: "512MiB", cors: true, secrets: [youtubeApiKey, tmdbApiKey] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = RetryExtractionRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid bookmark.");
    await spendLookup(request.auth.uid);
    const result = await retryBookmark(request.auth.uid, parsed.data.bookmarkId);
    await incrementMetric(`capture.v2.retry.${result.status}`).catch(() => undefined);
    return result;
  },
);

/** Free-text search, used when none of the suggestions is right. */
export const searchTitles = onCall<unknown, Promise<TitleSearchResponse>>(
  { timeoutSeconds: 20, memory: "256MiB", cors: true, secrets: [tmdbApiKey] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = TitleSearchRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Type a title to search for.");
    await spendLookup(request.auth.uid);
    try {
      return { candidates: await findTitles(deployedClient(), parsed.data.query, parsed.data.year ?? null) };
    } catch (error) {
      logger.warn("[searchTitles] failed", { error: error instanceof Error ? error.name : "unknown" });
      throw new HttpsError("unavailable", "The title database is not reachable. Please try again.");
    }
  },
);

export async function findTitles(client: TmdbClient, query: string, year: number | null): Promise<CaptureMatchCandidate[]> {
  const found = await client.search(query, { mediaType: null, year });
  const seen = new Set<string>();
  return found.filter((item) => {
    const key = `${item.mediaType}:${item.tmdbId}`;
    return (!year || !item.year || Math.abs(item.year - year) <= 1) && !seen.has(key) && Boolean(seen.add(key));
  }).slice(0, 12).map((item) => {
    const { score: _score, scoreBreakdown: _breakdown, ...candidate } = toMatchCandidate({ ...item, details: null, episode: null, score: 0, breakdown: { title: 0, year: 0, type: 0, overview: 0, total: 0 } });
    return candidate as CaptureMatchCandidate;
  });
}

const HOURLY_LOOKUPS = 300;

async function spendLookup(uid: string): Promise<void> {
  const ref = getFirestore().doc(`captureQuotas/${uid}`);
  await getFirestore().runTransaction(async (tx) => {
    const hour = Math.floor(Date.now() / 3_600_000);
    const quota = await tx.get(ref);
    const used = quota.get("lookupWindow") === hour ? Number(quota.get("lookups") ?? 0) : 0;
    if (used >= HOURLY_LOOKUPS) throw new HttpsError("resource-exhausted", "Too many searches. Please try again later.");
    tx.set(ref, { lookupWindow: hour, lookups: used === 0 ? 1 : FieldValue.increment(1) }, { merge: true });
  });
}

export type { SelectTitleResponse };
