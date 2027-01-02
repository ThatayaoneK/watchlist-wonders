import { z } from "zod";
import type { Bookmark } from "./database";
import { extractSharedUrl, sourceKeyForUrl } from "./capture";
import { SourceKindSchema, type SourceKind } from "./bookmark";
import { SourcePlatformSchema, type SourcePlatform } from "./media";

/**
 * A shared post and the titles it names. It is kept apart from the saved titles: one post can lead to many
 * bookmarks, and one bookmark can be named by many posts. Stored at users/{uid}/captures/post_{hash}, where
 * the server writes and the owner reads.
 */
export const POST_RECORD = "post";

/** Where a title was found. `picture` and `video` were looked at by a model; `transcript` is text the person pasted. */
export const PostTitleMethodSchema = z.enum(["caption", "picture", "video", "comment", "transcript", "manual"]);
export type PostTitleMethod = z.infer<typeof PostTitleMethodSchema>;

export const PostMatchSchema = z.object({
  tmdbId: z.number().int().positive(),
  mediaType: z.enum(["movie", "tv"]),
  title: z.string().min(1).max(300),
  releaseYear: z.number().int().nullable(),
  posterUrl: z.string().url().nullable(),
});
export type PostMatch = z.infer<typeof PostMatchSchema>;

export const PostTitleSchema = z.object({
  id: z.string().min(1).max(64),
  /** The words in the post itself, misspelling included. */
  mention: z.string().max(300),
  title: z.string().min(1).max(300),
  mediaType: z.enum(["movie", "tv"]).nullable(),
  releaseYear: z.number().int().nullable(),
  /** 0 to 1: how well the title database fits what the post says. */
  confidence: z.number().min(0).max(1),
  /** False asks the person to check the match. Such a title is never chosen for them. */
  certain: z.boolean(),
  method: PostTitleMethodSchema,
  status: z.enum(["pending", "saved", "rejected"]),
  match: PostMatchSchema.nullable(),
  /** Other titles it could be. */
  options: z.array(PostMatchSchema).max(5),
  bookmarkId: z.string().max(128).nullable(),
});
export type PostTitle = z.infer<typeof PostTitleSchema>;

export const PostExtractionStatusSchema = z.enum(["pending", "processing", "completed", "partial", "failed"]);
export type PostExtractionStatus = z.infer<typeof PostExtractionStatusSchema>;
export const PostErrorSchema = z.enum(["no_text", "reader_busy", "title_database"]);
export type PostError = z.infer<typeof PostErrorSchema>;

export const MAX_POST_TITLES = 60;
export const MAX_POST_TEXT = 20_000;
/** What can be pasted at once. */
export const MAX_PASTED_TEXT = 10_000;
/** After this, a reading that never ended was cut off and can be started again. */
export const READING_TIME_MS = 120_000;

export interface SourcePost {
  id: string;
  url: string | null;
  platform: SourcePlatform;
  kind: SourceKind;
  author: string | null;
  title: string | null;
  /** Exactly as the post has it. */
  caption: string | null;
  comments: string | null;
  transcript: string | null;
  thumbnailUrl: string | null;
  capturedAt: Date | null;
  updatedAt: Date | null;
  extraction: { status: PostExtractionStatus; error: PostError | null };
  /** What was looked at besides the words. */
  seen: { picture: boolean; video: boolean };
  /** True when this platform lets Watchmarks read the comments of this post itself. */
  commentsReadable: boolean;
  /** "open" while the person still has to choose what to save. */
  review: "open" | "done";
  titles: PostTitle[];
  bookmarkIds: string[];
}

const string = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const date = (value: unknown): Date | null => {
  if (value instanceof Date) return value;
  const stamp = value as { toDate?: () => Date; seconds?: number } | null | undefined;
  if (typeof stamp?.toDate === "function") return stamp.toDate();
  return typeof stamp?.seconds === "number" ? new Date(stamp.seconds * 1000) : null;
};

