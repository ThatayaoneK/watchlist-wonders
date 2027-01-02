import { detectSourcePlatform, identifySource, imdbTitleId, normalizeSharedUrl, youtubeVideoId, type SourceKind } from "@watchmarks/shared";
import { fetchJson } from "./http";
import { absoluteHttpUrl, cleanText, decodeEntities, isoDurationSeconds, parsePage, rawText, stripTags, type PageMetadata } from "./html";
import { signalsFromCaption, signalsFromTitle, sourceKindFromText, structuredSignal } from "./signals";
import type { Fetcher, ProviderResult, SourceDetails, TitleSignal } from "./types";

export interface ProviderContext { fetcher: Fetcher; youtubeApiKey: string | null }

interface OEmbed { title?: string; html?: string; thumbnail_url?: string; author_name?: string }

/** Titles served by login walls and bot checks. They describe the wall, not the content. */
const WALL_TITLE = /^(?:instagram|facebook|tiktok(?:\s*-\s*make your day)?|x|twitter|reddit(?:\s*-\s*.*)?|youtube|netflix|log\s*in.*|login.*|sign\s*in.*|just a moment.*|attention required.*|access denied|are you a (?:human|robot).*|403 forbidden|404.*|page not found.*|error|robot check|before you continue.*|netflix.*watch tv shows online.*)$/i;

function sourceFor(url: string, kind: SourceKind): SourceDetails {
  const identity = identifySource(normalizeSharedUrl(url));
  return {
    platform: identity.platform, kind, url, canonicalUrl: identity.externalId ? identity.canonicalUrl : null, externalId: identity.externalId,
    title: null, author: null, description: null, thumbnailUrl: null, durationSeconds: null, publishedAt: null,
  };
}

async function loadPage(fetcher: Fetcher, url: string): Promise<{ page: PageMetadata; url: string } | null> {
  try {
    const response = await fetcher(url, { timeoutMs: 8000 });
    if (response.status < 200 || response.status >= 300) return null;
    const page = parsePage(response.text(), response.url);
    if (page.title && WALL_TITLE.test(page.title)) return null;
    return { page, url: response.url };
  } catch {
    return null;
  }
}

const compact = (signals: Array<TitleSignal | null>): TitleSignal[] => signals.filter((signal): signal is TitleSignal => signal !== null);

async function youtube(url: string, context: ProviderContext): Promise<ProviderResult> {
  const id = youtubeVideoId(url);
  const source = sourceFor(url, "video");
  if (!id) return webpage(url, context);
  if (context.youtubeApiKey) {
    const params = new URLSearchParams({ id, part: "snippet,contentDetails", key: context.youtubeApiKey });
    const data = await fetchJson<{ items?: Array<{ snippet?: Record<string, unknown>; contentDetails?: { duration?: string } }> }>(
      context.fetcher, `https://www.googleapis.com/youtube/v3/videos?${params}`);
    const item = data?.items?.[0];
    if (item?.snippet) {
      const thumbs = (item.snippet.thumbnails ?? {}) as Record<string, { url?: string } | undefined>;
      source.title = cleanText(item.snippet.title, 500);
      source.author = cleanText(item.snippet.channelTitle, 200);
      source.description = cleanText(item.snippet.description);
      source.caption = typeof item.snippet.description === "string" && item.snippet.description.trim() ? item.snippet.description.slice(0, 20_000) : null;
      source.thumbnailUrl = absoluteHttpUrl((thumbs.maxres ?? thumbs.standard ?? thumbs.high ?? thumbs.medium)?.url, url);
      source.publishedAt = cleanText(item.snippet.publishedAt, 40);
      source.durationSeconds = isoDurationSeconds(item.contentDetails?.duration);
    }
  }
  if (!source.title) {
    const embed = await fetchJson<OEmbed>(context.fetcher, `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, 6000);
    source.title = cleanText(embed?.title, 500);
    source.author = cleanText(embed?.author_name, 200);
    source.thumbnailUrl = absoluteHttpUrl(embed?.thumbnail_url, url);
  }
  source.kind = sourceKindFromText(source.title, "video");
  const imdbId = source.description ? imdbTitleId(source.description) : null;
  return {
    source,
    signals: signalsFromTitle(source.title, { loose: source.kind !== "video" }),
    // A link in a trailer's own description names its title. In a list or vlog it is only one of many.
    ids: imdbId && source.kind === "trailer" ? { imdbId } : {},
  };
}

interface TikTokVideo { caption: string | null; author: string | null; cover: string | null }

const object = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});

/** Reads the data TikTok puts in the page it offers for embedding a public video. Anything unexpected counts as missing. */
export function parseTikTokEmbed(html: string, videoId: string): TikTokVideo | null {
  const json = html.match(/<script[^>]*\bid="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!json) return null;
  let pages: Record<string, unknown>;
  try { pages = object(object(object(JSON.parse(json)).source).data); } catch { return null; }
  for (const page of Object.values(pages)) {
    const video = object(object(page).videoData);
    const item = object(video.itemInfos);
    if (String(item.id) !== videoId) continue;
    const covers = [item.covers, item.coversOrigin].flatMap((value) => (Array.isArray(value) ? value : []));
    return {
      caption: rawText(item.text),
      author: cleanText(object(video.authorInfos).uniqueId, 200),
      cover: covers.map((value) => absoluteHttpUrl(typeof value === "string" ? value : null, "https://www.tiktok.com/")).find(Boolean) ?? null,
    };
  }
  return null;
}

/**
 * TikTok's oEmbed answer has only a player since late 2026, so the caption and cover come from the public embed page.
 * The owner of this project allowed that one page on 2027-01-02; nothing else of TikTok is read. It turns some requests away at random.
 */
async function tiktokEmbed(fetcher: Fetcher, videoId: string | null): Promise<TikTokVideo | null> {
  for (let attempt = 0; videoId && attempt < 3; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    try {
      const response = await fetcher(`https://www.tiktok.com/embed/v2/${videoId}`, { timeoutMs: 5000 });
      if (response.status === 200) return parseTikTokEmbed(response.text(), videoId);
      if (response.status !== 429 && response.status < 500) return null;
    } catch {
      return null;
    }
  }
  return null;
}

