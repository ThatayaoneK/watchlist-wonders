import type { PostTitleMethod } from "@watchmarks/shared";
import { AUTO_MATCH_THRESHOLD, SELECTION_THRESHOLD } from "../resolution/scoreCandidates";
import { normalizeForMatch, rankTitles, scoreTitle, type ScoredTitle } from "./match";
import { signalsFromCaption, tidyTitle } from "./signals";
import type { RecognisedTitle, TextKind } from "./recognise";
import type { TmdbClient, TmdbTitle } from "./tmdb";
import type { MediaKind, TitleSignal } from "./types";

/** One title that a post names, before it is looked up. */
export interface Mention extends TitleSignal { mention: string; originalTitle: string | null; method: PostTitleMethod; main: boolean }

export interface FoundTitle {
  mention: string;
  title: string;
  mediaType: MediaKind | null;
  year: number | null;
  method: PostTitleMethod;
  main: boolean;
  confidence: number;
  /** The title database has exactly this title, and nothing else fits as well. */
  certain: boolean;
  /** Best first. Empty when the database has nothing like it. */
  candidates: TmdbTitle[];
}

export const MAX_MENTIONS = 50;
const MARK = /^\s*(?:\(?\d{1,2}\s*[.):\]]|\d{1,2}\uFE0F?\u20E3|[-–—•*·▪◦●○‣➤➡→✓✔]|\p{Extended_Pictographic}\uFE0F?)\s*/u;
const NOT_A_TITLE = /^(follow|like|save|share|comment|link|watch|tag|subscribe|credit|part|dm|streaming|available|genre|cast|starring|director|directed|rating|plot|year|where)\b/i;
const LIST_LENGTH = 10;

