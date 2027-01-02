import { randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it } from "vitest";
import type { CaptureBookmarkRequest } from "@watchmarks/shared";
import { finishCapture, runCaptureJob, type Extract } from "../../src/capture/captureBookmark";
import { enqueueCapture } from "../../src/capture/enqueue";
import { applyTitle, rejectTitles, retryBookmark } from "../../src/capture/resolveTitle";
import type { Extraction } from "../../src/extraction";

process.env.GCLOUD_PROJECT ??= "demo-watchmarks";
if (!getApps().length) initializeApp({ projectId: "demo-watchmarks" });
const db = getFirestore();
let uid = "";
beforeEach(() => { uid = `user-${randomUUID()}`; });

const title = (tmdbId: number, name = `Title ${tmdbId}`, score = 0.95) => ({
  tmdbId, mediaType: "movie" as const, title: name, originalTitle: null, alternativeTitles: [], year: 2016, description: null,
  posterUrl: null, backdropUrl: null, voteAverage: null, voteCount: 0, popularity: 1, score,
  breakdown: { title: 1, year: 1, type: 1, overview: 1, total: score }, details: null, episode: null,
});
const extraction = (url: string | null, status: Extraction["status"], candidates: ReturnType<typeof title>[] = []): Extraction => ({
  source: {
    platform: "generic", kind: "video", url: url ?? "", canonicalUrl: url, externalId: null, title: "Source title", author: "Someone",
    description: null, thumbnailUrl: null, durationSeconds: null, publishedAt: null,
  },
  status, candidates, confidence: candidates[0]?.score ?? 0, incomplete: false,
}) as Extraction;
const returns = (status: Extraction["status"], candidates: ReturnType<typeof title>[] = []): Extract =>
  async (input) => extraction(input.url ?? null, status, candidates);

const share = (url: string, extra: Partial<CaptureBookmarkRequest> = {}): CaptureBookmarkRequest => ({
  requestId: randomUUID(), url, surface: "android_share", clientCapturedAt: "2026-12-29T08:00:00.000Z", ...extra,
});
const job = (request: CaptureBookmarkRequest) => ({ schemaVersion: 2 as const, uid, captureId: request.requestId, request, origin: null, state: "queued" as const });
const bookmarks = async () => (await db.collection(`users/${uid}/bookmarks`).get()).docs;
const jobs = async () => (await db.collection("captureJobs").where("uid", "==", uid).get()).docs;