/** TikTok, X and Reddit publish official oEmbed endpoints; the page's own metadata fills gaps. */
async function socialPost(url: string, context: ProviderContext): Promise<ProviderResult> {
  const platform = detectSourcePlatform(url);
  const source = sourceFor(url, "social_post");
  const endpoint = { tiktok: "https://www.tiktok.com/oembed?url=", x: "https://publish.twitter.com/oembed?omit_script=true&url=", reddit: "https://www.reddit.com/oembed?url=" }[platform as string];
  const [embed, loaded, tiktok] = await Promise.all([
    endpoint ? fetchJson<OEmbed>(context.fetcher, `${endpoint}${encodeURIComponent(url)}`, 6000) : Promise.resolve(null),
    platform === "tiktok" ? null : loadPage(context.fetcher, url),
    platform === "tiktok" ? tiktokEmbed(context.fetcher, source.externalId) : null,
  ]);
  const page = loaded?.page ?? null;
  const quote = platform === "x" ? embed?.html?.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] : null;
  const pageCaption = page?.rawTitle?.trim().match(/^.{1,120}?\son\s(?:Instagram|Facebook|TikTok|X|Threads)\s*:\s*["“]?([\s\S]+?)["”]?$/i)?.[1] ?? null;
  const caption = quote ? decodeEntities(stripTags(quote)).trim() : rawText(embed?.title) ?? tiktok?.caption ?? pageCaption ?? page?.rawDescription ?? page?.description ?? page?.title ?? null;
  source.caption = caption;
  source.author = cleanText(embed?.author_name, 200) ?? tiktok?.author ?? page?.author ?? cleanText(page?.title?.match(/^(.{1,120}?)\son\s(?:Instagram|Facebook|TikTok|X)\b/i)?.[1], 200);
  source.description = cleanText(caption) ?? page?.description ?? null;
  source.title = source.description ? shorten(source.description.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim() || source.description) : null;
  source.thumbnailUrl = absoluteHttpUrl(embed?.thumbnail_url, url) ?? tiktok?.cover ?? page?.image ?? null;
  source.publishedAt = page?.publishedAt ?? null;
  source.durationSeconds = page?.durationSeconds ?? null;
  const signals = platform === "reddit" ? signalsFromTitle(source.title, { loose: false }) : [];
  return { source, signals: [...signals, ...signalsFromCaption(caption)], ids: {} };
}

function shorten(value: string, limit = 120): string {
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit).replace(/\s+\S*$/, "");
  return `${cut || value.slice(0, limit)}…`;
}

