import express, { type Express } from "express";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

export interface StandaloneOptions {
  /** Keeps the host alive until the work is done, although the answer was already sent. */
  runInBackground: (work: Promise<unknown>) => void;
  /** Waits between tries of a capture. */
  retryDelaysMs?: number[];
}

/** What the website and the app call. Sharing and admin functions rely on database events, so they stay on Firebase. */
const SERVED = [
  "captureBookmark", "captureShare", "confirmCandidate", "retryExtraction", "searchTitles", "selectResolutionCandidate",
  "enrich", "tmdbProxy", "refreshWatchAvailability", "reportClientError",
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
  const functions = await import("./index.js") as unknown as Record<string, (request: unknown, response: unknown) => unknown>;
  const { runCaptureJob } = await import("./capture/captureBookmark.js");
  const { setCaptureStarter } = await import("./capture/enqueue.js");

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
  setCaptureStarter((uid) => runInBackground(runWaitingCaptures(uid).catch((error: unknown) => {
    console.error("[standalone] capture failed", error instanceof Error ? error.name : "unknown");
  })));

  const app = express();
  app.disable("x-powered-by");
  app.get("/", (_request, response) => {
    response.json({ ok: true, tmdb: Boolean(process.env.TMDB_API_KEY), youtube: Boolean(process.env.YOUTUBE_API_KEY), pictures: Boolean(process.env.GEMINI_API_KEY) });
  });
  app.use(express.json({ limit: "1mb" }));
  for (const name of SERVED) app.all(`/${name}`, (request, response) => { void functions[name](request, response); });
  return app;
}