describe("capture engine against Firestore", () => {
  it("accepts the same request many times at once and creates one job and one bookmark", async () => {
    const request = share("https://example.com/a");
    const answers = await Promise.all(Array.from({ length: 5 }, () => enqueueCapture(uid, request)));
    expect(new Set(answers.map((answer) => answer.status))).toEqual(new Set(["processing"]));
    const queued = await jobs();
    expect(queued).toHaveLength(1);
    expect(await runCaptureJob(queued[0].ref, returns("matched", [title(1)]))).toMatchObject({ status: "saved" });
    expect(await runCaptureJob(queued[0].ref, returns("matched", [title(1)]))).toBeNull();
    expect(await bookmarks()).toHaveLength(1);
    expect(await enqueueCapture(uid, request)).toMatchObject({ status: "saved", captureId: request.requestId });
  });

  it("keeps one bookmark when different links to one title finish together", async () => {
    const urls = ["https://youtu.be/abcdefghijk", "https://tiktok.com/@a/video/123456", "https://example.com/b", "https://www.youtube.com/watch?v=abcdefghijk&utm_source=x"];
    const results = await Promise.all(urls.map((url) => finishCapture(job(share(url)), returns("matched", [title(7)]))));
    expect(results.map((result) => result.status).sort()).toEqual(["duplicate", "duplicate", "duplicate", "saved"]);
    expect(await bookmarks()).toHaveLength(1);
  });

  it("keeps a title as typed when the person found none right, also next to a saved title with that name", async () => {
    const typed = (extra: Partial<CaptureBookmarkRequest> = {}): CaptureBookmarkRequest => ({
      requestId: randomUUID(), surface: "manual", clientCapturedAt: "2026-12-29T08:00:00.000Z", sharedText: "Dune", titleOverride: "Dune", ...extra,
    });
    await finishCapture(job(typed()), returns("matched", [title(1)]));
    const never: Extract = async () => { throw new Error("It was looked up"); };
    const saved = await finishCapture(job(typed({ asTyped: true })), never);
    expect(saved).toMatchObject({ status: "saved" });
    expect(await bookmarks()).toHaveLength(2);
    const item = (await bookmarks()).find((entry) => entry.id === (saved as { bookmarkId: string }).bookmarkId)!.data();
    expect(item).toMatchObject({ media: { title: "Dune" }, resolution: { status: "unresolved", selectedBy: "manual" } });
    expect(await finishCapture(job(typed({ asTyped: true })), never)).toMatchObject({ status: "duplicate" });
    expect(await bookmarks()).toHaveLength(2);
  });

  it("treats equivalent links as one even when nothing could be identified", async () => {
    const first = await finishCapture(job(share("https://www.instagram.com/reel/AbC123/?igsh=1")), returns("unresolved"));
    const second = await finishCapture(job(share("https://instagram.com/p/AbC123")), returns("unresolved"));
    expect(first.status).toBe("unresolved");
    expect(second).toMatchObject({ status: "duplicate", bookmarkId: (first as { bookmarkId: string }).bookmarkId });
  });

  it("does not share bookmarks or identity between users", async () => {
    await finishCapture(job(share("https://example.com/c")), returns("matched", [title(3)]));
    const other = `other-${randomUUID()}`;
    const result = await finishCapture({ ...job(share("https://example.com/c")), uid: other }, returns("matched", [title(3)]));
    expect(result.status).toBe("saved");
    expect((await db.collection(`users/${other}/bookmarks`).get()).docs[0].get("ownerId")).toBe(other);
  });

  it("adds a duplicate to the collections that were chosen for it", async () => {
    await finishCapture(job(share("https://example.com/d", { collectionIds: ["one"] })), returns("unresolved"));
    await finishCapture(job(share("https://example.com/d", { collectionIds: ["two"] })), returns("unresolved"));
    expect((await bookmarks())[0].get("library.collectionIds")).toEqual(["one", "two"]);
  });

  it("retries after a failure and finishes under a new run once attempts are used up", async () => {
    const request = share("https://example.com/e");
    await enqueueCapture(uid, request);
    const [queued] = await jobs();
    const broken: Extract = async () => { throw new Error("network"); };
    for (let attempt = 0; attempt < 5; attempt += 1) await expect(runCaptureJob(queued.ref, broken)).rejects.toThrow("network");
    expect(await runCaptureJob(queued.ref, broken)).toBeNull();
    const capture = db.doc(`users/${uid}/captures/${request.requestId}`);
    expect((await capture.get()).get("status")).toBe("failed");
    expect(await enqueueCapture(uid, request)).toMatchObject({ status: "processing" });
    const again = (await jobs()).find((doc) => doc.id !== queued.id)!;
    expect(await runCaptureJob(again.ref, returns("unresolved"))).toMatchObject({ status: "unresolved" });
    expect(await bookmarks()).toHaveLength(1);
  });

  it("waits for the title database at first, then saves the link anyway", async () => {
    const down: Extract = async (input) => ({ ...extraction(input.url ?? null, "unresolved"), incomplete: true });
    await enqueueCapture(uid, share("https://example.com/f"));
    const [queued] = await jobs();
    await expect(runCaptureJob(queued.ref, down)).rejects.toThrow("Title database unavailable");
    await expect(runCaptureJob(queued.ref, down)).rejects.toThrow("Title database unavailable");
    expect(await runCaptureJob(queued.ref, down)).toMatchObject({ status: "unresolved" });
  });
});

