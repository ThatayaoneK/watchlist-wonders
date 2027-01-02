import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Image } from "react-native";
import type { BookmarkCollection } from "@watchmarks/shared/database";
import type { SourcePost } from "@watchmarks/shared/posts";
import { watchBookmarks, watchCollections, watchPosts, type StoredBookmark } from "../lib/library";
import { coverUrl } from "../lib/cover";
import { keepsCopies, setKeepsCopies } from "../lib/sync";

interface Library {
  items: StoredBookmark[] | null;
  /** Put in the vault on the website, and left out of everything else. */
  hidden: StoredBookmark[];
  collections: BookmarkCollection[];
  /** The posts that were shared, with their words and the titles they name. Null until they are loaded. */
  posts: SourcePost[] | null;
  failed: boolean;
  /** True while what is shown is the copy on this phone. */
  offline: boolean;
  /** Whether the library is kept on this phone. Null until that is known. */
  kept: boolean | null;
  setKept: (kept: boolean) => Promise<void>;
  retry: () => void;
}
const LibraryContext = createContext<Library | null>(null);

/** Live library data for the signed-in account. The layout remounts it for each account. */
export function LibraryProvider({ children }: { children: ReactNode }) {
  const [all, setAll] = useState<StoredBookmark[] | null>(null);
  const [collections, setCollections] = useState<BookmarkCollection[]>([]);
  const [posts, setPosts] = useState<SourcePost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const [kept, setKept] = useState<boolean | null>(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    setFailed(false);
    const stopItems = watchBookmarks((items) => { setFailed(false); setAll(items); }, (live) => setOffline(!live), () => setFailed(true));
    const stopCollections = watchCollections(setCollections, () => setFailed(true));
    // The library works without them, so a problem here does not hide it.
    const stopPosts = watchPosts(setPosts, () => setPosts((current) => current ?? []));
    return () => { stopItems(); stopCollections(); stopPosts(); };
  }, [run]);

  useEffect(() => { void keepsCopies().then(setKept); }, []);
  // The phone keeps pictures it has loaded once, so the covers are there without a connection too.
  const covers = useMemo(() => (kept && !offline ? [...new Set((all ?? []).flatMap((item) => coverUrl(item.bookmark.poster_url) ?? []))].sort().join("\n") : ""), [all, kept, offline]);
  useEffect(() => {
    let active = true;
    void (async () => { for (const url of covers.split("\n")) { if (!active || !url) return; await Image.prefetch(url).catch(() => false); } })();
    return () => { active = false; };
  }, [covers]);

  const value = useMemo(() => ({ items: all && all.filter((item) => !item.bookmark.is_vaulted), hidden: (all ?? []).filter((item) => item.bookmark.is_vaulted), collections, posts, failed, offline, kept, setKept: async (keep: boolean) => { await setKeepsCopies(keep); setKept(keep); }, retry: () => setRun((count) => count + 1) }), [all, collections, posts, failed, offline, kept]);
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("LibraryProvider is missing");
  return library;
}
