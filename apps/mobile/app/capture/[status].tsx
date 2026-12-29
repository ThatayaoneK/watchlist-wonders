import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CaptureMatchCandidateSchema, type CaptureMatchCandidate } from "@watchmarks/shared/capture";
import { Cover } from "../../components/Cover";
import { useLibrary } from "../../components/LibraryProvider";
import { Button, Card, Field, Message, text } from "../../components/ui";
import { shortTitle } from "../../lib/cover";
import { errorText, keepAsLink, retryExtraction, searchTitles, selectTitle } from "../../lib/functions";
import { color, space } from "../../lib/theme";

function parseCandidates(value: unknown): CaptureMatchCandidate[] {
  return Array.isArray(value) ? value.flatMap((item) => { const parsed = CaptureMatchCandidateSchema.safeParse(item); return parsed.success ? [parsed.data] : []; }) : [];
}

/** Choose, search for, retry or remove the title an item is matched to. */
export default function ChooseTitleScreen() {
  const { bookmarkId = "" } = useLocalSearchParams<{ bookmarkId: string }>();
  const router = useRouter();
  const { items } = useLibrary();
  const bookmark = items?.find((entry) => entry.bookmark.id === bookmarkId)?.bookmark;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<CaptureMatchCandidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!items) return <Message busy title="Loading" />;
  if (!bookmark) return <Message icon="search" title="This item is not in your library" action={{ label: "Back to the library", onPress: () => router.dismissTo("/") }} />;

  const candidates = found ?? parseCandidates(bookmark.metadata?.match_candidates);
  const confirmed = bookmark.metadata?.resolution_status === "matched" && bookmark.metadata?.resolution_selected_by === "user";
  const attempt = async (label: string, action: () => Promise<void>) => {
    setBusy(label); setNotice(null);
    try { await action(); } catch (error) { setNotice(errorText(error)); } finally { setBusy(null); }
  };
  // Choosing a title that is already saved merges the two, so the item to open can be another one.
  const open = (id: string) => { router.dismissTo("/"); router.push(`/bookmark/${id}`); };
  const search = () => attempt("search", async () => {
    const results = await searchTitles(query);
    setFound(results);
    if (!results.length) setNotice("No titles found. Check the spelling, or add a year such as Dune (2021).");
  });
  const retry = () => attempt("retry", async () => {
    const result = await retryExtraction(bookmark.id);
    if (result.status === "matched") return open(bookmark.id);
    setFound(result.candidates);
    if (!result.candidates.length) setNotice("Still no title found. Search for it above, or keep this as a link.");
  });

  return (
    <FlatList
      data={candidates}
      keyExtractor={(item) => `${item.mediaType}-${item.tmdbId}-${item.seasonNumber ?? ""}-${item.episodeNumber ?? ""}`}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={styles.block}>
          <Card style={styles.saved}>
            <Cover url={bookmark.metadata?.source_thumbnail ?? bookmark.poster_url} provider={bookmark.provider} width={48} />
            <View style={{ flex: 1 }}>
              <Text style={text.muted}>You saved</Text>
              <Text style={text.item} numberOfLines={2}>{shortTitle(bookmark.metadata?.source_title || bookmark.title)}</Text>
            </View>
          </Card>
          <Field icon="search" label="Search by name" value={query} onChangeText={setQuery} returnKeyType="search" onSubmitEditing={() => { if (query.trim()) void search(); }} />
          <Button label="Search" busy={busy === "search"} disabled={!query.trim() || busy !== null} onPress={() => void search()} />
          {notice && <Text accessibilityLiveRegion="polite" style={text.warning}>{notice}</Text>}
          {candidates.length > 0 && <Text accessibilityRole="header" style={[text.heading, { marginTop: space.sm }]}>Tap the right one</Text>}
        </View>
      }
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" disabled={busy !== null} style={({ pressed }) => [styles.candidate, (pressed || busy !== null) && { opacity: 0.6 }]}
          onPress={() => void attempt("select", async () => open((await selectTitle(bookmark.id, item)).bookmarkId))}>
          <Cover url={item.posterUrl} provider="imdb" width={64} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={text.item} numberOfLines={2}>{item.title}</Text>
            <Text style={text.muted}>{[item.mediaType === "tv" ? "Series" : "Movie", item.releaseYear, item.seasonNumber !== undefined && item.episodeNumber !== undefined && `S${item.seasonNumber} E${item.episodeNumber}`].filter(Boolean).join(" · ")}</Text>
          </View>
          <Feather name="chevron-right" size={20} color={color.muted} />
        </Pressable>
      )}
      ListFooterComponent={
        <View style={styles.block}>
          {!confirmed && <Button icon="refresh-cw" label="Read the link again" busy={busy === "retry"} disabled={busy !== null} onPress={() => void retry()} />}
          <Button kind="quiet" label="None of these, keep as a link" busy={busy === "keep"} disabled={busy !== null} onPress={() => void attempt("keep", async () => { await keepAsLink(bookmark.id); open(bookmark.id); })} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.sm },
  block: { gap: space.md, paddingVertical: space.sm },
  saved: { flexDirection: "row", alignItems: "center", padding: space.md },
  candidate: { flexDirection: "row", gap: space.md, padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline, alignItems: "center" },
});
