import { randomUUID } from "node:crypto";
import { FieldValue, getFirestore, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import {
  CaptureBookmarkRequestSchema,
  sourceKeyForUrl,
  type CaptureBookmarkResponse,
  type CaptureOutcome,
} from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";
import { extractionSecrets, runExtraction, toMatchCandidate } from "../enrich";
import { listedTitles, typedExtraction, type Extraction, type ExtractionInput } from "../extraction";
import { isPost, keepPost } from "../posts/record";
import { postIdFor, postRef, readTitles } from "../posts/store";
import { buildBookmark, candidateKey, isTypedOnly, matchedKey, parseCandidates, unionCollections } from "./bookmarkFields";
import { captureBookmarkId, findExistingBookmark, identityRef, readIdentityOwner } from "./deduplicate";
import { enqueueCapture, type CaptureJob } from "./enqueue";
import { CAPTURE_LEASE_MS, claimDecision } from "./jobLease";
import { normalizeCaptureRequest } from "./normalizeCapture";
import { confirmSocialCapture } from "../social/replies";
import { loadSocialMedia } from "../social/media";
import { socialSecrets } from "../social/config";

/** After this many tries, a capture is saved unmatched instead of waiting for the title database. */
const ATTEMPTS_WAITING_FOR_TMDB = 3;

/** Neither a picture nor the address of one is kept after the capture. */
const forgetMedia = (job: CaptureJob) => ({ "request.image": FieldValue.delete(), ...(job.origin?.media ? { "origin.media": FieldValue.delete() } : {}) });

export type Extract = (input: ExtractionInput) => Promise<Extraction>;

/** What a capture became, and the post that was kept of it. */
export type FinishedCapture = CaptureOutcome & { postId?: string };

/** A list that was shared before opens again. Nothing is read twice, and what the person did with it stays. */
async function knownList(uid: string, captureId: string, key: string | null, collectionIds: string[] = []): Promise<FinishedCapture | null> {
  if (!key) return null;
  const postId = postIdFor(key);
  const ref = postRef(getFirestore(), uid, postId);
  const post = (await ref.get()).data();
  // A list that was only partly read is read again.
  if (!post?.isList || post.extraction?.status !== "completed") return null;
  const titleCount = readTitles(post).filter((title) => title.status === "pending").length;
  await ref.update({ updatedAt: Timestamp.now(), ...(titleCount ? { review: "open" } : {}), ...(collectionIds.length ? { collectionIds: FieldValue.arrayUnion(...collectionIds) } : {}) });
  return { status: "needs_review", captureId, postId, titleCount };
}

export async function finishCapture(job: CaptureJob, extract: Extract = runExtraction): Promise<FinishedCapture> {
  const db = getFirestore();
  const { uid, captureId } = job;
  const capture = normalizeCaptureRequest(job.request, job.origin?.media?.key);
  const origin = job.origin?.media ? job.origin : null;
  const known = capture.titleOverride ? null : await knownList(uid, captureId, capture.dedupeUrl, capture.collectionIds);
  if (known) return known;
  const asTyped = isTypedOnly(capture);
  const extraction = asTyped ? typedExtraction(capture.titleOverride!) : await extract({
    url: capture.url,
    text: capture.sharedText,
    title: capture.typedTitle === capture.sharedTitle ? null : capture.sharedTitle,
    typedTitle: capture.typedTitle,
    image: job.request.image ?? null,
    loadImage: origin ? () => loadSocialMedia(origin) : null,
  });
  if (extraction.incomplete && (job.attempts ?? 1) < ATTEMPTS_WAITING_FOR_TMDB) throw new Error("Title database unavailable");

  const match = extraction.status === "matched" && !extraction.web ? toMatchCandidate(extraction.candidates[0]) : null;
  const titleKey = match ? candidateKey(match) : null;
  const resolvedKey = extraction.source.url ? sourceKeyForUrl(extraction.source.url) : null;
  const linkKeys = [...new Set([capture.dedupeUrl, resolvedKey])].filter((key): key is string => key !== null);
  const keys = [
    ...linkKeys.map((key) => `url:${key}`),
    ...(titleKey ? [titleKey] : []),
    ...(!linkKeys.length ? [`${asTyped ? "typed" : "text"}:${capture.fingerprint}`] : []),
  ];
  const bookmarkId = captureBookmarkId({ url: resolvedKey ?? capture.dedupeUrl, title: asTyped ? `typed:${capture.fingerprint}` : capture.fingerprint, titleKey });
  const post = isPost(capture, extraction) ? {
    uid, captureId, url: capture.url, fingerprint: capture.fingerprint, resolvedKey: resolvedKey ?? capture.dedupeUrl, sharedText: capture.sharedText, extraction, collectionIds: capture.collectionIds,
  } : null;
  // The person chooses what to save from a list, so it gets no item of its own.
  if (post && !capture.typedTitle && listedTitles(extraction).length) {
    const { postId, titles } = await keepPost({ ...post, bookmarkId: null });
    return { status: "needs_review", captureId, postId, titleCount: titles.filter((title) => title.status === "pending").length };
  }
  const older = await findExistingBookmark(uid, [capture.url, ...linkKeys].filter((url): url is string => url !== null),
    match?.contentType === "episode" ? undefined : match?.tmdbId, match?.mediaType);
  const bookmarks = db.collection(`users/${uid}/bookmarks`);

  const response = await db.runTransaction(async (tx): Promise<CaptureBookmarkResponse> => {
    let newId = bookmarkId;
    let ownerId = await readIdentityOwner(tx, db, uid, keys);
    if (!ownerId) {
      if (older && (await tx.get(bookmarks.doc(older))).exists) ownerId = older;
      else {
        const current = (await tx.get(bookmarks.doc(newId))).data();
        // The item with this id may have been corrected to another title since.
        if (current && titleKey && current.schemaVersion === 2 && matchedKey(current) !== titleKey) newId = `capture_${captureId}`;
        else if (current) ownerId = newId;
      }
    }
    const now = Timestamp.now();
    if (ownerId) {
      const owner = await tx.get(bookmarks.doc(ownerId));
      const value = owner.data() ?? {};
      for (const key of keys) tx.set(identityRef(db, uid, key), { bookmarkId: ownerId, updatedAt: now });
      if (value.source?.captureId === captureId) return responseFor(value, ownerId, captureId, capture);
      if (capture.collectionIds?.length) {
        const isV2 = value.schemaVersion === 2;
        tx.update(owner.ref, isV2
          ? { "library.collectionIds": unionCollections(value.library?.collectionIds, capture.collectionIds), updatedAt: now }
          : { collection_ids: unionCollections(value.collection_ids, capture.collectionIds), updated_at: now.toDate().toISOString() });
      }
      return { status: "duplicate", bookmarkId: ownerId, captureId };
    }
    const bookmark = buildBookmark({ uid, captureId, surface: job.request.surface, capture, extraction, now });
    tx.create(bookmarks.doc(newId), bookmark);
    for (const key of keys) tx.set(identityRef(db, uid, key), { bookmarkId: newId, updatedAt: now });
    return responseFor(bookmark, newId, captureId, capture);
  });
  if (!post || !("bookmarkId" in response)) return response;
  return { ...response, postId: (await keepPost({ ...post, bookmarkId: response.bookmarkId })).postId };
}

function responseFor(
  bookmark: { resolution?: { status?: string; candidates?: unknown } },
  bookmarkId: string,
  captureId: string,
  capture: ReturnType<typeof normalizeCaptureRequest>,
): CaptureBookmarkResponse {
  if (bookmark.resolution?.status === "matched" || isTypedOnly(capture)) return { status: "saved", bookmarkId, captureId };
  const candidates = parseCandidates(bookmark.resolution?.candidates);
  if (candidates.length) return { status: "needs_selection", bookmarkId, captureId, candidates };
  return { status: "unresolved", bookmarkId, captureId, draft: { url: capture.url, title: capture.sharedTitle, text: capture.sharedText } };
}

export const captureBookmark = onCall<unknown, Promise<CaptureBookmarkResponse>>(
  { memory: "256MiB", timeoutSeconds: 10, cors: true },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = CaptureBookmarkRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid capture request.");
    if (parsed.data.expectedOwnerId && parsed.data.expectedOwnerId !== request.auth.uid) {
      throw new HttpsError("permission-denied", "Account changed during capture. Please retry.");
    }
    return enqueueCapture(request.auth.uid, parsed.data);
  },
);

