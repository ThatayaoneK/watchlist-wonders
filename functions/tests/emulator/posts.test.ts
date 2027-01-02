import { randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it } from "vitest";
import { parseSourcePost, type CaptureBookmarkRequest, type SourcePost } from "@watchmarks/shared";
import { finishCapture, runCaptureJob, type Extract } from "../../src/capture/captureBookmark";
import { enqueueCapture } from "../../src/capture/enqueue";
import { applyTitle, retryBookmark } from "../../src/capture/resolveTitle";
import { extractContent, type ExtractionDeps } from "../../src/extraction";
import { fakeWeb } from "../../src/extraction/fakeWeb";
import { createTmdbClient } from "../../src/extraction/tmdb";
import { readPost, reviewPost } from "../../src/posts/review";

process.env.GCLOUD_PROJECT ??= "demo-watchmarks";
if (!getApps().length) initializeApp({ projectId: "demo-watchmarks" });
const db = getFirestore();
let uid = "";
beforeEach(() => { uid = `user-${randomUUID()}`; });

/** The model's answers. Everything after it runs for real: lists, title database client, Firestore. */
const reply = (titles: object[]) => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ titles }) }] } }] } });
const series = (title: string, extra: object = {}) => ({ mention: title, title, originalTitle: null, year: null, type: "series", season: null, episode: null, certainty: "certain", seenIn: "caption", main: true, ...extra });
const movie = (title: string, extra: object = {}) => series(title, { type: "movie", ...extra });
const world = (titles: object[] | "busy", { tmdbDown = false, pages = {} as Record<string, string | object | number>, youtubeApiKey = null as string | null } = {}): ExtractionDeps => ({
  fetcher: fakeWeb(pages, { tmdbDown }).fetcher, tmdbApiKey: "k", youtubeApiKey,
  recognise: { ask: async () => (titles === "busy" ? { status: 503, body: null } : reply(titles)), loadPicture: async () => null },
});
const reads = (deps: ExtractionDeps): Extract => (input) => extractContent(input, deps);
const client = createTmdbClient(fakeWeb({}).fetcher, "k");

let posts = 0;
const reel = () => `https://www.instagram.com/reel/Test${(posts += 1)}x${randomUUID().slice(0, 6)}/`;
const share = (url: string | undefined, text?: string, extra: Partial<CaptureBookmarkRequest> = {}): CaptureBookmarkRequest => ({
  requestId: randomUUID(), ...(url ? { url } : {}), ...(text ? { sharedText: text } : {}), surface: "android_share", clientCapturedAt: "2027-01-02T08:00:00.000Z", ...extra,
});
const capture = (request: CaptureBookmarkRequest, deps: ExtractionDeps) =>
  finishCapture({ schemaVersion: 2, uid, captureId: request.requestId, request, origin: null, state: "queued" }, reads(deps));
const post = async (id: string): Promise<SourcePost> => parseSourcePost(id, (await db.doc(`users/${uid}/captures/${id}`).get()).data()!)!;
const onlyPost = async () => { const found = (await db.collection(`users/${uid}/captures`).where("record", "==", "post").get()).docs; expect(found).toHaveLength(1); return post(found[0].id); };
const bookmarks = async () => (await db.collection(`users/${uid}/bookmarks`).get()).docs;
const FIVE = ["Prison Break", "Dark", "Severance", "The Last of Us", "Breaking Bad"];
const caption = `5 series to watch 🔥\n\n${FIVE.map((name, index) => `${index + 1}. ${name}`).join("\n")}\n\n#series`;
const ids = (value: SourcePost, ...titles: string[]) => titles.map((name) => value.titles.find((title) => title.title === name)!.id);
const shareFive = async (url = reel()) => {
  const result = await capture(share(url, caption), world(FIVE.map((name) => series(name))));
  return { url, result, post: await onlyPost() };
};

