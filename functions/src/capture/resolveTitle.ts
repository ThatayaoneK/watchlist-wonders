import { createHash } from "node:crypto";
import { FieldValue, getFirestore, Timestamp, type DocumentData, type DocumentReference, type Transaction, type UpdateData } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import {
  RetryExtractionRequestSchema,
  sourceKeyForUrl,
  TitleSearchRequestSchema,
  type CaptureImage,
  type CaptureMatchCandidate,
  type RetryExtractionResponse,
  type SelectTitleResponse,
  type TitleSearchResponse,
} from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";
import { extractionSecrets, runExtraction, tmdbApiKey, toMatchCandidate, type TmdbMatchCandidate } from "../enrich";
import { safeFetcher } from "../extraction/http";
import { createTmdbClient, TmdbUnavailableError, type TmdbClient } from "../extraction/tmdb";
import type { SourceDetails } from "../extraction/types";
import type { Extract } from "./captureBookmark";
import { convertBookmarkToV2, legacyBookmarkHash } from "../bookmarkV2";
import { candidateCanonicalUrl, candidateKey, candidateMedia, fallbackTitle, isPlaceholderTitle, LOOKUP_VERSION, matchedKey, parseCandidates, resolutionFields, sourceFields, sourceMedia, unionCollections, webMedia } from "./bookmarkFields";
import { identityRef, readIdentityOwner } from "./deduplicate";
import { keepPost } from "../posts/record";
import { movePostLinks, toPostMatch } from "../posts/store";
import { listedTitles } from "../extraction";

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
  const result = await db.runTransaction(async (tx) => {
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
  // The choice is saved. A link that could not follow is only a way back to the post.
  await movePostLinks(uid, bookmarkId, result.bookmarkId, title.contentType === "episode" ? null : toPostMatch(title)).catch((error) => logger.warn("[applyTitle] post links", { error: error instanceof Error ? error.name : "unknown" }));
  return result;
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

/** Rewrites an item from the first versions in the current shape and keeps a copy of the original. */
export async function upgradeBookmark(uid: string, bookmarkId: string): Promise<DocumentData> {
  const db = getFirestore();
  const ref = bookmarkRef(uid, bookmarkId);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    if (!data) throw new HttpsError("not-found", "Bookmark not found.");
    if (data.schemaVersion === 2) return data;
    const backup = db.doc(`bookmarkMigrationBackups/${createHash("sha256").update(ref.path).digest("hex")}`);
    const hasBackup = (await tx.get(backup)).exists;
    const schedule = data.status === "scheduled" && !data.scheduled_at
      ? (await tx.get(db.collection(`users/${uid}/schedules`).where("bookmark_id", "==", bookmarkId).limit(20))).docs
        .filter((item) => item.get("state") === "scheduled").map((item) => item.get("scheduled_for")).sort()[0]
      : undefined;
    const title = typeof data.title === "string" && data.title.trim() ? data.title : "Saved item";
    const upgraded = convertBookmarkToV2({ ...data, title, ...(schedule ? { scheduled_at: schedule } : {}) }, uid);
    if (!hasBackup) tx.create(backup, { sourcePath: ref.path, sourceHash: legacyBookmarkHash(data), data, createdAt: FieldValue.serverTimestamp() });
    tx.set(ref, upgraded);
    return upgraded;
  });
}

/** The title is known but its genres and description were never stored. Adds only what is missing. */
async function fillDetails(uid: string, bookmarkId: string, value: DocumentData, client: TmdbClient): Promise<void> {
  const { media } = value;
  const mediaType = media.type === "series" || media.type === "episode" ? "tv" : "movie";
  const found = await loadTitle({
    tmdbId: Number(value.resolution.externalId), mediaType,
    seasonNumber: media.seasonNumber ?? undefined, episodeNumber: media.episodeNumber ?? undefined,
  }, client).catch((error: unknown) => {
    if (error instanceof HttpsError && error.code === "not-found") return null;
    throw error;
  });
  const details = found ? candidateMedia(found) : null;
  const ref = bookmarkRef(uid, bookmarkId);
  await getFirestore().runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    // The title can have been changed while the details were read.
    if (!current || matchedKey(current) !== matchedKey(value)) return;
    const missing = Object.entries(details ?? {}).filter(([name, next]) => {
      const now = current.media[name];
      return next != null && name !== "title" && name !== "type" && (now == null || now === "" || (Array.isArray(now) && !now.length));
    });
    tx.update(ref, {
      ...Object.fromEntries(missing.map(([name, next]) => [`media.${name}`, next])),
      "resolution.version": LOOKUP_VERSION, updatedAt: Timestamp.now(),
    } as UpdateData<DocumentData>);
  });
}