/** IMDb, Netflix, Letterboxd and Rotten Tomatoes pages describe exactly one title. */
async function titlePage(url: string, context: ProviderContext): Promise<ProviderResult> {
  const source = sourceFor(url, "title_page");
  const imdbId = imdbTitleId(url);
  if (imdbId) return { source, signals: [], ids: { imdbId } };
  const path = new URL(url).pathname;
  const typeFromPath = source.platform === "letterboxd" ? "movie" as const
    : source.platform === "rottentomatoes" ? (path.startsWith("/tv/") ? "tv" as const : path.startsWith("/m/") ? "movie" as const : null) : null;
  const isTitlePath = source.externalId !== null || typeFromPath !== null && /^\/(?:m|tv|film)\/[^/]+/.test(path);
  if (!isTitlePath) return webpage(url, context);

  const loaded = await loadPage(context.fetcher, url);
  const page = loaded?.page;
  if (page) Object.assign(source, { title: page.title, description: page.description, thumbnailUrl: page.image });
  if (page?.structured) return { source, ids: page.structured.imdbId ? { imdbId: page.structured.imdbId } : {}, signals: structured(page) };
  if (page?.title) {
    const name = page.title.replace(/^Watch\s+/i, "").replace(/\s*[|•·]\s*(?:Netflix|Rotten Tomatoes|Letterboxd).*$/i, "").replace(/\s+directed by.*$/i, "").replace(/^‎+/, "");
    return { source, ids: {}, signals: compact([structuredSignal(name, { mediaType: typeFromPath })]) };
  }
  const slug = path.match(/^\/(?:m|tv|film)\/([^/]+)/)?.[1];
  if (!slug) return { source, signals: [], ids: {} };
  const words = decodeURIComponent(slug).replace(/^\d{6,}[-_]/, "").replace(/[-_]+/g, " ");
  const year = words.match(/^(.+\D)\s((?:19|20)\d{2})$/);
  // A slug drops punctuation and accents, so it stays a pattern, not a structured title.
  const signal = structuredSignal(year?.[1] ?? words, { mediaType: typeFromPath, year: year ? Number(year[2]) : null });
  return { source, ids: {}, signals: compact([signal && { ...signal, strength: "pattern" }]) };
}

function structured(page: PageMetadata): TitleSignal[] {
  const item = page.structured;
  if (!item) return [];
  const signal = structuredSignal(item.title, { year: item.year, mediaType: item.mediaType });
  return compact([signal && { ...signal, season: item.season ?? signal.season, episode: item.episode ?? signal.episode }]);
}

const ABOUT_SCREEN = /\b(movies?|films?|trailers?|teaser|tv|series|season|episodes?|documentary|netflix|hbo|streaming|box office|cinema|imdb)\b/i;

async function webpage(url: string, context: ProviderContext): Promise<ProviderResult> {
  const tmdb = url.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
  const source = sourceFor(url, "website");
  if (tmdb) return { source: { ...source, kind: "title_page" }, signals: [], ids: { tmdb: { mediaType: tmdb[1] as "movie" | "tv", id: Number(tmdb[2]) } } };
  const loaded = await loadPage(context.fetcher, url);
  if (!loaded) return { source, signals: [], ids: {} };
  const { page } = loaded;
  Object.assign(source, {
    canonicalUrl: page.canonicalUrl, title: page.title, description: page.description, caption: page.rawDescription ?? page.description, thumbnailUrl: page.image,
    author: page.author, publishedAt: page.publishedAt, durationSeconds: page.durationSeconds,
  });
  if (page.structured) return { source: { ...source, kind: "title_page" }, signals: structured(page), ids: page.structured.imdbId ? { imdbId: page.structured.imdbId } : {} };
  const ogMedia = page.ogType?.match(/^video\.(movie|tv_show|episode)$/)?.[1];
  if (ogMedia && page.title) {
    return { source: { ...source, kind: "title_page" }, ids: {}, signals: compact([structuredSignal(page.title, { mediaType: ogMedia === "movie" ? "movie" : "tv" })]) };
  }
  const base: SourceKind = page.ogType === "article" || page.publishedAt ? "article" : page.ogType?.startsWith("video") ? "video" : "website";
  // Review and trailer wording only counts on pages about film or TV, so "phone review" is not a movie.
  const aboutScreen = ABOUT_SCREEN.test(`${page.title ?? ""} ${page.description ?? ""}`);
  source.kind = aboutScreen ? sourceKindFromText(page.title, base) : base;
  const signals = aboutScreen ? signalsFromTitle(page.title, { loose: false }) : [];
  return { source, ids: {}, signals: /\bWikipedia\s*$/.test(page.title ?? "") ? signals : signals.map((signal) => ({ ...signal, strength: signal.year ? signal.strength : "mention" })) };
}

export async function extractFromProvider(url: string, context: ProviderContext): Promise<ProviderResult> {
  switch (detectSourcePlatform(url)) {
    case "youtube": return youtube(url, context);
    case "tiktok": case "x": case "reddit": case "instagram": case "facebook": return socialPost(url, context);
    case "imdb": case "netflix": case "letterboxd": case "rottentomatoes": return titlePage(url, context);
    default: return webpage(url, context);
  }
}