describe("one post with several titles", () => {
  it("1: saves five series from one post as five items that lead back to it", async () => {
    const { result, url, post: list } = await shareFive();
    expect(result).toMatchObject({ status: "needs_review", postId: list.id, titleCount: 5 });
    expect(await bookmarks()).toHaveLength(0);
    expect(list).toMatchObject({ caption, review: "open", platform: "instagram", extraction: { status: "completed", error: null } });
    expect(list.url).toBe(url);
    expect(list.titles.every((title) => title.certain && title.match?.mediaType === "tv")).toBe(true);

    expect(await reviewPost(uid, { postId: list.id, action: "save", titleIds: list.titles.map((title) => title.id) }, client)).toEqual({ ok: true, saved: 5, already: 0 });
    const saved = await bookmarks();
    expect(saved.map((item) => item.get("media.title")).sort()).toEqual([...FIVE].sort());
    expect(saved.every((item) => item.get("source.originalUrl") === url && item.get("ownerId") === uid)).toBe(true);
    const after = await post(list.id);
    expect(after.review).toBe("done");
    expect(new Set(after.bookmarkIds)).toEqual(new Set(saved.map((item) => item.id)));
  });

  it("2 and 3: keeps movies and series apart, and saves only what was chosen", async () => {
    await capture(share(reel(), "1. Interstellar\n2. Dark\n3. Parasite"), world([movie("Interstellar"), series("Dark"), movie("Parasite")]));
    const list = await onlyPost();
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: ids(list, "Interstellar", "Dark") }, client);
    expect((await bookmarks()).map((item) => [item.get("media.title"), item.get("media.type")]).sort()).toEqual([["Dark", "series"], ["Interstellar", "movie"]]);
    expect((await post(list.id)).titles.find((title) => title.title === "Parasite")?.status).toBe("pending");
  });

  it("4: keeps a post without titles, with its words", async () => {
    const words = "What a weekend with friends ❤️ The sea was cold";
    const result = await capture(share(reel(), words), world([]));
    expect(result.status).toBe("unresolved");
    expect(await onlyPost()).toMatchObject({ caption: words, titles: [], review: "done", extraction: { status: "completed" }, bookmarkIds: [(result as { bookmarkId: string }).bookmarkId] });
  });

  it("5: corrects a misspelling and keeps the words of the post", async () => {
    await capture(share(reel(), "1. Interstelar\n2. Prision Break"), world([movie("Interstellar", { mention: "Interstelar" }), series("Prison Break", { mention: "Prision Break" })]));
    expect((await onlyPost()).titles.map((title) => [title.mention, title.match?.title])).toEqual([["Interstelar", "Interstellar"], ["Prision Break", "Prison Break"]]);
  });

  it("6: asks which of two titles with one name it is, and takes the answer", async () => {
    await capture(share(reel(), "1. Dune\n2. Dark"), world([movie("Dune"), series("Dark")]));
    const list = await onlyPost();
    const dune = list.titles.find((title) => title.title === "Dune")!;
    expect(dune.certain).toBe(false);
    expect([dune.match, dune.options[0]].map((item) => item?.releaseYear).sort()).toEqual([1984, 2021]);
    await reviewPost(uid, { postId: list.id, action: "match", titleId: dune.id, choice: { tmdbId: 841, mediaType: "movie" } }, client);
    const changed = (await post(list.id)).titles.find((title) => title.id === dune.id)!;
    expect(changed).toMatchObject({ certain: true, releaseYear: 1984, mention: "Dune" });
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: [dune.id] }, client);
    expect((await bookmarks())[0].get("media.releaseYear")).toBe(1984);
  });

  it("7: links a title that is in the library already and changes nothing on it", async () => {
    const first = await capture(share("https://example.com/dark", "Dark (2017)"), world([series("Dark", { year: 2017 })])) as { bookmarkId: string };
    await db.doc(`users/${uid}/bookmarks/${first.bookmarkId}`).update({ "library.notes": "with Sam", "library.collectionIds": ["c1"] });
    const before = (await db.doc(`users/${uid}/bookmarks/${first.bookmarkId}`).get()).data();
    const result = await capture(share(reel(), caption), world(FIVE.map((name) => series(name))));
    const list = await post((result as { postId: string }).postId);
    expect(result).toMatchObject({ status: "needs_review", titleCount: 4 });
    expect(list.titles.find((title) => title.title === "Dark")).toMatchObject({ status: "saved", bookmarkId: first.bookmarkId });
    expect(await reviewPost(uid, { postId: list.id, action: "save", titleIds: list.titles.map((title) => title.id) }, client)).toMatchObject({ saved: 4 });
    expect((await db.doc(`users/${uid}/bookmarks/${first.bookmarkId}`).get()).data()).toEqual(before);
    expect(await bookmarks()).toHaveLength(5);
  });

  it("8: lets two posts lead to one item, also when both are saved at once", async () => {
    const [a, b] = await Promise.all([reel(), reel()].map((url) => capture(share(url, "1. Dark\n2. Severance"), world([series("Dark"), series("Severance")]))));
    const lists = await Promise.all([a, b].map((item) => post((item as { postId: string }).postId)));
    const answers = await Promise.all(lists.map((list) => reviewPost(uid, { postId: list.id, action: "save", titleIds: list.titles.map((title) => title.id) }, client)));
    expect(answers.map((item) => item.saved).sort()).toEqual([0, 2]);
    expect(answers.map((item) => item.already).sort()).toEqual([0, 2]);
    expect(await bookmarks()).toHaveLength(2);
    const [first, second] = await Promise.all(lists.map((list) => post(list.id)));
    expect(new Set(first.bookmarkIds)).toEqual(new Set(second.bookmarkIds));
  });

  it("9: says that no caption could be read, and reads a pasted one", async () => {
    const result = await capture(share(reel()), world([])) as { bookmarkId: string; postId: string };
    const empty = await post(result.postId);
    expect(empty).toMatchObject({ caption: null, extraction: { status: "failed", error: "no_text" } });
    expect(await readPost(uid, { postId: empty.id, method: "caption", text: caption }, world(FIVE.map((name) => series(name))))).toMatchObject({ status: "completed", added: 5 });
    const list = await post(empty.id);
    expect(list).toMatchObject({ caption, review: "open" });
    // The link was kept as an item until its titles were known.
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: ids(list, "Dark", "Severance") }, client);
    expect((await bookmarks()).map((item) => item.get("media.title")).sort()).toEqual(["Dark", "Severance"]);
  });

  it("keeps the link's own item when the person wrote something on it", async () => {
    const result = await capture(share(reel()), world([])) as { bookmarkId: string; postId: string };
    await db.doc(`users/${uid}/bookmarks/${result.bookmarkId}`).update({ "library.notes": "ask Sam" });
    await readPost(uid, { postId: result.postId, method: "caption", text: caption }, world(FIVE.map((name) => series(name))));
    await reviewPost(uid, { postId: result.postId, action: "save", titleIds: ids(await post(result.postId), "Dark") }, client);
    expect(await bookmarks()).toHaveLength(2);
  });

  it("10: adds titles from pasted comments, marked as such", async () => {
    const { postId } = await capture(share(reel(), "Guess the show 👀 answers in the comments"), world([])) as { postId: string };
    const comments = "@sam: that's Severance\n@lee: no, Dark";
    expect(await readPost(uid, { postId, method: "comment", text: comments }, world([series("Severance"), series("Dark")]))).toMatchObject({ added: 2 });
    const list = await post(postId);
    expect(list).toMatchObject({ comments, caption: "Guess the show 👀 answers in the comments", review: "open" });
    expect(list.titles.map((title) => title.method)).toEqual(["comment", "comment"]);
  });

  it("11: never pretends to have read comments it can't read", async () => {
    const { postId } = await capture(share(reel(), "Guess the show 👀"), world([])) as { postId: string };
    await expect(readPost(uid, { postId, method: "comment" }, world([series("Dark")]))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(await post(postId)).toMatchObject({ comments: null, titles: [], commentsReadable: false });
  });

  it("12: keeps the words when reading fails, and a second try finds the titles", async () => {
    const { postId } = await capture(share(reel()), world([])) as { postId: string };
    expect(await readPost(uid, { postId, method: "caption", text: caption }, world(FIVE.map((name) => series(name)), { tmdbDown: true }))).toMatchObject({ status: "failed", error: "title_database", added: 0 });
    expect(await post(postId)).toMatchObject({ caption, titles: [], extraction: { status: "failed", error: "title_database" } });
    const again = await readPost(uid, { postId }, world(FIVE.map((name) => series(name))));
    expect(again).toMatchObject({ status: "completed", error: null, added: 5 });
    expect((await post(postId)).caption).toBe(caption);
    // Doing it once more adds nothing.
    expect(await readPost(uid, { postId }, world(FIVE.map((name) => series(name))))).toMatchObject({ added: 0 });
  });
});