/** Claims a job, runs it once and records the outcome. Safe to call again for the same job. */
export async function runCaptureJob(jobRef: DocumentReference, extract?: Extract): Promise<CaptureOutcome | null> {
  const db = getFirestore();
  const attemptId = randomUUID();
  const job = await db.runTransaction(async (transaction) => {
    const current = await transaction.get(jobRef);
    if (!current.exists) return null;
    const data = current.data() as CaptureJob;
    const captureRef = db.doc(`users/${data.uid}/captures/${data.captureId}`);
    const decision = claimDecision(data, Date.now());
    if (decision === "finished") return null;
    // Reject active duplicate deliveries so at least one event retries after
    // the lease expires if the original process terminates without cleanup.
    if (decision === "busy") throw new Error("Capture lease is still active");
    const now = Timestamp.now();
    if (decision === "failed") {
      transaction.update(jobRef, { state: "failed", ...forgetMedia(data), updatedAt: now });
      transaction.update(captureRef, { status: "failed", updatedAt: now });
      return null;
    }
    transaction.update(jobRef, {
      state: "processing", attemptId, attempts: FieldValue.increment(1),
      leaseExpiresAt: Timestamp.fromMillis(Date.now() + CAPTURE_LEASE_MS), updatedAt: now,
    });
    return { ...data, attempts: (data.attempts ?? 0) + 1 };
  });
  if (!job) return null;
  const captureRef = db.doc(`users/${job.uid}/captures/${job.captureId}`);
  try {
    const { postId, ...outcome } = await finishCapture(job, extract);
    // The response keeps the shape that installed app versions can read. What is new stands beside it.
    const isList = outcome.status === "needs_review";
    const response: CaptureBookmarkResponse = isList ? { status: "processing", captureId: job.captureId } : outcome as CaptureBookmarkResponse;
    const beside = { ...(postId ? { postId } : {}), ...(isList ? { titleCount: outcome.titleCount } : {}) };
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(jobRef);
      if (current.get("attemptId") !== attemptId) throw new Error("Capture lease was replaced");
      transaction.update(captureRef, { status: outcome.status, response, ...beside, updatedAt: Timestamp.now() });
      transaction.update(jobRef, { state: "complete", response, ...forgetMedia(job), updatedAt: Timestamp.now() });
    });
    await incrementMetric(`capture.v2.status.${outcome.status}`).catch(() => undefined);
    const result = (isList ? { ...outcome, postId } : outcome) as CaptureOutcome;
    if (job.origin) await confirmSocialCapture(job, result).catch(() => undefined);
    return result;
  } catch (error) {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(jobRef);
      if (current.get("attemptId") !== attemptId) return;
      transaction.update(jobRef, {
        state: "queued", lastError: error instanceof Error ? error.name : "CaptureWorkerError", updatedAt: Timestamp.now(),
      });
    });
    throw error;
  }
}

export const onCaptureJobCreated = onDocumentCreated(
  { document: "captureJobs/{jobId}", memory: "512MiB", timeoutSeconds: 120, retry: true, secrets: [...extractionSecrets, ...socialSecrets] },
  async (event) => {
    if (event.data) await runCaptureJob(event.data.ref);
  },
);
