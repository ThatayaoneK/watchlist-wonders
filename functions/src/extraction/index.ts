import { isShortLink, youtubeVideoId, type SourceKind } from "@watchmarks/shared";
import { fetchJson, safeFetcher } from "./http";
import { yearFrom } from "./html";
import { CONFIRM_CAP, rankTitles, scoreTitle, type ScoredTitle } from "./match";
import { extractFromProvider } from "./providers";
import { findOnWikipedia, recogniseText, recogniseTitles, type TextKind, type Picture, type RecogniseDeps, type WebTitle } from "./recognise";
import { signalsFromShareText, signalsFromTitle, sourceKindFromText, structuredSignal } from "./signals";
import { createTmdbClient, TmdbUnavailableError, type TmdbClient, type TmdbDetails, type TmdbEpisode, type TmdbTitle } from "./tmdb";
import { lookUpMentions, mayNameMore, mentionsFromModel, mentionsFromText, type FoundTitle } from "./titles";
import type { Fetcher, KnownIds, SourceDetails, TitleSignal } from "./types";
import { AUTO_MATCH_THRESHOLD, outcomeForScore } from "../resolution/scoreCandidates";

export interface ExtractionInput {
  url?: string | null;
  /** Text and title from the share sheet or caption. */
  text?: string | null;
  title?: string | null;
  /** Typed by the person, so it is a title and not a caption. */
  typedTitle?: string | null;
  /** A screenshot the person shared. */
  image?: Picture | null;
  /** Gets the picture or video of a post that was sent in a message. Only called when the words leave it open. */
  loadImage?: (() => Promise<Picture | null>) | null;
}

export interface ExtractionDeps {
  fetcher?: Fetcher;
  tmdbApiKey: string | null;
  youtubeApiKey: string | null;
  /** Looks at the picture or video when the text does not settle the title. Off without a key. */
  recognise?: RecogniseDeps | null;
}

export interface TitleCandidate extends TmdbTitle {
  score: number;
  breakdown: ScoredTitle["breakdown"];
  details: TmdbDetails | null;
  episode: TmdbEpisode | null;
}

export interface Extraction {
  source: SourceDetails;
  status: "matched" | "needs_selection" | "unresolved";
  /** Ordered best first. Only offered when a person could plausibly pick from it. */
  candidates: TitleCandidate[];
  confidence: number;
  /** Set, with no candidates, when a matched title is on Wikipedia but not in the title database. */
  web?: WebTitle | null;
  /** Every title the post names, each looked up on its own. More than one that it is about makes it a list. */
  titles?: FoundTitle[];
  /** What was done to find them. */
  reading?: Reading;
  /** True when the title database could not be reached, so trying again can help. */
  incomplete: boolean;
}

export interface Reading {
  /** "busy" when a model was needed but gave no answer. Then only clear lists were read. */
  reader: "answered" | "busy" | "not_needed";
  picture: boolean;
  video: boolean;
}

/** The titles to choose from when a post is a list, and nothing for a post about one title. */
export const listedTitles = ({ titles = [], reading }: Pick<Extraction, "titles" | "reading">): FoundTitle[] => {
  // Without a model, a shopping list looks like a list of titles until the title database knows two of them.
  const listed = titles.filter((title) => title.main && (reading?.reader !== "busy" || title.candidates.length));
  return listed.length > 1 ? listed : [];
};

const MAX_CANDIDATES = 5;

async function followShortLink(fetcher: Fetcher, url: string): Promise<string> {
  try {
    return (await fetcher(url, { timeoutMs: 6000 })).url;
  } catch {
    return url;
  }
}

async function withDetails(client: TmdbClient, entry: { item: TmdbTitle; score: number; breakdown: ScoredTitle["breakdown"]; season: number | null; episode: number | null }, known?: TmdbEpisode | null): Promise<TitleCandidate> {
  const wantsEpisode = entry.item.mediaType === "tv" && entry.season !== null && entry.episode !== null;
  const [full, episode] = await Promise.all([
    client.byId(entry.item.mediaType, entry.item.tmdbId).catch(() => null),
    known ?? (wantsEpisode ? client.episode(entry.item.tmdbId, entry.season!, entry.episode!).catch(() => null) : null),
  ]);
  return { ...entry.item, score: entry.score, breakdown: entry.breakdown, details: full?.details ?? null, episode };
}

async function resolveKnownId(client: TmdbClient, ids: KnownIds, signals: TitleSignal[]): Promise<TitleCandidate | null> {
  const found = ids.tmdb
    ? await client.byId(ids.tmdb.mediaType, ids.tmdb.id).then((value) => value && { title: value.title, episode: null })
    : ids.imdbId ? await client.byImdbId(ids.imdbId) : null;
  if (!found) return null;
  const hint = signals.find((signal) => signal.season !== null && signal.episode !== null);
  return withDetails(client, {
    item: found.title, score: 1, breakdown: { title: 1, year: 1, type: 1, overview: 1, total: 1 },
    season: hint?.season ?? null, episode: hint?.episode ?? null,
  }, found.episode);
}