describe("changing the list", () => {
  it("adds, removes, brings back and closes, and keeps every word", async () => {
    const { post: list } = await shareFive();
    const [dark] = ids(list, "Dark");
    await reviewPost(uid, { postId: list.id, action: "reject", titleId: dark });
    expect((await post(list.id)).titles.find((title) => title.id === dark)?.status).toBe("rejected");
    const added = await reviewPost(uid, { postId: list.id, action: "add", choice: { tmdbId: 496243, mediaType: "movie" } }, client);
    expect((await post(list.id)).titles.find((title) => title.id === added.titleId)).toMatchObject({ method: "manual", title: "Parasite", status: "pending" });
    await reviewPost(uid, { postId: list.id, action: "restore", titleId: dark });
    await reviewPost(uid, { postId: list.id, action: "close" });
    expect(await post(list.id)).toMatchObject({ review: "done", caption });
    expect(await bookmarks()).toHaveLength(0);
  });

  it("joins a corrected title with the same title elsewhere in the list", async () => {
    const { post: list } = await shareFive();
    const [dark, severance] = ids(list, "Dark", "Severance");
    expect(await reviewPost(uid, { postId: list.id, action: "match", titleId: dark, choice: { tmdbId: 95396, mediaType: "tv" } }, client)).toMatchObject({ titleId: severance });
    expect((await post(list.id)).titles).toHaveLength(4);
  });

  it("saves the same choice twice without a second item", async () => {
    const { post: list } = await shareFive();
    const save = () => reviewPost(uid, { postId: list.id, action: "save", titleIds: ids(list, "Dark", "Severance") }, client);
    await Promise.all([save(), save()]);
    expect(await save()).toEqual({ ok: true, saved: 0, already: 0 });
    expect(await bookmarks()).toHaveLength(2);
  });

  it("keeps the post when a saved item is deleted, and can save it again", async () => {
    const { post: list } = await shareFive();
    const [dark] = ids(list, "Dark");
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: [dark] }, client);
    await (await bookmarks())[0].ref.delete();
    expect((await post(list.id)).caption).toBe(caption);
    expect(await reviewPost(uid, { postId: list.id, action: "save", titleIds: [dark] }, client)).toMatchObject({ saved: 1 });
    expect(await bookmarks()).toHaveLength(1);
  });

  it("keeps the saved items when the post is deleted", async () => {
    const { post: list } = await shareFive();
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: ids(list, "Dark") }, client);
    await reviewPost(uid, { postId: list.id, action: "delete" });
    expect((await db.doc(`users/${uid}/captures/${list.id}`).get()).exists).toBe(false);
    expect(await bookmarks()).toHaveLength(1);
  });

  it("does not open another person's post", async () => {
    const { post: list } = await shareFive();
    await expect(reviewPost("someone-else", { postId: list.id, action: "close" })).rejects.toMatchObject({ code: "not-found" });
    await expect(readPost("someone-else", { postId: list.id }, world([]))).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("beside what was there before", () => {
  it("opens the same list again, with what was chosen", async () => {
    const { url, post: list } = await shareFive();
    await reviewPost(uid, { postId: list.id, action: "save", titleIds: ids(list, "Dark") }, client);
    expect(await capture(share(`${url}?igsh=abc`), world("busy"))).toMatchObject({ status: "needs_review", postId: list.id, titleCount: 4 });
    expect(await post(list.id)).toMatchObject({ review: "open", caption });
  });

  it("answers in the old shape, with the list beside it", async () => {
    const request = share(reel(), caption);
    await enqueueCapture(uid, request);
    const [job] = (await db.collection("captureJobs").where("uid", "==", uid).get()).docs;
    expect(await runCaptureJob(job.ref, reads(world(FIVE.map((name) => series(name)))))).toMatchObject({ status: "needs_review" });
    const record = (await db.doc(`users/${uid}/captures/${request.requestId}`).get()).data()!;
    expect(record).toMatchObject({ status: "needs_review", titleCount: 5, response: { status: "processing", captureId: request.requestId } });
    expect(record.postId).toMatch(/^post_/);
  });

  it("saves a post about one title at once, and keeps its words", async () => {
    const result = await capture(share(reel(), "Interstellar (2014) broke me"), world([])) as { status: string; bookmarkId: string };
    expect(result.status).toBe("saved");
    const kept = await onlyPost();
    expect(kept).toMatchObject({ caption: "Interstellar (2014) broke me", review: "done", bookmarkIds: [result.bookmarkId] });
    expect(kept.titles).toMatchObject([{ title: "Interstellar", status: "saved", bookmarkId: result.bookmarkId }]);
  });

  it("follows an item whose title is corrected into another item", async () => {
    const dark = await capture(share("https://example.com/a", "Dark (2017)"), world([])) as { bookmarkId: string };
    const other = await capture(share(reel(), "Guess the show"), world([])) as { bookmarkId: string; postId: string };
    await applyTitle(uid, other.bookmarkId, { tmdbId: 70523, title: "Dark", mediaType: "tv", contentType: "series" });
    expect(await post(other.postId)).toMatchObject({ bookmarkIds: [dark.bookmarkId], titles: [{ title: "Dark", status: "saved", bookmarkId: dark.bookmarkId }] });
  });

  it("finds the titles of an item that was saved before posts were kept", async () => {
    const url = reel();
    const old = await capture(share(url, caption), world([])) as { bookmarkId: string; postId: string };
    await db.doc(`users/${uid}/captures/${old.postId}`).delete();
    const read = await readPost(uid, { bookmarkId: old.bookmarkId, method: "caption", text: caption }, world(FIVE.map((name) => series(name))));
    expect(read).toMatchObject({ postId: old.postId, added: 5 });
    expect((await post(read.postId)).bookmarkIds).toEqual([old.bookmarkId]);
  });

  it("turns a link into a list when a retry finds several titles", async () => {
    await enqueueCapture(uid, share(reel(), caption));
    const [job] = (await db.collection("captureJobs").where("uid", "==", uid).get()).docs;
    const saved = await runCaptureJob(job.ref, reads(world([]))) as { bookmarkId: string };
    await retryBookmark(uid, saved.bookmarkId, reads(world(FIVE.map((name) => series(name)))));
    expect(await onlyPost()).toMatchObject({ review: "open", bookmarkIds: [saved.bookmarkId] });
    expect((await onlyPost()).titles).toHaveLength(5);
  });
});
