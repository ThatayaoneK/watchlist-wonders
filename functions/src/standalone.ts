import express, { type Express } from "express";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type DocumentReference } from "firebase-admin/firestore";

export interface StandaloneOptions {
  /** Keeps the host alive until the work is done, although the answer was already sent. */
  runInBackground: (work: Promise<unknown>) => void;
  /** Waits between tries of a capture. */
  retryDelaysMs?: number[];
}

/** What the website and the app call. Public sharing and admin functions rely on database events, so they stay on Firebase. */
const SERVED = [
  "captureBookmark", "captureShare", "confirmCandidate", "retryExtraction", "searchTitles", "selectResolutionCandidate", "readPost", "reviewPost",
  "enrich", "tmdbProxy", "refreshWatchAvailability", "reportClientError", "deleteAccount", "profilePicture",
  "getSocialStatus", "createSocialLinkCode", "disconnectSocialAccount",
  // These exist only when a social account is set up.
  "startSocialConnection", "socialOAuthCallback", "metaWebhook", "tiktokWebhook",
] as const;

/**
 * Serves the callable functions outside Firebase, with the same protocol, sign-in check and code.
 * Used while the Firebase project has no billing account, because Google then refuses to run functions.
 */
export async function createStandaloneApp({ runInBackground, retryDelaysMs = [2_000, 6_000] }: StandaloneOptions): Promise<Express> {
  if (!getApps().length) {
    const key = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (key) {
      const account = JSON.parse(key) as { project_id: string; client_email: string; private_key: string };
      process.env.GCLOUD_PROJECT ??= account.project_id;
      initializeApp({ projectId: account.project_id, credential: cert({ projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key }) });
    } else initializeApp({ projectId: process.env.GCLOUD_PROJECT });
  }
  const functions = await import("./index.js") as unknown as Record<string, ((request: unknown, response: unknown) => unknown) | undefined>;
  const { runCaptureJob } = await import("./capture/captureBookmark.js");
  const { setCaptureStarter } = await import("./capture/enqueue.js");
  const { processStoredEvent, setEventStarter } = await import("./social/process.js");
  const { platformEnabled, socialConfig, socialEnabled } = await import("./social/config.js");
  const { refreshConnections } = await import("./social/connect.js");
  const report = (what: string) => (error: unknown) => console.error(`[standalone] ${what} failed`, error instanceof Error ? error.name : "unknown");

  /** Also picks up earlier captures of this person that were cut off. */
  async function runWaitingCaptures(uid: string): Promise<void> {
    for (const delay of [0, ...retryDelaysMs]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const jobs = getFirestore().collection("captureJobs").where("uid", "==", uid);
      const waiting = (await Promise.all(["queued", "processing"].map((state) => jobs.where("state", "==", state).limit(20).get()))).flatMap((page) => page.docs);
      if (!waiting.length) return;
      const results = await Promise.allSettled(waiting.map((job) => runCaptureJob(job.ref)));
      if (results.every((result) => result.status === "fulfilled")) return;
    }
  }
  const captures = new Set<Promise<void>>();
  setCaptureStarter((uid) => {
    const work: Promise<void> = runWaitingCaptures(uid).catch(report("capture")).finally(() => captures.delete(work));
    captures.add(work);
    runInBackground(work);
  });

  /** Handles new messages, and any earlier one that was cut off, then waits for the captures they started. */
  async function runEvents(created: DocumentReference[]): Promise<void> {
    const handle = async (ref: DocumentReference) => {
      for (const delay of [0, ...retryDelaysMs]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        try { await processStoredEvent(ref); return; } catch (error) { report("social event")(error); }
      }
    };
    await Promise.all(created.map(handle));
    const age = (time: number) => Date.now() - time;
    const waiting = await getFirestore().collection("socialEvents").where("status", "==", "received").limit(20).get();
    await Promise.all(waiting.docs.filter((item) => age(item.createTime.toMillis()) > 120_000 && age(item.createTime.toMillis()) < 3_600_000).map((item) => handle(item.ref)));
    await Promise.all(captures);
  }
  setEventStarter((refs) => runInBackground(runEvents(refs).catch(report("social events"))));

  const app = express();
  app.disable("x-powered-by");
  app.get("/", (_request, response) => {
    response.json({ ok: true, tmdb: Boolean(process.env.TMDB_API_KEY), youtube: Boolean(process.env.YOUTUBE_API_KEY), pictures: Boolean(process.env.GEMINI_API_KEY), instagram: platformEnabled("instagram"), tiktok: platformEnabled("tiktok") });
  });
  // The host calls this once a day. It needs no key: it only renews a sign-in that is about to end.
  app.get("/keepSocialConnected", async (_request, response) => {
    if (socialEnabled) await refreshConnections(socialConfig()).catch(report("social sign-in renewal"));
    response.json({ ok: true });
  });
  // Webhook signatures are made over the exact bytes.
  app.use(express.json({ limit: "1mb", verify: (request, _response, bytes) => { (request as { rawBody?: Buffer }).rawBody = bytes; } }));
  for (const name of SERVED) {
    const serve = functions[name];
    if (serve) app.all(`/${name}`, (request, response) => { void serve(request, response); });
  }
  return app;
}
