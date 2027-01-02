import { createHash } from "node:crypto";
import { getFirestore, Timestamp, type DocumentData, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import {
  MAX_POST_TEXT, MAX_POST_TITLES, POST_RECORD, PostTitleSchema, sourceKeyForUrl,
  type PostError, type PostExtractionStatus, type PostMatch, type PostTitle,
} from "@watchmarks/shared";
import { commentsReadable } from "../extraction";
import { normalizeForMatch } from "../extraction/match";
import type { FoundTitle } from "../extraction/titles";
import type { SourceDetails } from "../extraction/types";
import { findExistingBookmark, identityRef } from "../capture/deduplicate";

/** The same post always has the same record, whichever link or app it was shared with. */
export const postIdFor = (key: string): string => `post_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
export const postRef = (db: Firestore, uid: string, postId: string): DocumentReference => db.doc(`users/${uid}/captures/${postId}`);
export const postKey = (match: Pick<PostMatch, "mediaType" | "tmdbId">): string => `tmdb:${match.mediaType}:${match.tmdbId}`;

export const toPostMatch = (item: { tmdbId: number; mediaType: "movie" | "tv"; title: string; year?: number | null; releaseYear?: number | null; posterUrl?: string | null }): PostMatch =>
  ({ tmdbId: item.tmdbId, mediaType: item.mediaType, title: item.title.slice(0, 300), releaseYear: item.year ?? item.releaseYear ?? null, posterUrl: item.posterUrl ?? null });

/** Made from what was found, so reading a post again gives its titles the same ids. */
export const titleId = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 16);

export function toPostTitle(found: FoundTitle): PostTitle {
  const [top, ...others] = found.candidates.map(toPostMatch);
  const match = top ?? null;
  return {
    id: titleId(match ? postKey(match) : `name:${normalizeForMatch(found.title)}`),
    mention: found.mention.slice(0, 300), title: (match?.title ?? found.title).slice(0, 300),
    mediaType: match?.mediaType ?? found.mediaType, releaseYear: match?.releaseYear ?? found.year,
    confidence: found.confidence, certain: found.certain, method: found.method, status: "pending", match, options: others, bookmarkId: null,
  };
}

export const readTitles = (data: DocumentData | undefined): PostTitle[] =>
  (Array.isArray(data?.titles) ? data.titles : []).flatMap((item: unknown) => { const parsed = PostTitleSchema.safeParse(item); return parsed.success ? [parsed.data] : []; });

/**
 * Adds what a new reading found. What the person already saved, corrected or removed stays as it is, and a title
 * that is known under its match or its first id is not added twice.
 */
export function mergeTitles(known: PostTitle[], found: PostTitle[]): { titles: PostTitle[]; added: number } {
  const titles = [...known];
  let added = 0;
  for (const next of found) {
    const index = titles.findIndex((item) => item.id === next.id || Boolean(item.match && next.match && postKey(item.match) === postKey(next.match))
      || !item.match && Boolean(next.match) && normalizeForMatch(item.title) === normalizeForMatch(next.mention));
    const old = titles[index];
    if (!old) { if (titles.length < MAX_POST_TITLES) { titles.push(next); added += 1; } continue; }
    // A name that could not be looked up before can have a match now. And an item saves a title whatever its method.
    if (old.status === "pending" && (!old.match && next.match || next.bookmarkId)) titles[index] = { ...next, id: old.id, mention: old.mention, method: old.method };
  }
  return { titles, added };
}

/** Links titles that are already in the library, so nobody is asked to save them again. */
export async function linkOwned(uid: string, titles: PostTitle[]): Promise<PostTitle[]> {
  const db = getFirestore();
  const open = titles.filter((title) => title.status === "pending" && title.certain && title.match);
  if (!open.length) return titles;
  const owners = await ownersOf(uid, open.map((title) => title.match!));
  const alive = new Set((await db.getAll(...[...new Set(owners.values())].map((id) => db.doc(`users/${uid}/bookmarks/${id}`)), db.doc(`users/${uid}/bookmarks/-`))).filter((item) => item.exists).map((item) => item.id));
  return titles.map((title) => {
    const owner = open.includes(title) ? owners.get(postKey(title.match!)) : undefined;
    return owner && alive.has(owner) ? { ...title, status: "saved" as const, bookmarkId: owner } : title;
  });
}

/** The bookmark each title already has. Items from before identity keys are searched for by their title number. */
export async function ownersOf(uid: string, matches: PostMatch[]): Promise<Map<string, string>> {
  const db = getFirestore();
  const keys = [...new Set(matches.map(postKey))];
  if (!keys.length) return new Map();
  const owners = new Map<string, string>();
  const refs = await db.getAll(...keys.map((key) => identityRef(db, uid, key)));
  refs.forEach((item, index) => { const id = item.get("bookmarkId"); if (typeof id === "string") owners.set(keys[index], id); });
  const exist = owners.size ? new Set((await db.getAll(...[...new Set(owners.values())].map((id) => db.doc(`users/${uid}/bookmarks/${id}`)))).filter((item) => item.exists).map((item) => item.id)) : new Set<string>();
  await Promise.all(matches.map(async (match) => {
    const key = postKey(match);
    if (exist.has(owners.get(key) ?? "")) return;
    owners.delete(key);
    const older = await findExistingBookmark(uid, [], match.tmdbId, match.mediaType);
    if (older) owners.set(key, older);
  }));
  return owners;
}

export interface PostInput {
  postId: string;
  captureId: string | null;
  url: string | null;
  source: SourceDetails;
  /** The words that were shared, for a site that refuses to give them. */
  sharedText: string | null;
  titles: PostTitle[];
  status: PostExtractionStatus;
  error: PostError | null;
  seen: { picture: boolean; video: boolean };
  youtubeApiKey: string | null;
  /** The item that stands for the post itself or for its one title. */
  bookmarkId: string | null;
  /** True when the person has to choose which titles to save. */
  choose: boolean;
  collectionIds: string[];
}

const withoutLinks = (value: string | null): string | null => (value?.replace(/https?:\/\/\S+/g, "").trim() ? value : null);

/** Keeps the post and what it names. Sharing it again adds to the same record and changes nothing the person did. */
export async function recordPost(uid: string, input: PostInput): Promise<{ titles: PostTitle[]; added: number; isList: boolean }> {
  const db = getFirestore();
  const ref = postRef(db, uid, input.postId);
  const linked = await linkOwned(uid, input.titles);
  return db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    const { titles, added } = mergeTitles(readTitles(old), linked);
    const now = Timestamp.now();
    const { source } = input;
    const keep = (name: string, next: string | null, limit: number) => old?.[name] ?? next?.slice(0, limit) ?? null;
    const isList = old?.isList === true || input.choose;
    const waiting = titles.some((title) => title.status === "pending");
    const caption = keep("caption", source.caption ?? withoutLinks(input.sharedText) ?? source.description, MAX_POST_TEXT);
    // Having the words from before is better than not getting them now.
    const failed = input.status === "failed" && old && (old.caption || titles.length);
    tx.set(ref, {
      record: POST_RECORD, schemaVersion: 1, ownerId: uid, isList,
      url: old?.url ?? input.url, platform: source.platform, kind: source.kind,
      author: keep("author", source.author, 200), title: keep("title", source.title, 500), caption,
      comments: old?.comments ?? null, transcript: old?.transcript ?? null,
      thumbnailUrl: source.thumbnailUrl && source.thumbnailUrl.length <= 2048 ? source.thumbnailUrl : old?.thumbnailUrl ?? null, publishedAt: keep("publishedAt", source.publishedAt, 40),
      capturedAt: old?.capturedAt ?? now, updatedAt: now, captureId: old?.captureId ?? input.captureId,
      extraction: failed ? old.extraction : { status: input.status, error: input.error },
      seen: { picture: Boolean(old?.seen?.picture || input.seen.picture), video: Boolean(old?.seen?.video || input.seen.video) },
      commentsReadable: commentsReadable(input.url, input.youtubeApiKey),
      titles, bookmarkIds: bookmarkIdsOf(titles, [...(old?.bookmarkIds ?? []), ...(input.bookmarkId ? [input.bookmarkId] : [])]),
      collectionIds: [...new Set([...(old?.collectionIds ?? []), ...input.collectionIds])].slice(0, 20),
      review: isList && waiting && (added > 0 || old?.review !== "done") ? "open" : "done",
    });
    return { titles, added, isList };
  });
}

export const bookmarkIdsOf = (titles: PostTitle[], others: string[] = []): string[] =>
  [...new Set([...others, ...titles.flatMap((title) => title.bookmarkId ?? [])])];

/** Follows a bookmark that got another title or was merged into another one, so its posts still lead to it. */
export async function movePostLinks(uid: string, from: string, to: string, match: PostMatch | null): Promise<void> {
  const db = getFirestore();
  const posts = db.collection(`users/${uid}/captures`).where("bookmarkIds", "array-contains", from);
  await db.runTransaction(async (tx: Transaction) => {
    const found = await tx.get(posts);
    for (const post of found.docs) {
      const titles = readTitles(post.data());
      const own = titles.filter((title) => title.bookmarkId === from);
      let next = titles.map((title) => (title.bookmarkId === from ? { ...title, bookmarkId: to, ...(match ? { match, title: match.title, mediaType: match.mediaType, releaseYear: match.releaseYear, certain: true } : {}) } : title));
      if (!own.length && match) {
        const same = next.findIndex((title) => title.match && postKey(title.match) === postKey(match));
        if (same >= 0) next[same] = { ...next[same], status: "saved", bookmarkId: to, certain: true };
        else next = [...next, manualTitle(match, { status: "saved", bookmarkId: to })].slice(0, MAX_POST_TITLES);
      }
      tx.update(post.ref, { titles: next, bookmarkIds: bookmarkIdsOf(next, (post.get("bookmarkIds") as string[]).map((id) => (id === from ? to : id))), updatedAt: Timestamp.now() });
    }
  });
}

export const manualTitle = (match: PostMatch, extra: Partial<PostTitle> = {}): PostTitle => ({
  id: titleId(postKey(match)), mention: "", title: match.title, mediaType: match.mediaType, releaseYear: match.releaseYear,
  confidence: 1, certain: true, method: "manual", status: "pending", match, options: [], bookmarkId: null, ...extra,
});

export const postIdForUrl = (url: string): string => postIdFor(sourceKeyForUrl(url));
