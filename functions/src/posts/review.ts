import { getFirestore, Timestamp, type DocumentData } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import {
  BookmarkV2Schema, MAX_POST_TEXT, MAX_POST_TITLES, parseSourcePost, ReadPostRequestSchema, ReviewPostRequestSchema,
  type PostError, type PostExtractionStatus, type PostTitle, type ReadPostRequest, type ReadPostResponse, type ReviewPostRequest, type ReviewPostResponse,
} from "@watchmarks/shared";
import { incrementMetric } from "../admin/metrics";
import { candidateCanonicalUrl, candidateMedia, LOOKUP_VERSION, unionCollections } from "../capture/bookmarkFields";
import { captureBookmarkId, identityRef } from "../capture/deduplicate";
import { isUntouched, loadTitle, spendLookup, upgradeBookmark } from "../capture/resolveTitle";
import { extractionDeps, extractionSecrets, tmdbApiKey, type TmdbMatchCandidate } from "../enrich";
import { extractContent, officialComments, readText, type ExtractionDeps } from "../extraction";
import type { TextKind } from "../extraction/recognise";
import { TmdbUnavailableError, type TmdbClient } from "../extraction/tmdb";
import { bookmarkIdsOf, linkOwned, manualTitle, mergeTitles, ownersOf, postIdFor, postIdForUrl, postKey, postRef, readTitles, toPostMatch, toPostTitle } from "./store";

const notFound = () => new HttpsError("not-found", "This post is not in your library.");

/** An item saved before posts were kept gets the record of its post from what it still knows. */
async function postForBookmark(uid: string, bookmarkId: string): Promise<string> {
  const db = getFirestore();
  const value = await upgradeBookmark(uid, bookmarkId);
  const source = value.source ?? {};
  const linked = (await db.collection(`users/${uid}/captures`).where("bookmarkIds", "array-contains", bookmarkId).limit(1).get()).docs[0];
  if (linked) return linked.id;
  const postId = source.originalUrl ? postIdForUrl(source.originalUrl) : postIdFor(`item:${bookmarkId}`);
  const ref = postRef(db, uid, postId);
  await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    const isTitle = value.resolution?.status === "matched" && value.resolution?.provider === "tmdb" && Number(value.resolution.externalId) > 0 && value.media?.type !== "episode";
    const match = isTitle ? toPostMatch({ tmdbId: Number(value.resolution.externalId), mediaType: value.media.type === "series" ? "tv" : "movie", title: value.media.title, releaseYear: value.media.releaseYear, posterUrl: value.media.posterUrl }) : null;
    const { titles } = mergeTitles(readTitles(old), match ? [manualTitle(match, { method: "caption", status: "saved", bookmarkId })] : []);
    const now = Timestamp.now();
    tx.set(ref, {
      record: "post", schemaVersion: 1, ownerId: uid, isList: false, url: source.originalUrl ?? null, platform: source.platform ?? "generic", kind: source.kind ?? "social_post",
      author: source.author ?? null, title: source.title ?? source.rawTitle ?? null, caption: source.description ?? null, comments: null, transcript: null,
      thumbnailUrl: source.thumbnailUrl ?? null, publishedAt: source.publishedAt ?? null, capturedAt: value.createdAt ?? now, captureId: source.captureId ?? null,
      extraction: { status: "pending", error: null }, seen: { picture: false, video: false }, commentsReadable: false, collectionIds: [], review: "done",
      ...old, titles, bookmarkIds: bookmarkIdsOf(titles, [...(old?.bookmarkIds ?? []), bookmarkId]), updatedAt: now,
    });
  });
  return postId;
}

const FIELD = { caption: "caption", comment: "comments", transcript: "transcript" } as const;

