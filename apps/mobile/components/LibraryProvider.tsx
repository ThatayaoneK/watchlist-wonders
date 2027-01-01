import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BookmarkCollection } from "@watchmarks/shared/database";
import { watchBookmarks, watchCollections, type StoredBookmark } from "../lib/library";

interface Library {
  items: StoredBookmark[] | null;
  /** Put in the vault on the website, and left out of everything else. */
  hidden: StoredBookmark[];
  collections: BookmarkCollection[];
  failed: boolean;
  /** True while what is shown is the copy on this phone. */
  offline: boolean;
  retry: () => void;
}
const LibraryContext = createContext<Library | null>(null);

/** Live library data for the signed-in account. The layout remounts it for each account. */
export function LibraryProvider({ children }: { children: ReactNode }) {
  const [all, setAll] = useState<StoredBookmark[] | null>(null);
  const [collections, setCollections] = useState<BookmarkCollection[]>([]);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const [run, setRun] = useState(0);

  useEffect(() => {
    setFailed(false);
    const stopItems = watchBookmarks((items) => { setFailed(false); setAll(items); }, (live) => setOffline(!live), () => setFailed(true));
    const stopCollections = watchCollections(setCollections, () => setFailed(true));
    return () => { stopItems(); stopCollections(); };
  }, [run]);

  const value = useMemo(() => ({ items: all && all.filter((item) => !item.bookmark.is_vaulted), hidden: (all ?? []).filter((item) => item.bookmark.is_vaulted), collections, failed, offline, retry: () => setRun((count) => count + 1) }), [all, collections, failed, offline]);
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("LibraryProvider is missing");
  return library;
}
