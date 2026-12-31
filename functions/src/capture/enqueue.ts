import { createHash } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import {
  CaptureBookmarkResponseSchema,
  withoutUndefined,
  type CaptureBookmarkRequest,
  type CaptureBookmarkResponse,
  type SocialCaptureSurface,
  type SocialPlatform,
} from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";

export const HOURLY_CAPTURE_LIMIT = 120;
/** Importing a file the person exported is one deliberate action, so it gets its own allowance. */
export const HOURLY_IMPORT_LIMIT = 2000;

export type CaptureJobRequest = Omit<CaptureBookmarkRequest, "surface"> & { surface: CaptureBookmarkRequest["surface"] | SocialCaptureSurface };

/** Where to get the picture or video of a shared post that has no link of its own. The address is temporary. */
export interface CaptureMedia {
  /** The same for the same post, so sharing it again is a duplicate. */
  key: string;
  url?: string;
  /** TikTok gives a number instead of an address. */
  id?: string;
  messageId?: string;
}

/** Set for captures that came from a connected social account, so the worker can confirm there. */
export interface CaptureOrigin {
  platform: SocialPlatform;
  accountId: string;
  senderId: string;
  /** Present when the reply must go to a comment instead of a conversation. */
  commentId?: string;
  /** TikTok answers a conversation, not a person. */
  conversationId?: string;
  /** Removed once the capture is finished. */
  media?: CaptureMedia;
}

export interface CaptureJob {
  schemaVersion: 2;
  uid: string;
  captureId: string;
  request: CaptureJobRequest;
  origin: CaptureOrigin | null;
  state: "queued" | "processing" | "complete" | "failed";
  attempts?: number;
}

let onQueued: ((uid: string) => void) | null = null;

/** Firebase starts the worker through a database event. Another host has no such events and sets its own starter here. */
export function setCaptureStarter(start: (uid: string) => void): void {
  onQueued = start;
}

/**
 * The single entry point for every capture method. The request id makes it safe
 * to send the same capture any number of times.
 */
export async function enqueueCapture(uid: string, input: CaptureJobRequest, origin: CaptureOrigin | null = null): Promise<CaptureBookmarkResponse> {
  // Firestore rejects undefined values.
  const request = withoutUndefined(input);
  // Only the server-side job holds the picture, and only until it is finished.
  const { image: _image, ...raw } = request;
  const captureId = request.requestId;
  const db = getFirestore();
  const captureRef = db.doc(`users/${uid}/captures/${captureId}`);
  const quotaRef = db.doc(`captureQuotas/${uid}`);
  const response = await db.runTransaction(async (transaction) => {
    const [existing, quota] = await transaction.getAll(captureRef, quotaRef);
    let run = 0;
    if (existing.exists) {
      if (existing.get("status") !== "failed") {
        const stored = CaptureBookmarkResponseSchema.safeParse(existing.get("response"));
        if (stored.success) return stored.data;
      }
      run = Number(existing.get("run") ?? 0) + 1;
    }
    const now = Timestamp.now();
    const windowStart = Math.floor(now.toMillis() / 3_600_000);
    const [windowField, countField, limit] = request.surface === "import"
      ? ["importWindow", "imports", HOURLY_IMPORT_LIMIT] as const : ["windowStart", "count", HOURLY_CAPTURE_LIMIT] as const;
    const count = quota.get(windowField) === windowStart ? Number(quota.get(countField) ?? 0) : 0;
    if (count >= limit) throw new HttpsError("resource-exhausted", "Capture limit reached. Please try again next hour.");
    transaction.set(quotaRef, { [windowField]: windowStart, [countField]: count + 1 }, { merge: true });
    const processing: CaptureBookmarkResponse = { status: "processing", captureId };
    transaction.set(captureRef, {
      schemaVersion: 2, ownerId: uid, requestId: captureId, surface: request.surface, run,
      status: "processing", response: processing, raw, createdAt: existing.get("createdAt") ?? now, updatedAt: now,
    });
    // A failed capture gets a new job document, because only a new document starts the worker.
    const jobId = createHash("sha256").update(run ? `${uid}:${captureId}:${run}` : `${uid}:${captureId}`).digest("hex");
    transaction.set(db.doc(`captureJobs/${jobId}`), {
      schemaVersion: 2, uid, captureId, request, origin, state: "queued", createdAt: now, updatedAt: now,
    });
    return processing;
  });
  onQueued?.(uid);
  void Promise.all([
    incrementMetric("capture.v2.ack").catch(() => undefined),
    incrementMetric(`capture.v2.surface.${request.surface}`).catch(() => undefined),
  ]);
  return response;
}
