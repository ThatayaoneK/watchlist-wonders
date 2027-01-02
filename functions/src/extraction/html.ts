import type { MediaKind } from "./types";

const ENTITIES: Record<string, string> = {
  amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", eacute: "é", middot: "·", bull: "•",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] !== "#") return ENTITIES[entity.toLowerCase()] ?? match;
    const code = entity[1].toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : match;
  });
}

export function cleanText(value: unknown, maxLength = 5000): string | null {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value).replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, maxLength) : null;
}

/** Keeps line breaks and spacing, which lists in captions depend on. */
export function rawText(value: unknown, maxLength = 20_000): string | null {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value);
  return text.trim() ? text.slice(0, maxLength) : null;
}

export const stripTags = (value: string): string => value.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ");

export function absoluteHttpUrl(value: unknown, base: string): string | null {
  const text = cleanText(value, 2048);
  if (!text) return null;
  try {
    const url = new URL(text, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export interface StructuredTitle {
  title: string;
  year: number | null;
  mediaType: MediaKind;
  season: number | null;
  episode: number | null;
  imdbId: string | null;
}

export interface PageMetadata {
  title: string | null;
  description: string | null;
  /** The same two with their line breaks. */
  rawTitle: string | null;
  rawDescription: string | null;
  image: string | null;
  canonicalUrl: string | null;
  ogType: string | null;
  author: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  structured: StructuredTitle | null;
}

type Json = Record<string, unknown>;

function attributes(tag: string): Json & Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    result[match[1].toLowerCase()] ??= match[2] ?? match[3] ?? match[4] ?? "";
  }
  return result;
}

function jsonLdObjects(html: string): Json[] {
  const objects: Json[] = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 6 || !node || typeof node !== "object" || objects.length > 200) return;
    if (Array.isArray(node)) { node.forEach((item) => visit(item, depth + 1)); return; }
    objects.push(node as Json);
    visit((node as Json)["@graph"], depth + 1);
    visit((node as Json).mainEntity, depth + 1);
  };
  for (const match of html.matchAll(/<script[^>]+type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1].replace(/^\s*\/\*.*?\*\/|\/\*.*?\*\/\s*$/g, "").trim()), 0); } catch { /* ignore invalid blocks */ }
  }
  return objects;
}

const typesOf = (value: Json): string[] => [value["@type"]].flat().filter((type): type is string => typeof type === "string");
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const integer = (value: unknown): number | null => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
};

export function yearFrom(value: unknown): number | null {
  const match = typeof value === "string" || typeof value === "number" ? String(value).match(/\b(18[89]\d|19\d{2}|20\d{2})\b/) : null;
  return match ? Number(match[1]) : null;
}

export function isoDurationSeconds(value: unknown): number | null {
  const match = typeof value === "string" ? value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?)?$/) : null;
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return days * 86400 + hours * 3600 + minutes * 60 + seconds || null;
}

function firstImage(value: unknown): unknown {
  if (Array.isArray(value)) return firstImage(value[0]);
  if (value && typeof value === "object") return (value as Json).url ?? (value as Json).contentUrl;
  return value;
}

function structuredTitle(objects: Json[]): StructuredTitle | null {
  for (const item of objects) {
    const types = typesOf(item);
    const imdbId = JSON.stringify([item.sameAs, item.url]).match(/\btt\d{5,12}\b/)?.[0] ?? null;
    const year = yearFrom(item.datePublished) ?? yearFrom(item.dateCreated) ?? yearFrom(item.startDate) ?? yearFrom(record(item.releasedEvent).startDate);
    if (types.includes("TVEpisode")) {
      const title = cleanText(record(item.partOfSeries).name, 300);
      if (title) return { title, year: null, mediaType: "tv", imdbId: null, season: integer(record(item.partOfSeason).seasonNumber), episode: integer(item.episodeNumber) };
    }
    const mediaType = types.includes("Movie") ? "movie" as const : types.some((type) => type === "TVSeries" || type === "TVSeason") ? "tv" as const : null;
    const title = mediaType === "tv" && types.includes("TVSeason")
      ? cleanText(record(item.partOfSeries).name, 300) ?? cleanText(item.name, 300)
      : cleanText(item.name, 300);
    if (mediaType && title) return { title, year, mediaType, imdbId, season: null, episode: null };
  }
  return null;
}

/** Open Graph first, then Twitter cards, JSON-LD and plain HTML. */
export function parsePage(html: string, baseUrl: string): PageMetadata {
  const meta = new Map<string, string>();
  const links = new Map<string, string>();
  const markup = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const match of markup.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const key = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content);
  }
  for (const match of markup.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    for (const rel of (attrs.rel ?? "").toLowerCase().split(/\s+/)) if (rel && attrs.href && !links.has(rel)) links.set(rel, attrs.href);
  }
  const objects = jsonLdObjects(markup);
  const content = objects.find((item) => typesOf(item).some((type) => /^(Movie|TVSeries|TVEpisode|TVSeason|VideoObject|\w*Article|BlogPosting|Review)$/.test(type))) ?? {};
  const first = (...keys: string[]) => keys.map((key) => cleanText(meta.get(key))).find(Boolean) ?? null;
  const author = record([content.author].flat()[0]);
  const raw = (...keys: string[]) => keys.map((key) => rawText(meta.get(key))).find(Boolean) ?? null;
  return {
    rawTitle: raw("og:title", "twitter:title"),
    rawDescription: raw("og:description", "twitter:description", "description"),
    title: (first("og:title", "twitter:title") ?? cleanText(content.headline) ?? cleanText(content.name)
      ?? cleanText(markup.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]))?.slice(0, 500) ?? null,
    description: first("og:description", "twitter:description") ?? cleanText(content.description) ?? first("description"),
    image: absoluteHttpUrl(first("og:image:secure_url", "og:image:url", "og:image", "twitter:image", "twitter:image:src") ?? firstImage(content.image ?? content.thumbnailUrl) ?? links.get("image_src"), baseUrl),
    canonicalUrl: absoluteHttpUrl(links.get("canonical") ?? meta.get("og:url"), baseUrl),
    ogType: first("og:type")?.toLowerCase() ?? null,
    author: first("author", "article:author_name") ?? cleanText(author.name, 200),
    publishedAt: first("article:published_time", "datepublished") ?? cleanText(content.datePublished ?? content.uploadDate, 40),
    durationSeconds: isoDurationSeconds(content.duration),
    structured: structuredTitle(objects),
  };
}
