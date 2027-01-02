import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CaptureMatchCandidateSchema, type CaptureImage, type CaptureMatchCandidate } from "@watchmarks/shared/capture";
import { Cover } from "../../components/Cover";
import { useLibrary } from "../../components/LibraryProvider";
import { SearchStatus, type SearchOutcome } from "../../components/SearchStatus";
import { Button, Card, Field, Message, text } from "../../components/ui";
import { shortTitle } from "../../lib/cover";
import { errorText, keepAsLink, retryExtraction, searchTitles, selectTitle } from "../../lib/functions";
import { useOnline } from "../../lib/online";
import { chooseScreenshot } from "../../lib/screenshot";
import { color, space } from "../../lib/theme";

function parseCandidates(value: unknown): CaptureMatchCandidate[] {
  return Array.isArray(value) ? value.flatMap((item) => { const parsed = CaptureMatchCandidateSchema.safeParse(item); return parsed.success ? [parsed.data] : []; }) : [];
}

const keyOf = (item: CaptureMatchCandidate) => `${item.mediaType}-${item.tmdbId}-${item.seasonNumber ?? ""}-${item.episodeNumber ?? ""}`;

/** Choose, search for, retry or remove the title an item is matched to. */
export default function ChooseTitleScreen() {
  const { bookmarkId = "", search: startNow } = useLocalSearchParams<{ bookmarkId: string; /** Set when the person asked for a search to get here. */ search?: string }>();
  const router = useRouter();
  const { items } = useLibrary();
  const bookmark = items?.find((entry) => entry.bookmark.id === bookmarkId)?.bookmark;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<CaptureMatchCandidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const online = useOnline();
  // Goes up when the person moves on, so that a slow answer doesn't take over the screen.
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  // Choosing a title that is already saved merges the two, so the item to open can be another one.
  const open = (id: string, justFound = false) => { router.dismissTo("/"); router.push(`/bookmark/${id}${justFound ? "?found=1" : ""}`); };
  /** Reads the link again, or looks at a screenshot. Searching by name stays possible meanwhile. */
  const look = async (image?: CaptureImage) => {
    const mine = ++turn.current;
    if (!online) return setOutcome({ tone: "failed", title: "You're offline", detail: "Connect to the internet, then search again." });
    setReading(true); setOutcome(null); setNotice(null);
    try {
      const result = await retryExtraction(bookmarkId, image);
      if (mine !== turn.current) return;
      if (result.status === "matched") return open(bookmarkId, true);
      // A picture that shows nothing leaves the titles that were offered before.
      if (!image || result.candidates.length) setFound(result.candidates);
      setOutcome(result.candidates.length
        ? { tone: "found", title: "Search finished", detail: `${result.candidates.length === 1 ? "1 possible title" : `${result.candidates.length} possible titles`}. Tap the right one.` }
        : { tone: "nothing", title: "No title found", detail: image ? "Nothing in the screenshot names a movie or series. Try one that shows its name, or search by name below." : "The link doesn't say what it is. Add a screenshot of the post, or search by name below." });
    } catch (error) {
      if (mine === turn.current) setOutcome({ tone: "failed", title: "The search didn't work", detail: errorText(error) });
    } finally {
      if (mine === turn.current) setReading(false);
    }
  };
  const addScreenshot = async () => {
    try {
      const image = await chooseScreenshot();
      if (image) await look(image);
    } catch (error) {
      setOutcome({ tone: "failed", title: "That picture didn't work", detail: errorText(error) });
    }
  };
  const started = useRef(false);
  useEffect(() => {
    if (!startNow || !bookmark || started.current) return;
    started.current = true;
    if (!parseCandidates(bookmark.metadata?.match_candidates).length) void look();
  });

  if (!items) return <Message busy title="Loading" />;
  if (!bookmark) return <Message icon="search" title="This item is not in your library" action={{ label: "Back to the library", onPress: () => router.dismissTo("/") }} />;

  const candidates = found ?? parseCandidates(bookmark.metadata?.match_candidates);
  const confirmed = bookmark.metadata?.resolution_status === "matched" && bookmark.metadata?.resolution_selected_by === "user";
  const attempt = async (label: string, action: () => Promise<void>) => {
    turn.current += 1;
    setBusy(label); setNotice(null); setReading(false); setOutcome(null);
    try { await action(); } catch (error) { setNotice(errorText(error)); } finally { setBusy(null); }
  };
  const search = () => attempt("search", async () => {
    const results = await searchTitles(query);
    setFound(results);
    if (!results.length) setNotice("No titles found. Check the spelling, or add a year such as Dune (2021).");
  });

  return (
    <FlatList
      data={candidates}
      keyExtractor={keyOf}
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
          <SearchStatus searching={reading} outcome={outcome} />
          {!confirmed && !reading && <Button icon="image" label="Add screenshot" disabled={busy !== null} onPress={() => void addScreenshot()} />}
          {!confirmed && !reading && <Button icon="refresh-cw" label={outcome ? "Search again" : "Read the link again"} disabled={busy !== null} onPress={() => void look()} />}
          <Field icon="search" label="Search by name" value={query} onChangeText={setQuery} returnKeyType="search" onSubmitEditing={() => { if (query.trim()) void search(); }} />
          <Button label={busy === "search" ? "Searching" : "Search"} busy={busy === "search"} disabled={!query.trim() || busy !== null} onPress={() => void search()} />
          {notice && <Text accessibilityLiveRegion="polite" style={text.warning}>{notice}</Text>}
          {candidates.length > 0 && <Text accessibilityRole="header" style={[text.heading, { marginTop: space.sm }]}>Tap the right one</Text>}
        </View>
      }
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" disabled={busy !== null} style={({ pressed }) => [styles.candidate, (pressed || busy !== null) && { opacity: 0.6 }]}
          onPress={() => void attempt(keyOf(item), async () => open((await selectTitle(bookmark.id, item)).bookmarkId))}>
          <Cover url={item.posterUrl} provider="imdb" width={64} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={text.item} numberOfLines={2}>{item.title}</Text>
            <Text style={text.muted}>{[item.mediaType === "tv" ? "Series" : "Movie", item.releaseYear, item.seasonNumber !== undefined && item.episodeNumber !== undefined && `S${item.seasonNumber} E${item.episodeNumber}`].filter(Boolean).join(" · ")}</Text>
          </View>
          {busy === keyOf(item) ? <ActivityIndicator color={color.primary} /> : <Feather name="chevron-right" size={20} color={color.muted} />}
        </Pressable>
      )}
      ListFooterComponent={
        <View style={styles.block}>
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
