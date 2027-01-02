import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import type { Bookmark } from "@watchmarks/shared/database";
import { FOUND_IN_LABELS, openTitles, postHeading, postsNaming, postsToReview, searchPosts, type SourcePost } from "@watchmarks/shared/posts";
import { errorText, readPost } from "../lib/functions";
import { PROVIDER_LABELS } from "../lib/labels";
import { color, space } from "../lib/theme";
import { ProviderBadge } from "./Cover";
import { useLibrary } from "./LibraryProvider";
import { Button, Message, Section, text } from "./ui";

function PostRow({ post, detail, words, onPress }: { post: SourcePost; detail: string; words: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <ProviderBadge provider={post.platform} size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={text.muted} numberOfLines={1}>{detail}</Text>
        <Text style={text.body} numberOfLines={3}>{words}</Text>
      </View>
      <Feather name="chevron-right" size={20} color={color.muted} />
    </Pressable>
  );
}
export const from = (post: SourcePost): string => [post.url ? PROVIDER_LABELS[post.platform] : "Shared text", post.author].filter(Boolean).join(" · ");

/** Posts with titles that still wait for a choice. */
export function PostsToReview() {
  const { items, hidden, posts } = useLibrary();
  const router = useRouter();
  const waiting = useMemo(() => {
    const ids = new Set([...(items ?? []), ...hidden].map((item) => item.bookmark.id));
    return postsToReview(posts ?? [], ids).map((post) => ({ post, count: openTitles(post, ids).filter((title) => title.status === "pending").length }));
  }, [items, hidden, posts]);
  if (!waiting.length) return null;
  return (
    <Section title="Choose what to save">
      {waiting.slice(0, 3).map(({ post, count }) => <PostRow key={post.id} post={post} detail={`${count} ${count === 1 ? "title" : "titles"} found`} words={postHeading(post)} onPress={() => router.push(`/post/${post.id}`)} />)}
      {waiting.length > 3 && <Text style={text.muted}>{waiting.length - 3} more after these.</Text>}
    </Section>
  );
}

const SHOWN = 20;
/** Posts whose words, creator or link fit the search, under the titles that do. */
export function PostResults({ search, bookmarks, alone }: { search: string; bookmarks: Bookmark[]; /** No title fits, so this says so when no post does either. */ alone: boolean }) {
  const { posts } = useLibrary();
  const router = useRouter();
  const hits = useMemo(() => searchPosts(posts ?? [], search, bookmarks), [posts, search, bookmarks]);
  if (!hits.length) return alone ? <Message icon="search" title="Nothing matches" detail="Try another search or fewer filters." /> : null;
  return (
    <View style={{ marginTop: alone ? 0 : space.lg }}>
      <Section title={hits.length === 1 ? "1 post you saved" : `${hits.length} posts you saved`}>
        {hits.slice(0, SHOWN).map(({ post, bookmarkId, foundIn, excerpt }) => (
          <PostRow key={post.id} post={post} detail={[from(post), FOUND_IN_LABELS[foundIn]].filter(Boolean).join(" · ")} words={excerpt} onPress={() => router.push(bookmarkId ? `/bookmark/${bookmarkId}` : `/post/${post.id}`)} />
        ))}
        {hits.length > SHOWN && <Text style={text.muted}>Showing the best {SHOWN}. Add a word to narrow it down.</Text>}
      </Section>
    </View>
  );
}

/** The posts that name an item, with their words. An older item can have its post read for more titles. */
export function SavedFromPosts({ bookmark }: { bookmark: Bookmark }) {
  const { posts } = useLibrary();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!posts) return null;
  const named = postsNaming(posts, bookmark.id);
  if (named.length) {
    return (
      <Section title={named.length === 1 ? "From this post" : `From ${named.length} posts`}>
        {named.map((post) => <PostRow key={post.id} post={post} detail={from(post)} words={postHeading(post)} onPress={() => router.push(`/post/${post.id}`)} />)}
      </Section>
    );
  }
  if (!/^https?:/i.test(bookmark.source_url ?? "") || bookmark.metadata?.source_kind === "title_page") return null;
  const look = async () => {
    setBusy(true); setError(null);
    try { router.push(`/post/${(await readPost({ bookmarkId: bookmark.id })).postId}`); } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: space.sm }}>
      <Button icon="list" label="Look for other titles in this post" busy={busy} onPress={() => void look()} />
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
});
