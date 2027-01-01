import { httpsCallable } from "firebase/functions";
import type { SimilarTitle, TitleDetailsResponse, TmdbMediaType, WatchProvidersResponse } from "@watchmarks/shared/watch";
import { fbFunctions } from "@/lib/firebase";

export type { WatchProvidersResponse };

interface TmdbProxyPayload {
  action: "searchId" | "watchProviders" | "similarTitles" | "details" | "trailer";
  title?: string;
  mediaType?: TmdbMediaType;
  overview?: string;
  tmdbId?: number | string;
  preferredRegion?: string;
}

interface SearchIdResponse {
  tmdbId: number | null;
}

interface SimilarTitlesResponse {
  items: SimilarTitle[];
}

interface TrailerResponse {
  embedUrl: string | null;
}

const tmdbProxyCallable = httpsCallable<TmdbProxyPayload, unknown>(fbFunctions, "tmdbProxy");

async function callTmdbProxy<T>(payload: TmdbProxyPayload): Promise<T> {
  const result = await tmdbProxyCallable(payload);
  return result.data as T;
}

export async function searchTmdbIdViaProxy(
  title: string,
  mediaType: TmdbMediaType,
  overview?: string,
): Promise<number | null> {
  const data = await callTmdbProxy<SearchIdResponse>({
    action: "searchId",
    title,
    mediaType,
    overview,
  });
  return data.tmdbId ?? null;
}

export async function fetchWatchProvidersViaProxy(
  tmdbId: number | string,
  mediaType: TmdbMediaType,
  preferredRegion?: string,
): Promise<WatchProvidersResponse> {
  return callTmdbProxy<WatchProvidersResponse>({
    action: "watchProviders",
    tmdbId,
    mediaType,
    preferredRegion,
  });
}

export async function fetchSimilarTitlesViaProxy(
  tmdbId: number | string,
  mediaType: TmdbMediaType,
): Promise<SimilarTitle[]> {
  const data = await callTmdbProxy<SimilarTitlesResponse>({
    action: "similarTitles",
    tmdbId,
    mediaType,
  });
  return data.items ?? [];
}

export async function fetchTmdbDetailsViaProxy(
  tmdbId: number | string,
  mediaType: TmdbMediaType,
): Promise<TitleDetailsResponse> {
  return callTmdbProxy<TitleDetailsResponse>({
    action: "details",
    tmdbId,
    mediaType,
  });
}

export async function fetchTrailerEmbedUrlViaProxy(
  tmdbId: number | string,
  mediaType: TmdbMediaType,
): Promise<string | null> {
  const data = await callTmdbProxy<TrailerResponse>({
    action: "trailer",
    tmdbId,
    mediaType,
  });
  return data.embedUrl ?? null;
}
