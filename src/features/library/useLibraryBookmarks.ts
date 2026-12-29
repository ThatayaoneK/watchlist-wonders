import { useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { bookmarkService, type BookmarkPageCursor } from "@/services/bookmarks";

export const LIBRARY_PAGE_SIZE = 40;

export function useLibraryBookmarks() {
  return useInfiniteQuery({
    queryKey: queryKeys.bookmarks.pages(LIBRARY_PAGE_SIZE),
    queryFn: ({ pageParam }) => bookmarkService.getBookmarksPage(LIBRARY_PAGE_SIZE, pageParam),
    initialPageParam: undefined as BookmarkPageCursor | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/**
 * The library as one list. With `loadAll`, the remaining pages are fetched in the
 * background, so filters and counts cover everything and not only the first page.
 */
export function useAllLibraryBookmarks(loadAll: boolean) {
  const query = useLibraryBookmarks();
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (loadAll && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [loadAll, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const bookmarks = useMemo(
    () => [...new Map((query.data?.pages.flatMap((page) => page.bookmarks) ?? []).map((item) => [item.id, item])).values()],
    [query.data?.pages],
  );
  return { ...query, bookmarks, isComplete: query.isSuccess && !hasNextPage };
}