/** Reads a stored post. A part that can't be read is left out, so that one never hides the rest. */
export function parseSourcePost(id: string, data: Record<string, unknown>): SourcePost | null {
  if (data.record !== POST_RECORD) return null;
  const extraction = (data.extraction ?? {}) as Record<string, unknown>;
  const seen = (data.seen ?? {}) as Record<string, unknown>;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return {
    id,
    url: string(data.url),
    platform: SourcePlatformSchema.catch("generic").parse(data.platform),
    kind: SourceKindSchema.catch("social_post").parse(data.kind),
    author: string(data.author), title: string(data.title),
    caption: string(data.caption), comments: string(data.comments), transcript: string(data.transcript),
    thumbnailUrl: string(data.thumbnailUrl),
    capturedAt: date(data.capturedAt), updatedAt: date(data.updatedAt),
    extraction: { status: PostExtractionStatusSchema.catch("completed").parse(extraction.status), error: PostErrorSchema.nullable().catch(null).parse(extraction.error ?? null) },
    seen: { picture: seen.picture === true, video: seen.video === true },
    commentsReadable: data.commentsReadable === true,
    review: data.review === "open" ? "open" : "done",
    titles: list(data.titles).flatMap((item) => { const parsed = PostTitleSchema.safeParse(item); return parsed.success ? [parsed.data] : []; }),
    bookmarkIds: list(data.bookmarkIds).filter((item): item is string => typeof item === "string"),
  };
}

const IdSchema = z.string().min(1).max(128).regex(/^[^/]+$/);
const TitleChoiceSchema = z.object({ tmdbId: z.number().int().positive(), mediaType: z.enum(["movie", "tv"]) });

/** Reads a post again, or reads text the person pasted for it. */
export const ReadPostRequestSchema = z.object({
  postId: IdSchema.optional(),
  /** For an item saved before posts were kept: its post is made first. */
  bookmarkId: IdSchema.optional(),
  method: z.enum(["caption", "comment", "transcript"]).optional(),
  text: z.string().trim().min(1).max(MAX_PASTED_TEXT).optional(),
}).strict()
  .refine((value) => Boolean(value.postId) !== Boolean(value.bookmarkId), "Name one post or one item.")
  .refine((value) => !value.text || value.method, "Say what the text is.");
export type ReadPostRequest = z.infer<typeof ReadPostRequestSchema>;
export interface ReadPostResponse { postId: string; status: PostExtractionStatus; error: PostError | null; /** Titles this reading added. */ added: number }

export const ReviewPostRequestSchema = z.discriminatedUnion("action", [
  z.object({ postId: IdSchema, action: z.literal("save"), titleIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_POST_TITLES) }).strict(),
  z.object({ postId: IdSchema, action: z.literal("match"), titleId: z.string().min(1).max(64), choice: TitleChoiceSchema }).strict(),
  z.object({ postId: IdSchema, action: z.literal("add"), choice: TitleChoiceSchema }).strict(),
  z.object({ postId: IdSchema, action: z.enum(["reject", "restore"]), titleId: z.string().min(1).max(64) }).strict(),
  z.object({ postId: IdSchema, action: z.enum(["close", "delete"]) }).strict(),
]);
export type ReviewPostRequest = z.infer<typeof ReviewPostRequestSchema>;
export interface ReviewPostResponse { ok: true; /** New bookmarks. */ saved: number; /** Were in the library, and are now linked to this post. */ already: number; titleId?: string }

/** A title whose item was deleted from the library can be saved again. */
export const isTitleSaved = (title: PostTitle, libraryIds: ReadonlySet<string>): boolean => title.bookmarkId !== null && libraryIds.has(title.bookmarkId);

/** Titles that still wait for a decision. */
export const openTitles = (post: SourcePost, libraryIds: ReadonlySet<string>): PostTitle[] =>
  post.titles.filter((title) => title.status !== "rejected" && !isTitleSaved(title, libraryIds));

/** Chosen at first: what is sure and new. Anything doubtful is left for the person to tick. */
export const titlesToSuggest = (post: SourcePost, libraryIds: ReadonlySet<string>): string[] =>
  openTitles(post, libraryIds).filter((title) => title.status === "pending" && title.certain && title.match).map((title) => title.id);

export const saveSummary = ({ saved, already }: Pick<ReviewPostResponse, "saved" | "already">): string => {
  const titles = (count: number) => `${count} ${count === 1 ? "title" : "titles"}`;
  if (!saved) return already ? `${titles(already)} ${already === 1 ? "was" : "were"} already in your library, and ${already === 1 ? "is" : "are"} now linked to this post.` : "These are in your library.";
  return `${titles(saved)} saved.${already ? ` ${titles(already)} ${already === 1 ? "was" : "were"} already in your library.` : ""}`;
};

