import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { collection, doc, documentId, getDocs, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { queryKeys } from "@/lib/queryKeys";
import { parseSourcePost, POST_RECORD, type SourcePost } from "@watchmarks/shared/posts";

const captures = () => {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Not authenticated");
  return collection(db, "users", uid, "captures");
};

/** Every saved post, newest first. */
export function usePosts() {
  return useQuery({
    queryKey: queryKeys.posts,
    queryFn: async (): Promise<SourcePost[]> => {
      const found = await getDocs(query(captures(), where("record", "==", POST_RECORD)));
      return found.docs.flatMap((item) => parseSourcePost(item.id, item.data()) ?? []).sort((a, b) => (b.capturedAt?.getTime() ?? 0) - (a.capturedAt?.getTime() ?? 0));
    },
  });
}

/** One post, kept up to date while it is being read. Undefined while loading, null when it is not there. */
export function usePost(id: string): { post: SourcePost | null | undefined; failed: boolean } {
  const [state, setState] = useState<{ post: SourcePost | null | undefined; failed: boolean }>({ post: undefined, failed: false });
  useEffect(() => {
    setState({ post: undefined, failed: false });
    return onSnapshot(doc(captures(), id),
      (item) => setState({ post: item.exists() ? parseSourcePost(item.id, item.data()) : null, failed: false }),
      () => setState((current) => ({ ...current, failed: true })));
  }, [id]);
  return state;
}

/** Which of these items are still in the library. */
export function useSavedIds(ids: string[]) {
  const key = [...ids].sort().join();
  const found = useQuery({
    queryKey: [...queryKeys.bookmarks.all, "exist", key],
    enabled: ids.length > 0,
    queryFn: async () => {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error("Not authenticated");
      const all = key.split(",");
      const parts = Array.from({ length: Math.ceil(all.length / 30) }, (_, index) => all.slice(index * 30, index * 30 + 30));
      const pages = await Promise.all(parts.map((part) => getDocs(query(collection(db, "users", uid, "bookmarks"), where(documentId(), "in", part)))));
      return pages.flatMap((page) => page.docs.map((item) => item.id));
    },
  });
  // Until it is known, a title that was saved counts as saved.
  const { data } = found;
  return useMemo(() => ({ ids: new Set(data ?? key.split(",").filter(Boolean)), ready: ids.length === 0 || data !== undefined }), [data, key, ids.length]);
}