export async function identifyTitles(client: TmdbClient, source: SourceDetails, signals: TitleSignal[]): Promise<TitleCandidate[]> {
  const context = { description: source.description, publishedYear: source.kind === "trailer" ? yearFrom(source.publishedAt) : null };
  const searches = await Promise.all(signals.slice(0, 5).map(async (signal) =>
    (await client.search(signal.title, signal)).map((item) => scoreTitle(signal, item, context))));
  const ranked = rankTitles(searches.flat()).filter((entry) => outcomeForScore(entry.score) !== "unresolved").slice(0, MAX_CANDIDATES);
  return Promise.all(ranked.map((entry) => withDetails(client, { ...entry, season: entry.signal.season, episode: entry.signal.episode })));
}

function mergeSignals(...groups: TitleSignal[][]): TitleSignal[] {
  const rank = { structured: 0, pattern: 1, mention: 2 } as const;
  const seen = new Set<string>();
  return groups.flat().sort((a, b) => rank[a.strength] - rank[b.strength]).filter((signal) => {
    const key = `${signal.title.toLowerCase()}|${signal.year ?? ""}`;
    return seen.has(key) ? false : Boolean(seen.add(key));
  });
}

function outcome(source: SourceDetails, candidates: TitleCandidate[]): Extraction {
  const confidence = candidates[0]?.score ?? 0;
  return { source, status: outcomeForScore(confidence), candidates, confidence, incomplete: false };
}

/** The text left it open, so the picture or video is looked at, and what is seen there is checked like any other title. */
async function lookAtPost(
  source: SourceDetails, input: ExtractionInput, typed: boolean, fromText: Extraction, client: TmdbClient, fetcher: Fetcher, recognise: RecogniseDeps,
): Promise<Extraction> {
  const seen = await recogniseTitles(source, input.text ?? input.title ?? null, recognise, input.image);
  // A screenshot says nothing without the model, so the capture waits and tries again.
  if (!seen) {
    const titles = await lookUpMentions(client, mentionsFromText(wordsOf(source, input)));
    return { ...fromText, titles, reading: { reader: "busy", picture: false, video: false }, incomplete: Boolean(input.image) && !fromText.candidates.length && !titles.length };
  }
  const reading: Reading = { reader: "answered", picture: seen.picture, video: seen.video };
  // "Nothing here" is believed for a recipe, whose lines can be films too, but not when the words already gave a title.
  if (!seen.titles.length) return fromText.status === "matched" ? { ...fromText, titles: await lookUpMentions(client, mentionsFromText(wordsOf(source, input))), reading } : { ...fromText, reading };
  const titles = await lookUpMentions(client, mentionsFromModel(seen.titles));
  const main = seen.titles.filter((title) => title.main);
  // The text already settled the one title this is about.
  if (fromText.status === "matched" || !main.length) return { ...fromText, titles, reading };
  const found = await identifyTitles(client, source, main.flatMap((title) => (title.originalTitle && title.originalTitle !== title.title ? [title, { ...title, title: title.originalTitle }] : [title])));
  const exact = found.filter((item) => item.breakdown.title >= 0.98 && item.breakdown.year > 0);
  // A post that names several titles, or a title the person typed, is for the person to settle.
  const automatic = main.length === 1 && !typed;
  if (automatic && exact.length && outcomeForScore(found[0].score) === "matched") return { ...outcome(source, found), titles, reading };
  if (automatic && !exact.length) {
    const web = await findOnWikipedia(fetcher, main[0]);
    if (web) return { source, status: "matched", candidates: [], confidence: AUTO_MATCH_THRESHOLD, web, titles, reading, incomplete: false };
  }
  const offered = new Map([...(exact.length ? exact : found), ...fromText.candidates].map((item) => [`${item.mediaType}:${item.tmdbId}`, item] as const).reverse());
  const candidates = [...offered.values()].reverse().slice(0, MAX_CANDIDATES).map((item) => ({ ...item, score: Math.min(item.score, CONFIRM_CAP) }));
  return { ...outcome(source, candidates), titles, reading };
}

/** What the post says and what was shared with it. Words that stand in both count once, also when line breaks were lost. */
function wordsOf(source: SourceDetails, input: ExtractionInput): string {
  const flat = (value: string) => value.replace(/\s+/g, " ").trim();
  const own = source.caption ?? source.description ?? source.title;
  const shared = input.text?.trim() || null;
  if (!own || !shared) return own ?? shared ?? "";
  if (flat(shared).includes(flat(own))) return shared;
  return flat(own).includes(flat(shared)) ? own : `${own}\n${shared}`;
}
/** These are about one title by nature, so nothing more is looked for once it is known. */
const ABOUT_ONE: readonly SourceKind[] = ["title_page", "trailer", "clip", "review"];

/** Reads text the person pasted: the caption, comments or a transcript. Throws when the title database is not there. */
export async function readText(text: string, kind: TextKind, deps: ExtractionDeps): Promise<{ titles: FoundTitle[]; reader: Reading["reader"] }> {
  if (!deps.tmdbApiKey) throw new TmdbUnavailableError();
  const client = createTmdbClient(deps.fetcher ?? safeFetcher, deps.tmdbApiKey);
  const seen = deps.recognise ? await recogniseText(text, kind, deps.recognise) : null;
  return { titles: await lookUpMentions(client, seen ? mentionsFromModel(seen, kind) : mentionsFromText(text, kind)), reader: seen ? "answered" : "busy" };
}

