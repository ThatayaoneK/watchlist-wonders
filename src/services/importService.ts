/**
 * importService — reads exported lists and sends them through the capture engine.
 *
 * IMDb watchlist CSV header:
 *   Const,Your Rating,Date Rated,Title,URL,Title Type,IMDb Rating,Runtime (mins),Year,Genres,Num Votes,Release Date,Directors
 */
import { auth } from "@/lib/firebase";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { captureBookmark } from "@/services/captureShare";
import { collectionService } from "@/services/collections";
import { COLLECTION_NAME_MAX } from "@watchmarks/shared/library";
import type { SavedExportItem } from "@watchmarks/shared/savedExport";

export interface ImportRow {
  imdbId: string;
  title: string;
  titleType: string;
  year: number | null;
  runtimeMinutes: number | null;
  genres: string[];
  imdbRating: number | null;
  imdbUrl: string;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/** Parse an IMDb CSV export string into rows. */
export function parseImdbCsv(csv: string): ImportRow[] {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return [];

  // Normalize header — handle BOM and casing
  const rawHeader = lines[0].replace(/^\uFEFF/, "");
  const headers = splitCsvLine(rawHeader).map((h) => h.toLowerCase().trim().replace(/['"]/g, ""));

  const colIndex = (name: string): number => {
    const idx = headers.indexOf(name);
    return idx;
  };

  const constIdx     = colIndex("const");
  const titleIdx     = colIndex("title");
  const typeIdx      = colIndex("title type");
  const yearIdx      = colIndex("year");
  const runtimeIdx   = colIndex("runtime (mins)");
  const genreIdx     = colIndex("genres");
  const ratingIdx    = colIndex("imdb rating");
  const urlIdx       = colIndex("url");

  const rows: ImportRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const cols = splitCsvLine(line);
    const get = (idx: number) => (idx >= 0 && idx < cols.length ? cols[idx].replace(/^"|"$/g, "").trim() : "");

    const title = get(titleIdx);
    if (!title) continue;

    const imdbId = get(constIdx);
    const rawType = get(typeIdx).toLowerCase();
    const year = parseInt(get(yearIdx), 10) || null;
    const runtime = parseInt(get(runtimeIdx), 10) || null;
    const genresRaw = get(genreIdx);
    const genres = genresRaw
      ? genresRaw.split(",").map((g) => g.trim()).filter(Boolean)
      : [];
    const imdbRating = parseFloat(get(ratingIdx)) || null;
    const urlRaw = get(urlIdx);
    const imdbUrl = urlRaw || (imdbId ? `https://www.imdb.com/title/${imdbId}/` : "");

    rows.push({ imdbId, title, titleType: rawType, year, runtimeMinutes: runtime, genres, imdbRating, imdbUrl });
  }

  return rows;
}

interface ImportItem { url?: string; title: string | null; year?: number | null; collection: string | null }

/** Gives the same item the same request id every time, so importing twice is harmless. */
async function importRequestId(item: ImportItem): Promise<string> {
  const basis = new TextEncoder().encode(`import:${auth.currentUser?.uid}:${item.url ?? `${item.title}:${item.year ?? ""}`}`);
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", basis))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function collectionIdsByName(names: Array<string | null>): Promise<Map<string, string>> {
  const known = new Map((await collectionService.getCollections()).map((item) => [item.name.toLowerCase(), item.id]));
  for (const raw of new Set(names.filter((name): name is string => Boolean(name?.trim())))) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, COLLECTION_NAME_MAX).trim();
    if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), (await collectionService.createCollection(name)).id);
  }
  return known;
}

/** Sends every item through the capture engine. The server matches titles afterwards. */
async function sendImport(items: ImportItem[], onProgress: (done: number) => void): Promise<ImportResult> {
  const result: ImportResult = { imported: 0, skipped: 0, failed: 0, errors: [] };
  const collections = await collectionIdsByName(items.map((item) => item.collection));
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (let item = items[next++]; item; item = items[next++]) {
      try {
        const name = item.collection?.trim().replace(/\s+/g, " ").slice(0, COLLECTION_NAME_MAX).trim().toLowerCase();
        const collectionId = name ? collections.get(name) : undefined;
        await captureBookmark({
          requestId: await importRequestId(item),
          ...(item.url ? { url: item.url } : { sharedText: `${item.title}${item.year ? ` (${item.year})` : ""}`, titleOverride: item.title!.slice(0, 300) }),
          ...(item.title && item.url ? { sharedTitle: item.title.slice(0, 500) } : {}),
          ...(collectionId ? { collectionIds: [collectionId] } : {}),
          surface: "import",
          clientCapturedAt: new Date().toISOString(),
        });
        result.imported += 1;
      } catch (error) {
        result.failed += 1;
        if (result.errors.length < 50) result.errors.push(`${item.title ?? item.url}: ${getSafeErrorMessage(error, "could not be sent")}`);
      }
      done += 1;
      onProgress(done);
    }
  };
  // A person's quota is one document, so more parallel requests would only wait on each other.
  await Promise.all(Array.from({ length: 4 }, worker));
  return result;
}

export async function importRows(rows: ImportRow[], existingTitles: Set<string>, onProgress: (done: number, total: number) => void): Promise<ImportResult> {
  const fresh = rows.filter((row) => !existingTitles.has(row.title.trim().toLowerCase()));
  const result = await sendImport(
    fresh.map((row) => ({ url: row.imdbUrl || undefined, title: row.title, year: row.year, collection: "Imported from IMDb" })),
    (done) => onProgress(done, fresh.length),
  );
  return { ...result, skipped: rows.length - fresh.length };
}

/** The account name in an Instagram export is the post's author, not a title, so it is not sent as one. */
export const importSavedItems = (items: SavedExportItem[], onProgress: (done: number) => void): Promise<ImportResult> =>
  sendImport(items.map((item) => ({ url: item.url, title: null, collection: item.collection })), onProgress);

/** Split a single CSV line respecting double-quoted fields (including commas inside quotes) */
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}
