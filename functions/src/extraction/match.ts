import type { TmdbTitle } from "./tmdb";
import type { TitleSignal } from "./types";
import { AUTO_MATCH_THRESHOLD } from "../resolution/scoreCandidates";

/** Highest score a match can reach when a person should look at it first. */
export const CONFIRM_CAP = 0.89;

export interface ScoredTitle {
  item: TmdbTitle;
  signal: TitleSignal;
  score: number;
  breakdown: { title: number; year: number; type: number; overview: number; total: number };
}

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };

export function normalizeForMatch(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\b[ivx]{2,4}\b/g, (word) => ROMAN[word] ?? word)
    .replace(/\bpart (one|two|three)\b/g, (_match, word: string) => `part ${{ one: 1, two: 2, three: 3 }[word]}`)
    .replace(/^(the|a|an) (?=\S)/, "");
}

export function titleSimilarity(left: string, right: string): number {
  const a = normalizeForMatch(left);
  const b = normalizeForMatch(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Hashtags lose their spaces, so "pastlives" still equals "past lives".
  if (a.replace(/ /g, "") === b.replace(/ /g, "")) return 0.98;
  const x = new Set(a.split(" "));
  const y = new Set(b.split(" "));
  const shared = [...x].filter((token) => y.has(token)).length;
  return Math.min(0.9, (2 * shared) / (x.size + y.size));
}

const STOP = new Set("the a an and or of to in on for with is are was his her their this that from by at as it who when".split(" "));
function overviewOverlap(left: string | null, right: string | null): number | null {
  if (!left || !right) return null;
  const words = (value: string) => new Set(normalizeForMatch(value).split(" ").filter((word) => word.length > 3 && !STOP.has(word)));
  const a = words(left);
  const b = words(right);
  if (a.size < 6 || b.size < 6) return null;
  return Math.min(1, [...b].filter((word) => a.has(word)).length / Math.min(a.size, b.size) * 2);
}

export function scoreTitle(signal: TitleSignal, item: TmdbTitle, context: { description: string | null; publishedYear: number | null }): ScoredTitle {
  const title = Math.max(...[item.title, item.originalTitle, ...item.alternativeTitles]
    .filter((value): value is string => Boolean(value)).map((value) => titleSimilarity(signal.title, value)));
  let year = 0.6;
  if (item.year && signal.year) {
    const gap = Math.abs(item.year - signal.year);
    year = gap === 0 ? 1 : gap === 1 ? 0.75 : 0;
  } else if (item.year && context.publishedYear && signal.strength !== "mention" && item.mediaType === "movie") {
    // A trailer is published around release. An old film can still be posted today, so distance is not evidence against.
    const lead = item.year - context.publishedYear;
    if (lead >= 0 && lead <= 1) year = 0.9;
  }
  const type = signal.mediaType ? (signal.mediaType === item.mediaType ? 1 : 0) : 0.6;
  const overview = overviewOverlap(context.description, item.description);
  const total = title * 0.72 + year * 0.18 + type * 0.07 + (overview ?? 0.5) * 0.03;
  return { item, signal, score: total, breakdown: { title, year, type, overview: overview ?? 0.5, total } };
}

const WELL_KNOWN_VOTES = 50;

/**
 * Ranks candidates and decides how sure the best one is. The automatic range is
 * only reachable with strong evidence and no equally good rival.
 */
export function rankTitles(scored: ScoredTitle[]): ScoredTitle[] {
  const best = new Map<string, ScoredTitle>();
  for (const entry of scored) {
    const key = `${entry.item.mediaType}:${entry.item.tmdbId}`;
    const current = best.get(key);
    if (!current || strengthAdjusted(entry) > strengthAdjusted(current)) best.set(key, entry);
  }
  const ranked = [...best.values()].sort((a, b) => {
    const evidence = withoutOverview(b) - withoutOverview(a);
    return Math.abs(evidence) > 0.0001 ? evidence : namesakeOrder(b) - namesakeOrder(a) || b.item.voteCount - a.item.voteCount;
  });
  const top = ranked[0];
  if (!top) return [];

  const exact = (entry: ScoredTitle) => entry.breakdown.title >= 0.98;
  // Same evidence, same title: only a far better known namesake settles it.
  const rivals = ranked.slice(1).filter((entry) => exact(entry) && top.score - entry.score < 0.05
    && entry.item.voteCount * 20 >= top.item.voteCount);
  const yearProven = top.breakdown.year === 1;
  const strong = top.signal.strength !== "mention";
  let score = top.score;
  if (exact(top) && strong && !rivals.length && !yearProven && top.breakdown.year > 0 && top.item.voteCount >= WELL_KNOWN_VOTES) score += 0.03;
  const conflict = top.breakdown.type === 0 || top.breakdown.year === 0;
  const namesSeveral = new Set(ranked.filter((entry) => exact(entry) && entry.signal.strength !== "mention" && entry.breakdown.year === 1)
    .map((entry) => normalizeForMatch(entry.signal.title))).size > 1;
  if (!strong || !exact(top) || conflict || rivals.length || namesSeveral) score = Math.min(score, CONFIRM_CAP);

  const finish = (entry: ScoredTitle, value: number): ScoredTitle => {
    const rounded = Number(Math.max(0, Math.min(1, value)).toFixed(3));
    return { ...entry, score: rounded, breakdown: { ...entry.breakdown, total: rounded } };
  };
  return [finish(top, score), ...ranked.slice(1).map((entry) => finish(entry, Math.min(entry.score, CONFIRM_CAP)))];
}

function strengthAdjusted(entry: ScoredTitle): number {
  return entry.score + { structured: 0.02, pattern: 0.01, mention: 0 }[entry.signal.strength];
}

const withoutOverview = (entry: ScoredTitle): number => strengthAdjusted(entry) - entry.breakdown.overview * 0.03;

/** Between namesakes, a title people know goes before one that nobody rated and that has no description to compare. */
const namesakeOrder = (entry: ScoredTitle): number =>
  entry.breakdown.overview * 0.03 + Math.min(4, Math.log10(entry.item.voteCount + 1)) * 0.02;

export const isAutomatic = (score: number): boolean => score >= AUTO_MATCH_THRESHOLD;
