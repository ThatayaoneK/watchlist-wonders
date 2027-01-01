import { useQuery } from '@tanstack/react-query';
import type { TitleDetailsResponse } from '@watchmarks/shared/watch';
import { fetchTmdbDetailsViaProxy } from '@/services/tmdbProxy';

async function fetchTmdbDetails(
  tmdbId: number | string,
  mediaType: 'movie' | 'tv',
): Promise<TitleDetailsResponse> {
  return fetchTmdbDetailsViaProxy(tmdbId, mediaType);
}

export function useTmdbDetails(
  tmdbId: number | string | undefined | null,
  type: string,
) {
  const mediaType: 'movie' | 'tv' =
    type === 'series' || type === 'episode' ? 'tv' : 'movie';
  return useQuery({
    queryKey: ['tmdb-details', tmdbId, mediaType],
    queryFn: () => fetchTmdbDetails(tmdbId!, mediaType),
    enabled: !!tmdbId,
    staleTime: 24 * 60 * 60 * 1000,
  });
}