/** Reads a post again, or reads text the person pasted for it. The text is kept before anything can go wrong. */
export async function readPost(uid: string, request: ReadPostRequest, deps: ExtractionDeps = extractionDeps()): Promise<ReadPostResponse> {
  const db = getFirestore();
  const postId = request.postId ?? await postForBookmark(uid, request.bookmarkId!);
  const ref = postRef(db, uid, postId);
  const first = (await ref.get()).data();
  const post = first && parseSourcePost(postId, first);
  if (!post) throw notFound();
  const kind: TextKind = request.method ?? "caption";
  let text = request.text ?? null;
  if (kind === "comment" && !text) {
    text = post.url ? await officialComments(post.url, deps) : null;
    if (!text) throw new HttpsError("failed-precondition", "The comments of this post can't be read from here. Copy them and paste them instead.");
  }
  if (kind === "transcript" && !text) throw new HttpsError("invalid-argument", "Paste the transcript first.");

  const started = Timestamp.now();
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current) throw notFound();
    const field = FIELD[kind];
    const before: string = typeof current[field] === "string" ? current[field] : "";
    const added = text && !before.includes(text) ? { [field]: (before ? `${before}\n${text}` : text).slice(0, MAX_POST_TEXT) } : {};
    tx.update(ref, { ...added, extraction: { status: "processing", error: null }, updatedAt: started });
  });

  let status: PostExtractionStatus = "completed";
  let error: PostError | null = null;
  let found: PostTitle[] = [];
  let fresh: DocumentData = {};
  const fail = (reason: PostError) => { status = "failed"; error = reason; };
  try {
    if (text) {
      const result = await readText(text, kind, deps);
      found = result.titles.map(toPostTitle);
      if (result.reader === "busy") { status = found.length ? "partial" : "failed"; error = "reader_busy"; }
    } else {
      const result = await extractContent({ url: post.url, text: post.caption }, deps);
      const [match] = result.status === "matched" ? result.candidates : [];
      found = [...(result.titles ?? []).map(toPostTitle), ...(match ? [manualTitle(toPostMatch(match), { method: "caption", confidence: match.score })] : [])];
      const { source, reading } = result;
      const caption = post.caption ?? source.caption ?? source.description;
      fresh = {
        caption: caption?.slice(0, MAX_POST_TEXT) ?? null, author: post.author ?? source.author?.slice(0, 200) ?? null, title: post.title ?? source.title?.slice(0, 500) ?? null,
        ...(source.thumbnailUrl && source.thumbnailUrl.length <= 2048 ? { thumbnailUrl: source.thumbnailUrl } : {}),
        seen: { picture: post.seen.picture || (reading?.picture ?? false), video: post.seen.video || (reading?.video ?? false) },
      };
      if (result.incomplete) fail("title_database");
      else if (!caption && !found.length) fail("no_text");
      else if (reading?.reader === "busy") { status = found.length ? "partial" : "failed"; error = "reader_busy"; }
    }
    found = await linkOwned(uid, found);
  } catch (cause) {
    if (!(cause instanceof TmdbUnavailableError)) logger.warn("[readPost] failed", { error: cause instanceof Error ? cause.name : "unknown" });
    fail("title_database");
  }

  const added = await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current) throw notFound();
    const merged = mergeTitles(readTitles(current), found);
    const waiting = merged.titles.some((title) => title.status === "pending");
    tx.update(ref, {
      ...fresh, titles: merged.titles, bookmarkIds: bookmarkIdsOf(merged.titles, current.bookmarkIds), extraction: { status, error }, updatedAt: Timestamp.now(),
      ...(merged.added && waiting ? { review: "open", isList: true } : {}),
    });
    return merged.added;
  });
  return { postId, status, error, added };
}

/** A saved title of a post. The words of the post stay with the post, so that they don't turn up as the item's own. */
function bookmarkFor(uid: string, post: DocumentData, title: TmdbMatchCandidate, collectionIds: string[], now: Timestamp) {
  return BookmarkV2Schema.parse({
    schemaVersion: 2, ownerId: uid,
    source: {
      originalUrl: post.url ?? null, canonicalUrl: candidateCanonicalUrl(title), platform: post.platform, rawTitle: null, capturedAt: now, captureId: null,
      kind: post.kind, externalId: null, title: null, author: post.author ?? null, description: null, thumbnailUrl: post.thumbnailUrl ?? null, durationSeconds: null, publishedAt: post.publishedAt ?? null,
    },
    media: candidateMedia(title),
    resolution: { status: "matched", provider: "tmdb", externalId: String(title.tmdbId), confidence: 1, version: LOOKUP_VERSION, candidates: [title as unknown as Record<string, unknown>], selectedBy: "user" },
    library: {
      state: "saved", scheduledAt: null, progressPercent: 0, priority: 100, queueState: "queued", tags: [], moodTags: [], notes: null, rating: null, review: null,
      watchedAt: null, lastShownAt: null, shownCount: 0, collectionIds,
    },
    visibility: { isPublic: false, isVaulted: false, shareToken: null }, availability: null,
    intelligence: { autoTags: [], embeddingRef: null, fingerprint: null, clusterId: null, importanceScore: null, pendingClusterAssignment: true, pipelineVersion: 0, lastViewedAt: null, viewCount: 0 },
    createdAt: now, updatedAt: now,
  });
}

