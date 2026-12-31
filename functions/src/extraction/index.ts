import { isShortLink, type SourceKind } from "@watchmarks/shared";
import { safeFetcher } from "./http";
import { yearFrom } from "./html";
import { CONFIRM_CAP, rankTitles, scoreTitle, type ScoredTitle } from "./match";
import { extractFromProvider } from "./providers";
import { findOnWikipedia, recogniseTitles, type Picture, type RecogniseDeps, type WebTitle } from "./recognise";
import { signalsFromShareText, signalsFromTitle, sourceKindFromText, structuredSignal } from "./signals";
import { createTmdbClient, TmdbUnavailableError, type TmdbClient, type TmdbDetails, type TmdbEpisode, type TmdbTitle } from "./tmdb";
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
  /** True when the title database could not be reached, so trying again can help. */
  incomplete: boolean;
}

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
  if (!seen) return input.image && !fromText.candidates.length ? { ...fromText, incomplete: true } : fromText;
  if (!seen.length) return fromText;
  const found = await identifyTitles(client, source, seen.flatMap((title) => (title.originalTitle && title.originalTitle !== title.title ? [title, { ...title, title: title.originalTitle }] : [title])));
  const exact = found.filter((item) => item.breakdown.title >= 0.98 && item.breakdown.year > 0);
  // A post that names several titles, or a title the person typed, is for the person to settle.
  const automatic = seen.length === 1 && !typed;
  if (automatic && exact.length && outcomeForScore(found[0].score) === "matched") return outcome(source, found);
  if (automatic && !exact.length) {
    const web = await findOnWikipedia(fetcher, seen[0]);
    if (web) return { source, status: "matched", candidates: [], confidence: AUTO_MATCH_THRESHOLD, web, incomplete: false };
  }
  const offered = new Map([...(exact.length ? exact : found), ...fromText.candidates].map((item) => [`${item.mediaType}:${item.tmdbId}`, item] as const).reverse());
  const candidates = [...offered.values()].reverse().slice(0, MAX_CANDIDATES).map((item) => ({ ...item, score: Math.min(item.score, CONFIRM_CAP) }));
  return outcome(source, candidates);
}

/** The one extraction path used by every capture method, preview and retry. */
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
      platform: "generic", kind, url: "", canonicalUrl: null, externalId: null, title: title.slice(0, 500) || null, author: null,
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
    if (fromText.status === "matched" || !deps.recognise || (!input.url && !input.image && !input.loadImage)) return fromText;
    const image = input.image ?? await input.loadImage?.() ?? null;
    return await lookAtPost(source, { ...input, image }, typed.length > 0, fromText, client, fetcher, deps.recognise);
  } catch (error) {
    if (error instanceof TmdbUnavailableError) return empty(true);
    throw error;
  }
}