/** Top comments, through YouTube's own service. Other platforms give nobody the comments of someone else's post. */
export async function officialComments(url: string, deps: ExtractionDeps): Promise<string | null> {
  const videoId = youtubeVideoId(url);
  if (!videoId || !deps.youtubeApiKey) return null;
  const params = new URLSearchParams({ part: "snippet", videoId, maxResults: "50", order: "relevance", textFormat: "plainText", key: deps.youtubeApiKey });
  const page = await fetchJson<{ items?: Array<{ snippet?: { topLevelComment?: { snippet?: { textDisplay?: string } } } }> }>(deps.fetcher ?? safeFetcher, `https://www.googleapis.com/youtube/v3/commentThreads?${params}`);
  return page?.items?.map((item) => item.snippet?.topLevelComment?.snippet?.textDisplay?.trim()).filter(Boolean).join("\n") || null;
}
export const commentsReadable = (url: string | null, youtubeApiKey: string | null): boolean => Boolean(youtubeApiKey && url && youtubeVideoId(url));

/** The one extraction path used by every capture method, preview and retry. */
/** A title exactly as a person typed it, without looking anything up. */
export const typedExtraction = (title: string): Extraction => ({
  source: {
    caption: null, platform: "generic", kind: "social_post", url: "", canonicalUrl: null, externalId: null, title, author: null,
    description: null, thumbnailUrl: null, durationSeconds: null, publishedAt: null,
  },
  status: "unresolved", candidates: [], confidence: 0, incomplete: false,
});

export async function extractContent(input: ExtractionInput, deps: ExtractionDeps): Promise<Extraction> {
  const fetcher = deps.fetcher ?? safeFetcher;
  const shareSignals = signalsFromShareText(input.text ?? null, input.title ?? null);
  const typed = input.typedTitle?.trim() ? [structuredSignal(input.typedTitle.trim())].filter((signal): signal is TitleSignal => signal !== null) : [];

  let source: SourceDetails;
  let signals: TitleSignal[] = [];
  let ids: KnownIds = {};
  if (input.url) {
    const url = isShortLink(input.url) ? await followShortLink(fetcher, input.url) : input.url;
    const result = await extractFromProvider(url, { fetcher, youtubeApiKey: deps.youtubeApiKey });
    source = result.source;
    signals = result.signals;
    ids = result.ids;
    // Share text outranks fetched metadata, and fills in when a site refuses to be read.
    const shared = [input.title, input.text].map((value) => value?.replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim()).find(Boolean);
    if (!source.title && shared) {
      source.title = shared.match(/["“]([^"”]{1,200})["”]/)?.[1] ?? shared.slice(0, 200);
      if (source.kind === "video") source.kind = sourceKindFromText(source.title, "video");
      signals = [...signals, ...signalsFromTitle(source.title, { loose: false })];
    }
  } else {
    const title = (input.title ?? input.text ?? input.typedTitle ?? "").trim();
    const kind: SourceKind = "social_post";
    source = {
      caption: input.text?.trim() ? input.text : null, platform: "generic", kind, url: "", canonicalUrl: null, externalId: null, title: title.slice(0, 500) || null, author: null,
      description: input.text?.trim().slice(0, 5000) ?? null, thumbnailUrl: null, durationSeconds: null, publishedAt: null,
    };
    signals = signalsFromTitle(title, { loose: title.split(/\s+/).length <= 10 });
  }

  const empty = (incomplete: boolean): Extraction => ({ source, status: "unresolved", candidates: [], confidence: 0, incomplete });
  if (!deps.tmdbApiKey) return empty(true);
  const client = createTmdbClient(fetcher, deps.tmdbApiKey);
  const all = mergeSignals(typed, shareSignals, signals);
  try {
    const known = await resolveKnownId(client, ids, all);
    if (known) return { source, status: "matched", candidates: [known], confidence: 1, incomplete: false };
    const candidates = all.length ? await identifyTitles(client, source, all) : [];
    const fromText = outcome(source, candidates);
    const words = wordsOf(source, input);
    // Typed by hand, it is one title. So is a post whose title is known and that has no room for more.
    const settled = typed.length > 0 && !input.url || fromText.status === "matched" && (ABOUT_ONE.includes(source.kind) || !mayNameMore(words));
    if (settled) return fromText;
    if (!deps.recognise) return { ...fromText, titles: await lookUpMentions(client, mentionsFromText(words)), reading: { reader: "busy", picture: false, video: false } };
    if (!input.url && !input.image && !input.loadImage && !mayNameMore(words)) return fromText;
    const image = input.image ?? await input.loadImage?.() ?? null;
    return await lookAtPost(source, { ...input, image }, typed.length > 0, fromText, client, fetcher, deps.recognise);
  } catch (error) {
    if (error instanceof TmdbUnavailableError) return empty(true);
    throw error;
  }
}