/** Saves the chosen titles, each as an item of its own. All or none, and doing it twice changes nothing. */
async function saveTitles(uid: string, postId: string, titleIds: string[], client?: TmdbClient): Promise<ReviewPostResponse> {
  const db = getFirestore();
  const ref = postRef(db, uid, postId);
  const wanted = new Set(titleIds);
  const chosen = readTitles((await ref.get()).data()).filter((title) => wanted.has(title.id) && title.match);
  if (!chosen.length) throw new HttpsError("failed-precondition", "Choose a title first.");
  const older = await ownersOf(uid, chosen.map((title) => title.match!));
  const details = new Map<string, TmdbMatchCandidate>();
  // What is in the library already needs no details.
  const missing = chosen.filter((title) => !older.has(postKey(title.match!)));
  for (let start = 0; start < missing.length; start += 6) {
    await Promise.all(missing.slice(start, start + 6).map(async ({ match }) => details.set(postKey(match!), await loadTitle({ tmdbId: match!.tmdbId, mediaType: match!.mediaType }, client))));
  }

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const post = snapshot.data();
    if (!post) throw notFound();
    const titles = readTitles(post);
    const bookmark = (id: string) => db.doc(`users/${uid}/bookmarks/${id}`);
    const now = Timestamp.now();
    const todo = new Map(titles.filter((title) => wanted.has(title.id) && title.match).map((title) => [postKey(title.match!), title]));
    const keys = [...todo.keys()];
    if (!keys.length) throw new HttpsError("failed-precondition", "Choose a title first.");
    const identities = await tx.getAll(...keys.map((key) => identityRef(db, uid, key)));
    const places = keys.map((key, index) => ({ key, known: [identities[index].get("bookmarkId"), older.get(key)].filter((id): id is string => typeof id === "string"), fresh: captureBookmarkId({ url: null, title: null, titleKey: key }) }));
    const ids = [...new Set([...places.flatMap((place) => [...place.known, place.fresh]), ...(post.bookmarkIds as string[] ?? [])])];
    const items = new Map((await tx.getAll(...ids.map(bookmark))).filter((item) => item.exists).map((item) => [item.id, item.data()!]));

    let saved = 0; let already = 0;
    const collectionIds = unionCollections([], post.collectionIds);
    // The link was kept as an item until its titles were known. Its post has taken its place now.
    const stand = (post.bookmarkIds as string[] ?? []).filter((id) => {
      const item = items.get(id);
      return item && item.schemaVersion === 2 && item.resolution?.status !== "matched" && item.source?.originalUrl === (post.url ?? null) && isUntouched(item) && !titles.some((title) => title.bookmarkId === id);
    });
    const inherited = unionCollections(collectionIds, stand.flatMap((id) => items.get(id)?.library?.collectionIds ?? []));
    const placed = new Map<string, string>();
    for (const { key, known, fresh } of places) {
      const owner = known.find((id) => items.has(id) && !stand.includes(id));
      const title = todo.get(key)!;
      if (owner) { if (title.bookmarkId !== owner) already += 1; placed.set(key, owner); tx.set(identityRef(db, uid, key), { bookmarkId: owner, updatedAt: now }); continue; }
      const detail = details.get(key);
      if (!detail) throw new HttpsError("aborted", "Your library changed at the same moment. Please try again.");
      // The item that had this id can have been changed to another title since.
      const id = items.has(fresh) ? `${fresh}_${postId.slice(5, 13)}` : fresh;
      tx.set(bookmark(id), bookmarkFor(uid, post, detail, inherited, now));
      tx.set(identityRef(db, uid, key), { bookmarkId: id, updatedAt: now });
      placed.set(key, id);
      saved += 1;
    }
    stand.forEach((id) => tx.delete(bookmark(id)));
    const next = titles.map((title) => {
      const id = title.match && wanted.has(title.id) ? placed.get(postKey(title.match)) : undefined;
      return id ? { ...title, status: "saved" as const, certain: true, bookmarkId: id } : title;
    });
    tx.update(ref, { titles: next, bookmarkIds: bookmarkIdsOf(next, (post.bookmarkIds as string[] ?? []).filter((id) => !stand.includes(id))), review: "done", updatedAt: now });
    return { ok: true as const, saved, already };
  });
}