/** "3. Dark (2017) - a time travel series" names Dark. */
function fromLine(line: string): { mention: string; title: string; year: number | null } | null {
  let text = line;
  for (let marks = 0; marks < 3 && MARK.test(text); marks += 1) text = text.replace(MARK, "");
  const mention = text.replace(/#\S+/g, "").split(/\s+[-–—|]\s*|\s*[|•]\s*/)[0].trim();
  const year = mention.match(/[([]\s*((?:19|20)\d{2})(?:\s*[–-]\s*(?:\d{4}|present)?)?\s*[)\]]/i)?.[1];
  const title = tidyTitle(mention.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "));
  if (!title || title.length > 80 || title.split(" ").length > LIST_LENGTH || !/[\p{L}\p{N}]/u.test(title) || /[:?]$/.test(mention) || /https?:|@/.test(mention) || NOT_A_TITLE.test(title)) return null;
  return { mention, title, year: year ? Number(year) : null };
}

/**
 * The titles in clear lists, found without a model: numbered, bulleted or with an emoji, the lines under "...:", and
 * names with a year. One marked line is not a list, so at least two are needed.
 */
export function mentionsFromText(text: string | null, method: PostTitleMethod = "caption"): Mention[] {
  if (!text) return [];
  // Some sites give a caption on one line: "1. Dark 2. Severance 3. Lost".
  const numbers = [...text.matchAll(/(?:^|\s)(\d{1,2})[.)]\s+(?=\S)/g)].map((match) => Number(match[1]));
  const inOrder = numbers.length > 1 && numbers.every((value, index) => index === 0 || value === numbers[index - 1] + 1);
  const lines = (inOrder ? text.replace(/(\S)\s+(?=\d{1,2}[.)]\s+\S)/g, "$1\n") : text).split(/\r?\n/).map((line) => line.trim());
  const marked = lines.filter((line) => MARK.test(line));
  const header = lines.findIndex((line) => /:\s*["”]?\s*\p{Extended_Pictographic}*\uFE0F?$/u.test(line) && !MARK.test(line));
  const under: string[] = [];
  if (header >= 0) for (const line of lines.slice(header + 1)) { if (line && !/^#/.test(line)) under.push(line); else if (under.length) break; }
  const list = [marked, under].map((items) => items.flatMap((line) => fromLine(line) ?? [])).sort((a, b) => b.length - a.length)[0];
  const named = signalsFromCaption(text).filter((signal) => signal.strength !== "mention" && signal.year !== null);
  const base = { originalTitle: null, mediaType: null, season: null, episode: null, method, main: true, strength: "pattern" as const };
  const listed = list.length > 1 ? list : [];
  const known = new Set(listed.map((item) => normalizeForMatch(item.title)));
  const apart = named.map((signal) => ({ ...signal, title: signal.title.replace(MARK, "") })).filter((signal) => !known.has(normalizeForMatch(signal.title)));
  return unique([...listed.map((item) => ({ ...base, ...item })), ...apart.map((signal) => ({ ...base, ...signal, mention: signal.title }))]);
}

function unique(mentions: Mention[]): Mention[] {
  const seen = new Set<string>();
  return mentions.filter((item) => {
    const key = `${normalizeForMatch(item.title)}|${item.mediaType ?? ""}|${item.year ?? ""}`;
    return !seen.has(key) && Boolean(seen.add(key));
  }).slice(0, MAX_MENTIONS);
}

/** `text` is set for words the person pasted, which are not the post's own. */
export function mentionsFromModel(titles: RecognisedTitle[], text: TextKind | null = null): Mention[] {
  const method = ({ seenIn }: RecognisedTitle, video: boolean): PostTitleMethod => text ?? (seenIn === "caption" ? "caption" : video ? "video" : "picture");
  return unique(titles.map((title) => ({
    ...title, method: method(title, title.seenIn === "speech"),
    // Two guesses about one scene are not a list of two.
    main: title.main && title.seenIn !== "scene",
  })));
}

const LISTING = /\b(?:\d{1,2}|top|best|these|few|several|three|four|five|six|seven|eight|nine|ten|my)\s+(?:[\w'’-]+\s+){0,4}?(?:movies?|films?|series|(?:tv\s*)?shows?|dramas?|k-?dramas?|anime|documentar(?:y|ies)|sitcoms?|thrillers?|titles)\b/i;
/** Long enough to name something besides the title that was found. */
const MUCH_TEXT = 160;

/** One title is settled by the text. This says whether the text could name more. */
export function mayNameMore(text: string | null): boolean {
  const words = (text ?? "").replace(/https?:\/\/\S+|#\S+/g, " ").replace(/\s+/g, " ").trim();
  return words.length > MUCH_TEXT || LISTING.test(words) || mentionsFromText(text).length > 1;
}

const exact = (entry: ScoredTitle | undefined): boolean => entry !== undefined && entry.breakdown.title >= 0.98;

async function lookUp(client: TmdbClient, mention: Mention): Promise<FoundTitle> {
  const signals: TitleSignal[] = [mention, ...(mention.originalTitle && mention.originalTitle !== mention.title ? [{ ...mention, title: mention.originalTitle }] : [])];
  const context = { description: null, publishedYear: null };
  const found = (await Promise.all(signals.map(async (signal) => ({ signal, items: await client.search(signal.title, signal) }))));
  const score = (items: TmdbTitle[]) => signals.flatMap((signal) => items.map((item) => scoreTitle(signal, item, context)));
  const items = [...new Map(found.flatMap((entry) => entry.items).map((item) => [`${item.mediaType}:${item.tmdbId}`, item])).values()];
  let ranked = rankTitles(score(items));
  if (ranked.length && !exact(ranked[0])) {
    // The post can use the name a title has in another country.
    const known = new Map(await Promise.all(ranked.slice(0, 3).map(async ({ item }) =>
      [item, { ...item, alternativeTitles: await client.alternativeTitles(item.mediaType, item.tmdbId) }] as const)));
    ranked = rankTitles(score(items.map((item) => known.get(item) ?? item)));
  }
  const [top] = ranked;
  const fits = top !== undefined && top.score >= SELECTION_THRESHOLD;
  return {
    mention: mention.mention, title: mention.title, mediaType: mention.mediaType, year: mention.year, method: mention.method, main: mention.main,
    confidence: fits ? top.score : 0,
    certain: fits && top.score >= AUTO_MATCH_THRESHOLD,
    candidates: fits ? ranked.slice(0, 5).map((entry) => entry.item) : [],
  };
}

const AT_ONCE = 6;

/** Looks up every title on its own, so that one unclear title never makes the others unclear. */
export async function lookUpMentions(client: TmdbClient, mentions: Mention[]): Promise<FoundTitle[]> {
  const found: FoundTitle[] = [];
  for (let start = 0; start < mentions.length; start += AT_ONCE) found.push(...await Promise.all(mentions.slice(start, start + AT_ONCE).map((mention) => lookUp(client, mention))));
  const seen = new Set<string>();
  return found.filter((item) => {
    const [match] = item.candidates;
    const key = match ? `${match.mediaType}:${match.tmdbId}` : `name:${normalizeForMatch(item.title)}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}
