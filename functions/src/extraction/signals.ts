import type { SourceKind } from "@watchmarks/shared";
import type { MediaKind, TitleSignal } from "./types";

const THIS_YEAR_LIMIT = () => new Date().getUTCFullYear() + 6;
const validYear = (value: string | undefined): number | null => {
  const year = Number(value);
  return Number.isInteger(year) && year >= 1888 && year <= THIS_YEAR_LIMIT() ? year : null;
};

const STREAMERS = "netflix|hulu|disney\\+?|hbo(?:\\s*max)?|max|prime\\s*video|amazon\\s*prime(?:\\s*video)?|apple\\s*tv\\+?|paramount\\+?|peacock|crunchyroll|showmax|mubi|shudder|starz|a24|imdb|letterboxd|rotten\\s*tomatoes|tmdb|youtube|warner\\s*bros\\.?(?:\\s*pictures)?|universal\\s*pictures|sony\\s*pictures|marvel(?:\\s*(?:studios|entertainment))?|lionsgate";
const PROMO = "(?:official|final|new|main|first|teaser|full|international|imax|red\\s*band|extended|exclusive|season\\s*\\d+)";
const TRAILER_PHRASE = `(?:${PROMO}\\s+)*(?:trailer|teaser(?:\\s+trailer)?|first\\s+look|sneak\\s+peek)`;
const REVIEW_PHRASE = "(?:spoiler[- ]free\\s+|non[- ]spoiler\\s+|spoiler\\s+|movie\\s+|film\\s+|series\\s+|show\\s+|tv\\s+|honest\\s+)*(?:review|reaction|ending\\s+explained|explained|recap|breakdown|analysis)";
const CLIP_PHRASE = `(?:${PROMO}\\s+)*(?:clip|scene|movie\\s+clip|featurette|behind\\s+the\\s+scenes)`;

/** Words in title case, with the small words that titles contain. */
const NAME = "(?:[\\p{Lu}\\p{N}][\\p{L}\\p{N}'’.:&!,-]*)(?:\\s+(?:[\\p{Lu}\\p{N}&][\\p{L}\\p{N}'’.:&!,-]*|of|the|and|a|an|in|on|to|at|for|from|with|vs\\.?|de|la|le|el))*";

/** "In The Good Daughter" starts a sentence, but "In Bruges" is a title, so both readings are looked up. */
const namesIn = (words: string): string[] => {
  const rest = words.match(/^(?:In|From|On|Watch|Watching|With|When|After|Before|Why|If)\s+(?=[\p{Lu}\p{N}])(.+)$/u)?.[1];
  return rest ? [rest, words] : [words];
};

export function sourceKindFromText(value: string | null, fallback: SourceKind): SourceKind {
  if (!value) return fallback;
  if (/\b(trailer|teaser|first look|sneak peek)\b/i.test(value) && !/\b(reaction|review|breakdown)\b/i.test(value)) return "trailer";
  if (/\b(reviews?|reaction|ending explained|explained|recap|breakdown|analysis)\b/i.test(value)) return "review";
  if (/\b(clip|scene|featurette|behind the scenes)\b/i.test(value)) return "clip";
  return fallback;
}

export function episodeFromText(value: string): { season: number | null; episode: number | null } {
  const match = value.match(/\bS(\d{1,2})\s*[.:·x-]?\s*E(\d{1,3})\b/i)
    ?? value.match(/\b(\d{1,2})x(\d{2,3})\b/)
    ?? value.match(/\bSeason\s+(\d{1,2})\D{1,12}?Episode\s+(\d{1,3})\b/i);
  if (match) return { season: Number(match[1]), episode: Number(match[2]) };
  const season = value.match(/\bSeason\s+(\d{1,2})\b/i)?.[1];
  return { season: season ? Number(season) : null, episode: null };
}