export const readSummary = ({ status, added }: Pick<ReadPostResponse, "status" | "added">): string | null =>
  (status === "failed" ? null : added ? `Found ${added} new ${added === 1 ? "title" : "titles"}.` : "No new titles found.");

export const postsToReview = (posts: SourcePost[], libraryIds: ReadonlySet<string>): SourcePost[] =>
  posts.filter((post) => post.review === "open" && openTitles(post, libraryIds).some((title) => title.status === "pending"));

export const postsNaming = (posts: SourcePost[], bookmarkId: string): SourcePost[] => posts.filter((post) => post.bookmarkIds.includes(bookmarkId));

/** One line for a list: the first words of the post, or where it is from. */
export function postHeading(post: SourcePost): string {
  const line = (post.caption ?? post.title ?? "").split("\n").map((part) => part.replace(/https?:\/\/\S+/g, "").trim()).find(Boolean);
  if (!line) return post.author ? `Post by ${post.author}` : "Saved post";
  return line.length > 120 ? `${line.slice(0, 120).replace(/\s+\S*$/, "")}…` : line;
}

export const isReading = (post: SourcePost, now: number): boolean =>
  post.extraction.status === "processing" && now - (post.updatedAt?.getTime() ?? 0) < READING_TIME_MS;

/** What happened when the post was read, or null when there is nothing to say. Never claims more than was done. */
export function postProblem(post: SourcePost, now: number): string | null {
  const { status, error } = post.extraction;
  if (status === "processing") return isReading(post, now) ? null : "Reading this post was interrupted. Nothing was lost.";
  if (error === "no_text") return "The words of this post could not be read. Copy them from the app and paste them here.";
  if (error === "title_database") return "The title database did not answer. Nothing was lost.";
  if (error === "reader_busy") return status === "partial" ? "Only the clear lists were read, so some titles may be missing." : "The title reader is busy. Nothing was lost.";
  return null;
}

/** Says what the titles are based on, so that a video nobody watched is never taken for one that was. */
export function postReadFrom(post: SourcePost): string {
  const parts = [post.caption && "the caption", post.seen.picture && "the picture", post.seen.video && "the first minutes of the video", post.comments && "comments", post.transcript && "a transcript"].filter((part): part is string => Boolean(part));
  if (!parts.length) return "";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const isVideo = ["video", "trailer", "clip", "review"].includes(post.kind) || ["instagram", "tiktok", "facebook"].includes(post.platform);
  return `Read from ${list}.${isVideo && !post.seen.video && !post.transcript ? " What is said in the video was not heard." : ""}`;
}

export const POST_METHOD_LABELS: Record<PostTitleMethod, string> = {
  caption: "In the post", picture: "In the picture", video: "In the video", comment: "In the comments", transcript: "In the transcript", manual: "Added by you",
};
/** What was written by others is shown apart from what the post says. */
export const POST_SECTIONS: ReadonlyArray<{ label: string; methods: readonly PostTitleMethod[] }> = [
  { label: "From the post", methods: ["caption", "picture", "video"] },
  { label: "From the transcript", methods: ["transcript"] },
  { label: "From the comments", methods: ["comment"] },
  { label: "Added by you", methods: ["manual"] },
];

// ── Search ──────────────────────────────────────────────────────────────────

/** Case, accents and punctuation don't matter: "pokemon: la pelicula" finds "Pokémon – La Película". */
export const searchWords = (value: string): string =>
  value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface PostHit {
  post: SourcePost;
  /** Set for an item saved before posts were kept. It stands in for its post. */
  bookmarkId: string | null;
  foundIn: "title" | "creator" | "caption" | "comments" | "transcript" | "link";
  /** The words around what was found. */
  excerpt: string;
}

const FOUND_ORDER: PostHit["foundIn"][] = ["title", "caption", "creator", "transcript", "comments", "link"];
export const FOUND_IN_LABELS: Record<PostHit["foundIn"], string> = {
  title: "Names this title", caption: "In the caption", creator: "Creator", transcript: "In the transcript", comments: "In the comments", link: "Link",
};

/** The part of a text around the first word searched for. */
function excerptOf(value: string, term: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= 140) return flat;
  const first = term.split(" ")[0];
  let at = 0;
  for (const match of flat.matchAll(/\S+/g)) if (searchWords(match[0]).includes(first) && (!term.includes(" ") || searchWords(flat.slice(match.index, match.index + term.length * 2 + 20)).includes(term))) { at = match.index; break; }
  const start = at < 50 ? 0 : flat.indexOf(" ", at - 45) + 1;
  const part = flat.slice(start, start + 140);
  return `${start ? "…" : ""}${start + 140 < flat.length ? `${part.replace(/\s+\S*$/, "")}…` : part}`;
}