describe("choosing and correcting a title", () => {
  const picked = (tmdbId: number) => ({ tmdbId, title: `Title ${tmdbId}`, mediaType: "movie" as const, contentType: "movie" as const });

  it("confirms a suggestion, keeps the source link and never lets a retry change it", async () => {
    const result = await finishCapture(job(share("https://example.com/g")), returns("needs_selection", [title(10, "A", 0.8), title(11, "B", 0.7)]));
    expect(result.status).toBe("needs_selection");
    const id = (result as { bookmarkId: string }).bookmarkId;
    await applyTitle(uid, id, picked(11));
    expect(await retryBookmark(uid, id, returns("matched", [title(99)]))).toMatchObject({ status: "confirmed" });
    const [saved] = await bookmarks();
    expect(saved.get("media.title")).toBe("Title 11");
    expect(saved.get("source.originalUrl")).toBe("https://example.com/g");
    expect(saved.get("resolution.selectedBy")).toBe("user");
  });

  it("folds an untouched save into the title that is already in the library", async () => {
    const first = await finishCapture(job(share("https://example.com/h")), returns("matched", [title(20)])) as { bookmarkId: string };
    const second = await finishCapture(job(share("https://example.com/i", { collectionIds: ["c1"] })), returns("needs_selection", [title(20, "X", 0.8)])) as { bookmarkId: string };
    expect(await applyTitle(uid, second.bookmarkId, picked(20))).toEqual({ status: "duplicate", bookmarkId: first.bookmarkId });
    const [only, ...rest] = await bookmarks();
    expect(rest).toHaveLength(0);
    expect(only.get("library.collectionIds")).toEqual(["c1"]);
    expect(await finishCapture(job(share("https://example.com/i")), returns("unresolved"))).toMatchObject({ status: "duplicate" });
  });

  it("never deletes a save that has the person's own notes", async () => {
    await finishCapture(job(share("https://example.com/j")), returns("matched", [title(30)]));
    const second = await finishCapture(job(share("https://example.com/k")), returns("needs_selection", [title(30, "X", 0.8)])) as { bookmarkId: string };
    await db.doc(`users/${uid}/bookmarks/${second.bookmarkId}`).update({ "library.notes": "mine" });
    expect(await applyTitle(uid, second.bookmarkId, picked(30))).toMatchObject({ status: "saved" });
    expect(await bookmarks()).toHaveLength(2);
  });

  it("restores the source details when every title is rejected, and frees the title", async () => {
    const first = await finishCapture(job(share("https://example.com/l")), returns("matched", [title(40)])) as { bookmarkId: string };
    await rejectTitles(uid, first.bookmarkId);
    const saved = (await bookmarks())[0];
    expect(saved.get("media.title")).toBe("Source title");
    expect(saved.get("resolution")).toMatchObject({ status: "unresolved", provider: null, externalId: null, selectedBy: "manual" });
    const next = await finishCapture(job(share("https://example.com/m")), returns("matched", [title(40)]));
    // The first bookmark's id was derived from the title, so the new save must still get its own item.
    expect(next.status).toBe("saved");
    expect(await bookmarks()).toHaveLength(2);
  });

  it("keeps a found title on retry, and offers several possible titles for review", async () => {
    const { bookmarkId } = await finishCapture(job(share("https://example.com/k")), returns("matched", [title(60)])) as { bookmarkId: string };
    expect(await retryBookmark(uid, bookmarkId, returns("unresolved"))).toMatchObject({ status: "matched" });
    const review = await retryBookmark(uid, bookmarkId, returns("needs_selection", [title(61, "A", 0.8), title(62, "B", 0.7)]));
    expect(review).toMatchObject({ status: "needs_selection" });
    expect(review.candidates.map((item) => item.tmdbId)).toEqual([61, 62]);
    const [saved] = await bookmarks();
    expect(saved.get("media.title")).toBe("Title 60");
    expect(saved.get("resolution.status")).toBe("matched");
    expect(saved.get("resolution.candidates")).toHaveLength(2);
  });

  it("identifies an unresolved save on retry without losing earlier details", async () => {
    const first = await finishCapture(job(share("https://example.com/n")), returns("unresolved")) as { bookmarkId: string };
    const blank: Extract = async (input) => {
      const value = extraction(input.url ?? null, "matched", [title(50)]);
      return { ...value, source: { ...value.source, title: null, author: null } };
    };
    expect(await retryBookmark(uid, first.bookmarkId, blank)).toMatchObject({ status: "matched" });
    const [saved] = await bookmarks();
    expect(saved.get("media.title")).toBe("Title 50");
    expect(saved.get("source.author")).toBe("Someone");
  });

  it("finds the title of a saved link in a picture, and keeps where it came from", async () => {
    const url = "https://www.tiktok.com/@a/video/7300000000000000001";
    const { bookmarkId } = await finishCapture(job(share(url)), returns("unresolved")) as { bookmarkId: string };
    const before = (await bookmarks())[0].get("source");
    const image = { mimeType: "image/jpeg" as const, data: "/9j/AAAA" };
    const looked: unknown[] = [];
    const look = (answer: Extract): Extract => async (input) => { looked.push(input); return answer(input); };

    const offer = await retryBookmark(uid, bookmarkId, look(returns("needs_selection", [title(70, "A", 0.7), title(71, "B", 0.7)])), undefined, image);
    expect(offer).toMatchObject({ status: "needs_selection" });
    // A second picture that shows nothing takes no offered title away.
    expect(await retryBookmark(uid, bookmarkId, look(returns("unresolved")), undefined, image)).toEqual({ status: "unresolved", candidates: [] });
    expect((await bookmarks())[0].get("resolution.candidates")).toHaveLength(2);

    expect(await retryBookmark(uid, bookmarkId, look(returns("matched", [title(72)])), undefined, image)).toMatchObject({ status: "matched" });
    const [saved] = await bookmarks();
    expect(saved.get("media.title")).toBe("Title 72");
    expect(saved.get("source")).toEqual({ ...before, canonicalUrl: "https://www.themoviedb.org/movie/72" });
    expect(looked).toEqual([{ image }, { image }, { image }]);
    expect(JSON.stringify(saved.data())).not.toContain(image.data);
  });

  it("leaves an item alone that was kept as a link while the search was still going", async () => {
    const { bookmarkId } = await finishCapture(job(share("https://example.com/q")), returns("unresolved")) as { bookmarkId: string };
    const slow: Extract = async (input) => { await rejectTitles(uid, bookmarkId); return returns("matched", [title(80)])(input); };
    expect(await retryBookmark(uid, bookmarkId, slow)).toEqual({ status: "unresolved", candidates: [] });
    expect((await bookmarks())[0].get("resolution")).toMatchObject({ status: "unresolved", selectedBy: "manual" });
    // Asking again later is a new wish.
    expect(await retryBookmark(uid, bookmarkId, returns("matched", [title(80)]))).toMatchObject({ status: "matched" });
  });

  it("asks to try again when the picture can't be looked at, and leaves the save as it was", async () => {
    const { bookmarkId } = await finishCapture(job(share("https://example.com/p")), returns("unresolved")) as { bookmarkId: string };
    const before = (await bookmarks())[0].data();
    const busy: Extract = async () => ({ ...extraction(null, "unresolved"), incomplete: true });
    await expect(retryBookmark(uid, bookmarkId, busy, undefined, { mimeType: "image/jpeg", data: "/9j/AAAA" })).rejects.toMatchObject({ code: "unavailable" });
    expect((await bookmarks())[0].data()).toEqual(before);
  });
});
