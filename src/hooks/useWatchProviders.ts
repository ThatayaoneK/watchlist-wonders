import { useQuery } from '@tanstack/react-query';
import { fetchWatchProvidersViaProxy } from '@/services/tmdbProxy';

export function useWatchProviders(tmdbId: number | string | undefined | null, type: string, country: string) {
  const mediaType = type === 'series' || type === 'episode' ? 'tv' : 'movie';
  return useQuery({
    queryKey: ['watch-providers', tmdbId, mediaType, country],
    queryFn: () => fetchWatchProvidersViaProxy(tmdbId!, mediaType, country),
    enabled: !!tmdbId,
    staleTime: 24 * 60 * 60 * 1000,
  });
}