const lacksDetails = (value: DocumentData): boolean =>
  matchedKey(value) !== null && (!value.media?.genres?.length || !value.media?.description) && !value.source?.captureId && !(value.resolution.version >= LOOKUP_VERSION);

/** Looks up an item that was saved before the capture engine existed. Returns false when there is nothing to do. */
export async function lookUpOldBookmark(uid: string, bookmarkId: string, data: DocumentData, extract: Extract = runExtraction, client?: TmdbClient): Promise<boolean> {
  const v2 = data.schemaVersion === 2;
  if (v2 && (data.source?.captureId || data.resolution?.version >= LOOKUP_VERSION)) return false;
  if ((v2 ? data.resolution?.selectedBy : data.metadata?.resolution_selected_by) === "manual") return false;
  const value = v2 ? data : await upgradeBookmark(uid, bookmarkId);
  if (matchedKey(value)) await fillDetails(uid, bookmarkId, value, client ?? deployedClient());
  else await retryBookmark(uid, bookmarkId, extract, client);
  return true;
}

/** Reads the source again, or looks at a picture the person added. A title the person confirmed is left exactly as it is. */
export async function retryBookmark(uid: string, bookmarkId: string, extract: Extract = runExtraction, client?: TmdbClient, image: CaptureImage | null = null): Promise<RetryExtractionResponse> {
  const ref = bookmarkRef(uid, bookmarkId);
  const old = await upgradeBookmark(uid, bookmarkId);
  if (!image && lacksDetails(old)) {
    await fillDetails(uid, bookmarkId, old, client ?? deployedClient());
    return { status: old.resolution.selectedBy === "user" ? "confirmed" : "matched", candidates: parseCandidates(old.resolution.candidates) };
  }
  if (old.resolution?.selectedBy === "user") return { status: "confirmed", candidates: parseCandidates(old.resolution.candidates) };
  const captureId = old.source?.captureId;
  const raw = captureId ? (await getFirestore().doc(`users/${uid}/captures/${captureId}`).get()).get("raw") : null;
  const url: string | null = old.source?.originalUrl ?? null;
  // Items without a capture have only their title to go on when the site refuses to be read.
  const ownTitle = isPlaceholderTitle(old.media?.title) ? null
    : old.media.releaseYear && !/\(\d{4}\)/.test(old.media.title) ? `${old.media.title} (${old.media.releaseYear})` : old.media.title as string;
  // The link and its words did not settle it, so the picture speaks for itself.
  const extraction = await extract(image ? { image } : {
    url, text: raw?.sharedText ?? null, title: raw?.sharedTitle ?? (url ? (captureId ? null : ownTitle) : old.source?.rawTitle ?? null),
    typedTitle: raw?.titleOverride ?? (url ? null : ownTitle),
  });
  if (extraction.incomplete) throw new HttpsError("unavailable", image ? "The picture can't be looked at right now. Please try again in a few minutes." : "The title database is not reachable. Please try again.");
  // A picture without a title changes nothing, so titles that were offered before stay on offer.
  if (image && extraction.status === "unresolved") return { status: "unresolved", candidates: [] };
  const match = extraction.status === "matched" && !extraction.web ? toMatchCandidate(extraction.candidates[0]) : null;
  const key = match ? candidateKey(match) : null;
  // The link turned out to be a list. Its titles wait for the person, and the item stays until they choose.
  if (url && !image && listedTitles(extraction).length) {
    await keepPost({ uid, captureId: captureId ?? null, url, fingerprint: url, resolvedKey: sourceKeyForUrl(extraction.source.url || url), sharedText: raw?.sharedText ?? null, extraction: { ...extraction, status: "needs_selection" }, bookmarkId });
  }
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const value = snapshot.data();
    if (!value) throw new HttpsError("not-found", "Bookmark not found.");
    if (value.resolution?.selectedBy === "user") return { status: "confirmed" as const, candidates: parseCandidates(value.resolution.candidates) };
    // "Keep as a link" was chosen while this was still looking.
    if (value.resolution?.selectedBy === "manual" && old.resolution?.selectedBy !== "manual") return { status: "unresolved" as const, candidates: [] };
    const previous = matchedKey(value);
    // A link that can't be read now says nothing against the title found earlier.
    // Several possible titles are offered for review, and the known one stays until the person picks.
    if (previous && !match) {
      const review = extraction.status === "needs_selection" && extraction.candidates.length > 0;
      if (review) tx.update(ref, { "resolution.candidates": resolutionFields(extraction).candidates, updatedAt: Timestamp.now() });
      return { status: review ? "needs_selection" as const : "matched" as const, candidates: parseCandidates(review ? resolutionFields(extraction).candidates : value.resolution.candidates) };
    }
    const taken = key ? await readIdentityOwner(tx, db, uid, [key]) : null;
    // Another saved item already is this title, so ask instead of making a silent duplicate.
    const conflict = Boolean(taken && taken !== bookmarkId);
    const release = await releaseKey(tx, uid, bookmarkId, previous && previous !== key ? previous : null);
    const now = Timestamp.now();
    // A site that refuses to answer now must not erase details that were read earlier.
    const fresh = image ? {} : sourceFields(extraction.source);
    const merged = Object.fromEntries(Object.entries(fresh).map(([name, next]) => [name, next ?? value.source?.[name] ?? null]));
    const automatic = [value.source?.title, value.source?.rawTitle, fallbackTitle(sourceOf(value), url)];
    const isMatch = Boolean(match && !conflict) || Boolean(extraction.web);
    // An older item keeps what it already says about itself unless its title is found.
    const own = !captureId && !previous && !isMatch
      ? Object.fromEntries(Object.entries(value.media ?? {}).filter(([name, now]) => now !== null && !(name === "title" && isPlaceholderTitle(now)) && !(name === "type" && now === "other"))) : {};
    const typed = raw?.titleOverride ?? (previous || automatic.includes(value.media?.title) ? null : value.media?.title);
    const media = match && !conflict ? candidateMedia(match) : extraction.web ? webMedia(extraction.web) : sourceMedia({ ...sourceOf(value), ...merged } as SourceDetails, url);
    const resolution = resolutionFields(extraction);
    release();
    if (key && !conflict) tx.set(identityRef(db, uid, key), { bookmarkId, updatedAt: now });
    tx.update(ref, {
      media: { ...media, ...(typed ? { title: typed } : {}), ...own },
      source: { ...value.source, ...merged, canonicalUrl: match && !conflict ? candidateCanonicalUrl(match) : extraction.web?.url ?? extraction.source.canonicalUrl ?? url },
      resolution: conflict ? { ...resolution, status: "needs_selection", provider: null, externalId: null, selectedBy: null } : resolution,
      updatedAt: now,
    });
    return { status: conflict ? "needs_selection" as const : extraction.status, candidates: parseCandidates(resolution.candidates) };
  });
}

export const retryExtraction = onCall<unknown, Promise<RetryExtractionResponse>>(
  { timeoutSeconds: 60, memory: "512MiB", cors: true, secrets: extractionSecrets },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = RetryExtractionRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid bookmark.");
    await spendLookup(request.auth.uid);
    const result = await retryBookmark(request.auth.uid, parsed.data.bookmarkId, undefined, undefined, parsed.data.image);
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

export async function spendLookup(uid: string): Promise<void> {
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