/** An item saved before posts were kept still has the words of its post, so these can be searched as well. */
function postsFromItems(posts: SourcePost[], bookmarks: Bookmark[]): Array<{ post: SourcePost; bookmarkId: string | null }> {
  const covered = new Set(posts.flatMap((post) => post.bookmarkIds));
  const older = bookmarks.filter((item) => !covered.has(item.id) && item.metadata?.source_kind !== "title_page" && string(item.metadata?.source_description)).map((item) => ({
    bookmarkId: item.id,
    post: {
      id: `item:${item.id}`, url: item.source_url ?? null, platform: SourcePlatformSchema.catch("generic").parse(item.provider),
      kind: SourceKindSchema.catch("social_post").parse(item.metadata?.source_kind), author: string(item.metadata?.source_author), title: string(item.metadata?.source_title),
      caption: string(item.metadata?.source_description), comments: null, transcript: null, thumbnailUrl: string(item.metadata?.source_thumbnail),
      capturedAt: date(new Date(item.created_at)), updatedAt: null, extraction: { status: "completed", error: null }, seen: { picture: false, video: false },
      commentsReadable: false, review: "done", titles: [], bookmarkIds: [item.id],
    } satisfies SourcePost,
  }));
  return [...posts.map((post) => ({ post, bookmarkId: null })), ...older];
}

/**
 * Searches the words of every saved post: titles, caption, creator, pasted comments and transcript, and link.
 * A phrase goes before the same words apart. It runs on the device over posts that are already there, so it costs
 * nothing, needs no index and works without a connection. A search service would replace this one function.
 */
export function searchPosts(posts: SourcePost[], query: string, bookmarks: Bookmark[] = []): PostHit[] {
  const term = searchWords(query);
  if (term.length < 2) return [];
  const words = term.split(" ");
  const link = extractSharedUrl(query);
  const key = link && safely(() => sourceKeyForUrl(link));
  const rawLink = query.trim().toLowerCase();
  const scored = postsFromItems(posts, bookmarks).flatMap(({ post, bookmarkId }) => {
    const hit = (foundIn: PostHit["foundIn"], excerpt: string, score: number) => [{ post, bookmarkId, foundIn, excerpt, score: score * 10 + FOUND_ORDER.indexOf(foundIn) }];
    if (post.url && (link ? safely(() => sourceKeyForUrl(post.url!)) === key : /[./]/.test(rawLink) && post.url.toLowerCase().includes(rawLink))) return hit("link", post.url, 0);
    if (link) return [];
    const titles = post.titles.filter((title) => title.status !== "rejected").map((title) => `${title.match?.title ?? title.title}\n${title.title}\n${title.mention}`);
    const fields: Array<[PostHit["foundIn"], string]> = [
      ...titles.map((value): [PostHit["foundIn"], string] => ["title", value]),
      ["caption", [post.title, post.caption].filter(Boolean).join("\n")], ["creator", post.author ?? ""], ["transcript", post.transcript ?? ""], ["comments", post.comments ?? ""],
    ];
    const text = fields.map(([foundIn, value]) => ({ foundIn, value, plain: ` ${searchWords(value)}` }));
    const show = (foundIn: PostHit["foundIn"], value: string) => (foundIn === "title" ? excerptOf(post.caption ?? value.split("\n")[0], term) : excerptOf(foundIn === "caption" ? post.caption ?? value : value, term));
    // A phrase has to start at the start of a word, so "dark" does not find "Zodark".
    const phrase = text.find(({ plain }) => plain.includes(` ${term}`));
    if (phrase) return hit(phrase.foundIn, show(phrase.foundIn, phrase.value), 0);
    const apart = text.find(({ plain }) => words.every((word) => plain.includes(` ${word}`)));
    return apart && words.length > 1 ? hit(apart.foundIn, show(apart.foundIn, apart.value), 1) : [];
  });
  const time = ({ post }: { post: SourcePost }) => post.capturedAt?.getTime() ?? 0;
  return scored.sort((a, b) => a.score - b.score || time(b) - time(a)).map(({ score: _score, ...hit }) => hit);
}

function safely<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}
