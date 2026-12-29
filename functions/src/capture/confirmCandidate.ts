import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { ConfirmCaptureCandidateRequestSchema } from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";
import { tmdbApiKey } from "../enrich";
import { applyTitle, loadTitle } from "./resolveTitle";
import { parseCandidates } from "./bookmarkFields";

export const confirmCandidate = onCall(
  { timeoutSeconds: 30, memory: "256MiB", cors: true, secrets: [tmdbApiKey] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = ConfirmCaptureCandidateRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid candidate confirmation.");
    const uid = request.auth.uid;
    const { captureId, candidate } = parsed.data;
    const capture = await getFirestore().doc(`users/${uid}/captures/${captureId}`).get();
    if (!capture.exists) throw new HttpsError("not-found", "Capture not found.");
    const response = capture.get("response") as Record<string, unknown> | undefined;
    const bookmarkId = typeof response?.bookmarkId === "string" ? response.bookmarkId : null;
    if (!bookmarkId) throw new HttpsError("failed-precondition", "Capture has no bookmark to confirm.");
    // A repeated tap after a lost connection gets the same answer.
    if (response?.status === "saved") return { status: "saved" as const, captureId, bookmarkId };
    const offered = parseCandidates(response?.candidates).find((item) => item.tmdbId === candidate.tmdbId && item.mediaType === candidate.mediaType);
    if (!offered) throw new HttpsError("failed-precondition", "Candidate was not offered for this capture.");
    const result = await applyTitle(uid, bookmarkId, await loadTitle(offered));
    await incrementMetric("capture.v2.candidate_confirmed").catch(() => undefined);
    return { ...result, captureId };
  },
);
