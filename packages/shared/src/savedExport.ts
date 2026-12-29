import { normalizeSharedUrl } from "./capture";
import { detectSourcePlatform } from "./urls";

export interface SavedExportItem {
  url: string;
  title: string | null;
  /** The collection name used on the social platform, when the export has one. */
  collection: string | null;
}

const MAX_ITEMS = 5000;
const POST_PATH = /\/(?:p|reel|reels|tv|posts|videos|watch|share|permalink\.php|story\.php|photo|photos|groups)(?:[/?.]|$)/;

function isSavedLink(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const platform = detectSourcePlatform(value);
    // Exports also hold links to profiles and help pages, which nobody saved.
    return platform === "instagram" || platform === "facebook" ? POST_PATH.test(url.pathname) || url.hostname === "fb.watch" : platform !== "generic";
  } catch {
    return false;
  }
}

/** Meta writes UTF-8 bytes as separate characters in its JSON exports. */
function repairText(value: string): string {
  const codes = [...value].map((char) => char.charCodeAt(0));
  if (!codes.some((code) => code > 0x7f) || codes.some((code) => code > 0xff)) return value;
  try {
    return decodeURIComponent(codes.map((code) => `%${code.toString(16).padStart(2, "0")}`).join(""));
  } catch {
    return value;
  }
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? repairText(value.trim()).slice(0, 300) : null);

/** Reads a name only from the field that Instagram labels "Name", never by guessing. */
function labelledName(node: Json): string | null {
  const map = record(node.string_map_data);
  const name = record(map?.Name);
  return name && !name.href ? text(name.value) : null;
}

function walk(node: unknown, found: SavedExportItem[], context: { title: string | null; collection: string | null }, depth = 0): void {
  if (depth > 12 || found.length >= MAX_ITEMS) return;
  if (Array.isArray(node)) {
    let collection = context.collection;
    for (const item of node) {
      // Instagram lists a collection's name first and its posts after it.
      const name = record(item) ? labelledName(item as Json) : null;
      const hasLink = JSON.stringify(item ?? null).includes("http");
      if (name && !hasLink) collection = name;
      walk(item, found, { ...context, collection }, depth + 1);
    }
    return;
  }
  const value = record(node);
  if (!value) return;
  const title = text(value.title) ?? text(value.name) ?? context.title;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === "string" && /^(?:href|url|uri|link)$/i.test(key) && isSavedLink(child)) {
      found.push({ url: child, title, collection: context.collection });
    } else if (child && typeof child === "object") {
      walk(child, found, { title, collection: context.collection }, depth + 1);
    }
  }
}

const decodeHtml = (value: string): string => value.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/**
 * Reads the saved-items file from the "Download your information" export that
 * Instagram and Facebook give to the account owner. Accepts JSON and HTML.
 */
export function parseSavedExport(content: string): SavedExportItem[] {
  const found: SavedExportItem[] = [];
  const body = content.replace(/^\uFEFF/, "").trim();
  if (/^[[{]/.test(body)) walk(JSON.parse(body), found, { title: null, collection: null });
  else {
    for (const match of body.matchAll(/<a\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
      const url = decodeHtml(match[1] ?? match[2]);
      if (isSavedLink(url) && found.length < MAX_ITEMS) found.push({ url, title: null, collection: null });
    }
  }
  const byUrl = new Map<string, SavedExportItem>();
  for (const item of found) {
    const key = normalizeSharedUrl(item.url);
    const known = byUrl.get(key);
    if (!known) byUrl.set(key, item);
    else byUrl.set(key, { ...known, title: known.title ?? item.title, collection: known.collection ?? item.collection });
  }
  return [...byUrl.values()];
}