/** Changes the list of one post. Nothing here touches what the person wrote on an item. */
export async function reviewPost(uid: string, request: ReviewPostRequest, client?: TmdbClient): Promise<ReviewPostResponse> {
  const db = getFirestore();
  const ref = postRef(db, uid, request.postId);
  if (request.action === "save") return saveTitles(uid, request.postId, request.titleIds, client);
  const picked = request.action === "match" || request.action === "add" ? toPostMatch(await loadTitle(request.choice, client)) : null;
  const [linked] = picked ? await linkOwned(uid, [manualTitle(picked)]) : [];
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    if (!data || data.record !== "post") throw notFound();
    // The saved items stay. Only the post and its words go.
    if (request.action === "delete") { tx.delete(ref); return { ok: true as const, saved: 0, already: 0 }; }
    let titles = readTitles(data);
    let titleId: string | undefined;
    let review: string = data.review;
    if (request.action === "close") review = "done";
    else if (request.action === "reject" || request.action === "restore") {
      if (!titles.some((title) => title.id === request.titleId)) throw notFound();
      titles = titles.map((title) => (title.id !== request.titleId ? title : { ...title, status: request.action === "reject" ? "rejected" as const : title.bookmarkId ? "saved" as const : "pending" as const }));
    } else if (linked?.match) {
      const same = titles.find((title) => title.match && postKey(title.match) === postKey(linked.match!));
      const target = request.action === "match" ? titles.find((title) => title.id === request.titleId) : same;
      if (request.action === "match" && !target) throw notFound();
      if (target && same && same.id !== target.id) {
        // It was in the list already, so the wrong one goes.
        titles = titles.filter((title) => title.id !== target.id);
        titleId = same.id;
      } else if (target) {
        titles = titles.map((title) => (title.id !== target.id ? title : {
          ...linked, id: title.id, mention: title.mention, method: title.method,
          options: [...(title.match ? [title.match] : []), ...title.options].filter((item) => postKey(item) !== postKey(linked.match!)).slice(0, 5),
        }));
        titleId = target.id;
      } else {
        if (titles.length >= MAX_POST_TITLES) throw new HttpsError("resource-exhausted", `A post can have up to ${MAX_POST_TITLES} titles.`);
        // An id that an earlier, corrected title still has must not be used twice.
        titleId = titles.some((title) => title.id === linked.id) ? `${linked.id}-${titles.length}` : linked.id;
        titles = [...titles, { ...linked, id: titleId }];
      }
      if (linked.status === "pending") review = "open";
    }
    const links = (data.bookmarkIds as string[] ?? []).filter((id) => !readTitles(data).some((title) => title.bookmarkId === id) || titles.some((title) => title.bookmarkId === id));
    tx.update(ref, { titles, bookmarkIds: bookmarkIdsOf(titles, links), review, updatedAt: Timestamp.now() });
    return { ok: true as const, saved: 0, already: 0, ...(titleId ? { titleId } : {}) };
  });
}

export const readPostCall = onCall<unknown, Promise<ReadPostResponse>>(
  { timeoutSeconds: 60, memory: "512MiB", cors: true, secrets: extractionSecrets },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = ReadPostRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "There is nothing to read in this request.");
    await spendLookup(request.auth.uid);
    const result = await readPost(request.auth.uid, parsed.data);
    await incrementMetric(`post.read.${result.status}`).catch(() => undefined);
    return result;
  },
);

export const reviewPostCall = onCall<unknown, Promise<ReviewPostResponse>>(
  { timeoutSeconds: 60, memory: "256MiB", cors: true, secrets: [tmdbApiKey] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const parsed = ReviewPostRequestSchema.safeParse(request.data);
    if (!parsed.success) throw new HttpsError("invalid-argument", "That change is not possible.");
    if (["save", "match", "add"].includes(parsed.data.action)) await spendLookup(request.auth.uid);
    const result = await reviewPost(request.auth.uid, parsed.data);
    await incrementMetric(`post.review.${parsed.data.action}`).catch(() => undefined);
    return result;
  },
);
