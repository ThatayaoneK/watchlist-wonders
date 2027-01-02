import type { PostTitle } from "@watchmarks/shared";
import type { NormalizedCapture } from "../capture/normalizeCapture";
import { candidateKey } from "../capture/bookmarkFields";
import { extractionDeps, toMatchCandidate } from "../enrich";
import { listedTitles, type Extraction } from "../extraction";
import { postIdFor, postKey, recordPost, toPostMatch, toPostTitle, titleId } from "./store";

/** A title page or a name typed by hand is not a post, and has nothing to keep besides the title. */
export const isPost = (capture: Pick<NormalizedCapture, "url" | "typedTitle">, extraction: Extraction): boolean =>
  extraction.source.kind !== "title_page" && Boolean(capture.url || !capture.typedTitle);

/** The title a bookmark was matched to, as one of the post's titles. */
function matchedTitle(extraction: Extraction, bookmarkId: string): PostTitle[] {
  const [candidate] = extraction.status === "matched" ? extraction.candidates : [];
  if (!candidate) return [];
  const match = toPostMatch(candidate);
  const known = extraction.titles?.find((title) => title.candidates[0] && postKey(title.candidates[0]) === postKey(match));
  return [{
    id: titleId(postKey(match)), mention: known?.mention ?? "", title: match.title, mediaType: match.mediaType, releaseYear: match.releaseYear,
    confidence: candidate.score, certain: true, method: known?.method ?? (extraction.reading?.picture ? "picture" : "caption"), status: "saved", match, options: [], bookmarkId,
  }];
}

/** Keeps what was read of a post. Runs after its bookmark is there, and may run again. */
export async function keepPost(input: {
  uid: string; captureId: string | null; url: string | null; fingerprint: string; resolvedKey: string | null;
  sharedText: string | null; extraction: Extraction; bookmarkId: string | null; collectionIds?: string[];
}) {
  const { extraction } = input;
  const { source, reading } = extraction;
  const hasWords = Boolean(source.caption?.trim() || source.description?.trim() || input.sharedText?.replace(/https?:\/\/\S+/g, "").trim());
  const nothing = !hasWords && !extraction.titles?.length && extraction.status === "unresolved";
  const matched = input.bookmarkId ? matchedTitle(extraction, input.bookmarkId) : [];
  const episode = extraction.status === "matched" && extraction.candidates[0]?.episode ? candidateKey(toMatchCandidate(extraction.candidates[0])) : null;
  const postId = postIdFor(input.resolvedKey ?? input.fingerprint);
  const kept = await recordPost(input.uid, {
    postId, captureId: input.captureId, url: input.url, source, sharedText: input.sharedText,
    // For an episode the series itself is not in the library, so its title is only linked by the item.
    titles: [...matched.map((title) => (episode ? { ...title, id: titleId(episode) } : title)), ...(extraction.titles ?? []).map(toPostTitle)],
    status: nothing ? "failed" : reading?.reader === "busy" ? "partial" : "completed",
    error: nothing ? "no_text" : reading?.reader === "busy" ? "reader_busy" : null,
    seen: { picture: reading?.picture ?? false, video: reading?.video ?? false },
    youtubeApiKey: extractionDeps().youtubeApiKey, bookmarkId: input.bookmarkId,
    choose: !input.bookmarkId || listedTitles(extraction).length > 0, collectionIds: input.collectionIds ?? [],
  });
  return { postId, ...kept };
}