/** Removes decoration around a title, but keeps years that belong to it ("Blade Runner 2049"). */
export function tidyTitle(value: string): string {
  return value
    .replace(/\bS\d{1,2}\s*[.:·x-]?\s*E\d{1,3}\b.*$/i, "")
    .replace(/[\s,|:–—-]*\bSeason\s+\d{1,2}\b.*$/i, "")
    .replace(/\((?:film|movie|tv series|tv show|miniseries)\)/gi, "")
    .replace(/\[(?:hd|4k|uhd|official|full)[^\]]*\]|\((?:hd|4k|uhd)\)/gi, "")
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, " ")
    .replace(/^[\s"'“”‘’*•|:–—-]+|[\s"“”*•|:–—,.-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface Hint { mediaType?: MediaKind | null; year?: number | null }

function makeSignal(raw: string, strength: TitleSignal["strength"], context: string, hint: Hint = {}): TitleSignal | null {
  const trailing = raw.match(/[\s([]+((?:18|19|20)\d{2})(?:\s*[–-]\s*(?:\d{4})?)?[)\]]\s*$/);
  const year = hint.year ?? validYear(trailing?.[1]);
  const title = tidyTitle(trailing ? raw.slice(0, trailing.index) : raw);
  if (!title || title.length > 120 || title.split(" ").length > 14 || !/[\p{L}\p{N}]/u.test(title)) return null;
  const { season, episode } = episodeFromText(`${raw} ${context}`);
  return {
    title, year, strength, season, episode,
    mediaType: hint.mediaType ?? (season !== null ? "tv" : /\b(tv series|tv show|miniseries)\b/i.test(raw) ? "tv" : /\((?:film|movie)\)/i.test(raw) ? "movie" : null),
  };
}

function dedupe(signals: Array<TitleSignal | null>): TitleSignal[] {
  const rank = { structured: 3, pattern: 2, mention: 1 } as const;
  const best = new Map<string, TitleSignal>();
  for (const signal of signals) {
    if (!signal) continue;
    const key = signal.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    if (!key) continue;
    const current = best.get(key);
    if (!current || rank[signal.strength] > rank[current.strength] || (rank[signal.strength] === rank[current.strength] && !current.year && signal.year)) {
      best.set(key, current ? { ...signal, year: signal.year ?? current.year, mediaType: signal.mediaType ?? current.mediaType } : signal);
    }
  }
  return [...best.values()].sort((a, b) => rank[b.strength] - rank[a.strength]);
}

export const structuredSignal = (title: string, hint: Hint = {}, context = ""): TitleSignal | null => makeSignal(title, "structured", context, hint);

/** Text apps put on the share sheet, such as: Check out "Wednesday" on Netflix. */
export function signalsFromShareText(text: string | null, title: string | null): TitleSignal[] {
  const signals: Array<TitleSignal | null> = [];
  for (const value of [text, title]) {
    if (!value) continue;
    const body = value.replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim();
    const quoted = body.match(new RegExp(`["“]([^"”]{1,120})["”]\\s+on\\s+(?:${STREAMERS})\\b`, "i"));
    // YouTube shares name a video, not a title, so its text goes through the video-title rules.
    if (quoted && !/on\s+youtube/i.test(quoted[0])) signals.push(makeSignal(quoted[1], "structured", body));
    else signals.push(...signalsFromTitle(quoted?.[1] ?? body, { loose: false }));
  }
  return dedupe(signals);
}

/** Headlines, video titles and page titles. */
export function signalsFromTitle(value: string | null, options: Hint & { loose: boolean }): TitleSignal[] {
  if (!value) return [];
  const text = value
    .replace(new RegExp(`\\s*(?:\\||–|—|-)\\s*(?:watch\\s+on\\s+)?(?:${STREAMERS})(?:\\s+official\\s+site)?\\s*$`, "i"), "")
    .replace(/\s*[-–—|]\s*Wikipedia\s*$/i, "")
    .replace(/^Watch\s+(?=.+\|\s*Netflix)/i, "")
    .trim();
  const signals: Array<TitleSignal | null> = [];
  const add = (raw: string | undefined, strength: TitleSignal["strength"]) => raw && signals.push(makeSignal(raw, strength, text, options));

  // "X | Official Trailer | Netflix", "X - Movie Review", "X Season 2 Ending Explained"
  for (const phrase of [TRAILER_PHRASE, REVIEW_PHRASE, CLIP_PHRASE]) {
    const after = text.match(new RegExp(`^(.+?)[\\s|:–—\\-([*]+(?:\\(?${phrase})\\b`, "i"));
    if (after) { add(after[1].split(/\s*[|–—]\s*|\s+-\s+/)[0], "pattern"); add(after[1], "pattern"); }
    const before = text.match(new RegExp(`^(?:${phrase})\\s*[:|–—-]\\s*(.+)$`, "i"));
    if (before) add(before[1].split(/\s*[|–—]\s*/)[0], "pattern");
  }
  // "Past Lives (2023)" with the title starting at a capital letter, digit or separator.
  for (const match of text.matchAll(new RegExp(`(${NAME})\\s*[([]((?:18|19|20)\\d{2})[)\\]]`, "gu"))) {
    const year = validYear(match[2]);
    if (year) for (const name of namesIn(match[1])) signals.push(makeSignal(name, "pattern", text, { ...options, year }));
  }
  // "In The Good Daughter (Season 1, Episode 3), ..."
  for (const match of text.matchAll(new RegExp(`(${NAME})\\s*[-–—|:,([]*\\s*((?:Season\\s+\\d{1,2}|S\\d{1,2}\\s?E\\d{1,3})\\b[^)\\].!?]{0,20})`, "gu"))) {
    for (const name of namesIn(match[1])) signals.push(makeSignal(name, "pattern", match[2], { ...options, mediaType: "tv" }));
  }
  for (const match of text.matchAll(/["“]([^"”]{2,80})["”]|(?:^|\s)['‘]([^'’]{2,80})['’](?=\s|$|[.,!?])/g)) add(match[1] ?? match[2], "mention");
  if (options.loose) add(text, "mention");
  return dedupe(signals);
}

const TAG_NOISE = /^(fyp|foryou\w*|viral\w*|trending\w*|explore\w*|reels?|shorts?|insta\w*|movies?|films?|cinema|watch\w*|binge\w*|netflix\w*|disney\w*|hbo\w*|hulu|prime\w*|apple\w*|trailers?|officialtrailer|series|episodes?|tv\w*|show\w*|movie(?:tok|review|night|recommendations?|clips?|scenes?|edit)|film(?:tok|review)|(?:must|what)\s?to?watch|recommend\w*|reviews?|reaction|funny|comedy|drama|horror|action|thriller|romance|scifi|anime|kdrama|edits?|fan\w*|new\w*|coming\w*|follow\w*|like\w*|love|capcut|tiktok\w*|youtube\w*|actor|actress)$/i;

/** Social captions: loose text, so nothing here is strong unless it follows a pattern. */
export function signalsFromCaption(caption: string | null): TitleSignal[] {
  if (!caption) return [];
  const lines = caption.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const signals: Array<TitleSignal | null> = [];
  for (const line of lines.slice(0, 40)) {
    signals.push(...signalsFromTitle(line, { loose: false }));
    // "the movie The Internship". The words before make it a title, but where it ends is a guess.
    const introduced = line.match(new RegExp(`\\b(?:movie|film|series|show|drama)\\s+(?:called\\s+|named\\s+)?["“']?(${NAME})`, "u"))?.[1];
    if (introduced) for (const words of new Set([introduced, introduced.replace(/(?:\s+(?:of|the|and|a|an|in|on|to|at|for|from|with))+$/u, "")])) signals.push(makeSignal(words, "mention", line));
    const label = line.match(/(?:^|\s)(?:🎬|🎥|🍿|📺|🎞️?|(?:movie|film|series|show|title)(?:\s+name)?\s*[:=–-])\s*([^|\n#]{2,80})/iu)?.[1];
    if (label) signals.push(makeSignal(label, "mention", line));
  }
  for (const match of caption.matchAll(/#([\p{L}\p{N}_]{3,40})/gu)) {
    if (TAG_NOISE.test(match[1])) continue;
    const words = match[1].replace(/_/g, " ").replace(/(\p{Ll})(\p{Lu}|\d)/gu, "$1 $2").replace(/(\d)(\p{L})/gu, "$1 $2");
    signals.push(makeSignal(words, "mention", ""));
    if (signals.length > 40) break;
  }
  const firstLine = lines[0]?.replace(/#\S+/g, "").trim();
  if (firstLine && firstLine.split(/\s+/).length <= 6) signals.push(makeSignal(firstLine, "mention", ""));
  return dedupe(signals).slice(0, 10);
}
