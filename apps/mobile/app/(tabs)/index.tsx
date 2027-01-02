import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bookmark } from "@watchmarks/shared/database";
import { browseLibrary, canLookUp, isUnresolvedBookmark, LIBRARY_SORTS, lookUpAll, lookupSummary, type LookupProgress, type LibraryFilters, type LibrarySort } from "@watchmarks/shared/library";
import { episodeProgress } from "@watchmarks/shared/episodes";
import { watchNext, type Pick } from "@watchmarks/shared/picks";
import { Bell } from "../../components/Bell";
import { Cover, ProviderBadge } from "../../components/Cover";
import { useDock } from "../../components/Dock";
import { useLibrary } from "../../components/LibraryProvider";
import { PostResults, PostsToReview } from "../../components/Posts";
import { ProgressBar } from "../../components/SearchStatus";
import { useSelection } from "../../components/Selection";
import { Waiting } from "../../components/Waiting";
import { Button, Chip, Field, Glow, IconButton, Message, text } from "../../components/ui";
import { coverUrl, shortTitle } from "../../lib/cover";
import { useLibrarySort } from "../../lib/choices";
import { errorText, retryExtraction } from "../../lib/functions";
import { PROVIDER_LABELS, STATUS_LABELS, TYPE_LABELS } from "../../lib/labels";
import { updateBookmark, type StoredBookmark } from "../../lib/library";
import { color, font, radius, space } from "../../lib/theme";

const present = <T extends string>(items: Bookmark[], pick: (item: Bookmark) => T): T[] => [...new Set(items.map(pick))].sort();
const GAP = space.md;

export default function LibraryScreen() {
  const dock = useDock();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ collection?: string; attention?: string }>();
  const { items, hidden, collections, failed, offline, kept, retry } = useLibrary();
  const [search, setSearch] = useState("");
  // Keeps the result on screen after the last item was filled in.
  const [lookedUp, setLookedUp] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<LibraryFilters>({});
  const [sort, setSort] = useLibrarySort();
  // Opening a collection shows all of it, not what an earlier search left.
  useEffect(() => { if (params.collection) { setSearch(""); setFilters({}); } }, [params.collection]);
  // The notifications screen asks for what still needs a title. Once, so that the filter can be taken off again.
  useEffect(() => { if (params.attention) { setSearch(""); setFilters({ attention: "yes" }); router.setParams({ attention: undefined, collection: undefined }); } }, [params.attention, router]);
  const bookmarks = useMemo(() => (items ?? []).map((item) => item.bookmark), [items]);
  const active = useMemo(() => ({ ...filters, collection: params.collection }), [filters, params.collection]);
  const shown = useMemo(() => browseLibrary(bookmarks, search, active, sort), [bookmarks, search, active, sort]);
  const unresolved = useMemo(() => bookmarks.filter(isUnresolvedBookmark).length, [bookmarks]);
  const next = useMemo(() => watchNext(bookmarks, new Date(), (item) => Boolean(coverUrl(item.backdrop_url) || coverUrl(item.poster_url))), [bookmarks]);
  const watching = useMemo(() => bookmarks.filter((item) => item.status === "watching" || item.queue_status === "in_progress"), [bookmarks]);
  const collectionName = params.collection === "none" ? "Not in a collection" : collections.find((item) => item.id === params.collection)?.name;
  const filterCount = Object.values(filters).filter(Boolean).length;
  const browsing = !search.trim() && !filterCount && !params.collection;
  const searchesPosts = Boolean(search.trim()) && !filterCount && !params.collection;
  const toggle = (key: keyof LibraryFilters, value: string) => setFilters((old) => ({ ...old, [key]: old[key] === value ? undefined : value }));
  const clear = () => { setFilters({}); setSearch(""); router.setParams({ collection: undefined }); };
  const open = (id: string) => router.push(`/bookmark/${id}`);
  const selection = useSelection();
  // While choosing, a tap adds or takes off. Otherwise it opens, and holding starts the choosing.
  const tile = (id: string) => selection.ids
    // Still needs a hold handler: without one, lifting the finger after the hold counts as a tap and takes the item off again.
    ? { selected: selection.ids.has(id), onPress: () => selection.toggle(id), onLongPress: () => {} }
    : { onPress: () => open(id), onLongPress: () => selection.start(id) };
  const columns = width >= 600 ? 5 : 3;
  const cell = Math.floor((width - space.lg * 2 - GAP * (columns - 1)) / columns);

  if (failed && !items) return <Message icon="wifi-off" title="Couldn't load your library" detail={`Check your connection and try again.${kept === false ? " To see your bookmarks without one, turn on Offline saving in Settings." : ""}`} action={{ label: "Try again", onPress: retry }} />;

  return (
    <View style={styles.root}>
      <Glow />
      <View style={[styles.bar, { paddingTop: insets.top + space.md }]}>
        <View style={styles.brand}>
          <Text style={styles.mark}>W</Text><Text accessibilityRole="header" style={styles.name}>Watchmarks</Text>
          <Bell />
        </View>
        <View style={styles.search}>
          <View style={{ flex: 1 }}>
            <Field icon="search" label="Search your library" value={search} onChangeText={setSearch} autoCorrect={false} returnKeyType="search">
              {search !== "" && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={12} onPress={() => setSearch("")}><Feather name="x" size={18} color={color.muted} /></Pressable>}
            </Field>
          </View>
          <View>
            <IconButton icon="sliders" label={filterCount ? `Filters, ${filterCount} on` : "Filters"} selected={showFilters} onPress={() => setShowFilters(!showFilters)} />
            {filterCount > 0 && <View pointerEvents="none" style={styles.count}><Text style={styles.countText}>{filterCount}</Text></View>}
          </View>
        </View>
        {offline && items && <View accessibilityLiveRegion="polite" style={styles.offline}><Feather name="wifi-off" size={15} color={color.muted} /><Text style={[text.muted, { flex: 1 }]}>No connection. Changes are kept and sent later.</Text></View>}
        {showFilters && (
          <View style={styles.filters}>
            <Options title="Sort" options={LIBRARY_SORTS} value={sort} onPick={(value) => setSort(value as LibrarySort)} />
            <Options title="Saved from" options={present(bookmarks, (item) => item.provider).map((value) => ({ value, label: PROVIDER_LABELS[value] ?? value }))} value={filters.provider} onPick={(value) => toggle("provider", value)} />
            <Options title="Type" options={present(bookmarks, (item) => item.type).map((value) => ({ value, label: TYPE_LABELS[value] ?? value }))} value={filters.type} onPick={(value) => toggle("type", value)} />
            <Options title="Status" options={present(bookmarks, (item) => item.status).map((value) => ({ value, label: STATUS_LABELS[value] }))} value={filters.status} onPick={(value) => toggle("status", value)} />
          </View>
        )}
      </View>
      {!items ? <Loading cell={cell} columns={columns} /> : (
        <FlatList
          key={columns}
          data={shown}
          extraData={selection.ids}
          numColumns={columns}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={[styles.list, { paddingBottom: dock + space.md }]}
          renderItem={({ item }) => <Tile item={item} width={cell} {...tile(item.id)} />}
          ListHeaderComponent={bookmarks.length === 0 ? <Waiting /> : (
            <View style={styles.lead}>
              {browsing && <Waiting />}
              {browsing && <PostsToReview />}
              {browsing && next && <Featured pick={next} onPress={() => open(next.bookmark.id)} />}
              {browsing && next && <Button icon="moon" label="Help me pick something" onPress={() => router.push("/tonight")} />}
              {browsing && hidden.length > 0 && <HiddenItems items={hidden} />}
              {browsing && unresolved > 0 && (
                <Pressable accessibilityRole="button" onPress={() => toggle("attention", "yes")} style={({ pressed }) => [styles.attention, pressed && { opacity: 0.7 }]}>
                  <View style={styles.attentionIcon}><Feather name="help-circle" size={20} color={color.gold} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={text.item}>{unresolved === 1 ? "1 item needs a title" : `${unresolved} items need a title`}</Text>
                    <Text style={text.muted}>Choose the right movie or series.</Text>
                  </View>
                  <Feather name="chevron-right" size={20} color={color.muted} />
                </Pressable>
              )}
              {browsing && (lookedUp || bookmarks.some(canLookUp)) && <FindDetails bookmarks={bookmarks} onStart={() => setLookedUp(true)} />}
              {browsing && watching.length > 0 && (
                <View style={{ gap: space.md }}>
                  <Text accessibilityRole="header" style={text.heading}>Continue watching</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
                    {watching.map((item) => <Tile key={item.id} item={item} width={cell} {...tile(item.id)} />)}
                  </ScrollView>
                </View>
              )}
              <View style={styles.results}>
                <View style={{ flex: 1 }}>
                  <Text accessibilityRole="header" style={text.heading} numberOfLines={1}>{browsing ? "All saved" : collectionName ?? (filters.attention && filterCount === 1 && !search.trim() ? "Needs a title" : "Results")}</Text>
                  <Text style={text.muted}>{shown.length === 1 ? "1 item" : `${shown.length} items`}</Text>
                </View>
                {!browsing && !selection.ids && <Button kind="quiet" icon="x" label="Show all" onPress={clear} />}
                {shown.length > 0 && (selection.ids
                  ? <Button kind="quiet" label="Select all" onPress={() => selection.add(shown.map((item) => item.id))} />
                  : <Button kind="quiet" icon="check-circle" label="Select" onPress={() => selection.start()} />)}
              </View>
            </View>
          )}
          ListFooterComponent={searchesPosts ? <PostResults search={search} bookmarks={bookmarks} alone={!shown.length} /> : null}
          ListEmptyComponent={searchesPosts ? null : bookmarks.length
            ? <Message icon="search" title="Nothing matches" detail="Try another search or fewer filters." />
            : <Message icon="bookmark" title="Your library is ready for its first save" detail="In any app, tap Share and choose Watchmarks. You can also paste a link here." action={{ label: "Add something", onPress: () => router.push("/add") }} />}
        />
      )}
    </View>
  );
}

/** Reads the links of older items again, to add the titles, genres and posters they are missing. */
function FindDetails({ bookmarks, onStart }: { bookmarks: Bookmark[]; onStart: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Read the links again for titles and genres.");
  const [progress, setProgress] = useState<LookupProgress | null>(null);
  const [ended, setEnded] = useState<"done" | "failed" | null>(null);
  const run = async () => {
    const ids = bookmarks.filter(canLookUp).map((item) => item.id);
    onStart(); setBusy(true); setProgress(null); setEnded(null);
    setMessage(`Searching ${ids.length === 1 ? "1 item" : `${ids.length} items`}. Keep Watchmarks open.`);
    try {
      setMessage(!ids.length ? "Nothing is missing." : lookupSummary(await lookUpAll(ids, retryExtraction, (now) => { setProgress(now); setMessage(`Checked ${now.done} of ${now.total}. Keep Watchmarks open.`); })));
      setEnded("done");
    } catch (error) { setMessage(errorText(error, "The lookup service didn't answer. Nothing was changed. Please try again later.")); setEnded("failed"); }
    setBusy(false);
  };
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={() => void run()} style={({ pressed }) => [styles.attention, pressed && { opacity: 0.7 }]}>
      <View style={styles.attentionIcon}>{busy ? <ActivityIndicator color={color.gold} /> : <Feather name={ended === "failed" ? "alert-circle" : ended === "done" ? "check" : "refresh-cw"} size={18} color={ended === "failed" ? color.danger : ended === "done" ? color.success : color.gold} />}</View>
      <View style={{ flex: 1 }}>
        <Text style={text.item}>{busy ? "Searching for missing details" : "Find missing details"}</Text>
        <Text accessibilityLiveRegion="polite" style={ended === "failed" ? text.error : text.muted}>{message}</Text>
        {busy && <View style={{ marginTop: space.sm }}><ProgressBar part={progress ? progress.done / progress.total : undefined} /></View>}
      </View>
    </Pressable>
  );
}

/** The vault is switched off, so what is in it can only be seen after it is taken out. */
function HiddenItems({ items }: { items: StoredBookmark[] }) {
  const [message, setMessage] = useState("Tap to show them in your library.");
  const show = () => { Promise.all(items.map((item) => updateBookmark(item, { is_vaulted: false }))).catch((error) => setMessage(errorText(error, "That change could not be saved."))); };
  return (
    <Pressable accessibilityRole="button" onPress={show} style={({ pressed }) => [styles.attention, pressed && { opacity: 0.7 }]}>
      <View style={styles.attentionIcon}><Feather name="eye-off" size={18} color={color.gold} /></View>
      <View style={{ flex: 1 }}>
        <Text style={text.item}>{items.length === 1 ? "1 item is" : `${items.length} items are`} hidden in the vault</Text>
        <Text accessibilityLiveRegion="polite" style={text.muted}>{message}</Text>
      </View>
    </Pressable>
  );
}

function Featured({ pick: { bookmark: item, reason }, onPress }: { pick: Pick; onPress: () => void }) {
  const wide = coverUrl(item.backdrop_url);
  const picture = wide ?? coverUrl(item.poster_url);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Watch this next: ${item.title}. ${reason}`} onPress={onPress} style={({ pressed }) => [styles.featured, pressed && { opacity: 0.85 }]}>
      {picture && <Image source={{ uri: picture }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={wide ? 0 : 12} accessibilityIgnoresInvertColors />}
      <LinearGradient colors={["rgba(20,20,20,0.05)", "rgba(20,20,20,0.55)", "rgba(20,20,20,0.96)"]} style={StyleSheet.absoluteFill} />
      <View style={styles.featuredRow}>
        <View style={{ flex: 1, gap: space.xs }}>
          <View style={styles.next}><Text style={styles.nextText}>Watch this next</Text></View>
          <Text style={text.title} numberOfLines={2}>{shortTitle(item.title)}</Text>
          <Text style={[text.muted, { color: "rgba(255,255,255,0.8)" }]}>{[TYPE_LABELS[item.type], item.release_year, item.runtime_minutes && `${item.runtime_minutes} min`].filter(Boolean).join(" · ")}</Text>
          <Text style={[text.muted, { color: color.gold }]} numberOfLines={1}>{reason}</Text>
        </View>
        {!wide && <Cover url={item.poster_url} provider={item.provider} width={84} />}
      </View>
    </Pressable>
  );
}

/** `selected` is only set while items are being chosen. */
function Tile({ item, width, selected, onPress, onLongPress }: { item: Bookmark; width: number; selected?: boolean; onPress: () => void; onLongPress?: () => void }) {
  const unresolved = isUnresolvedBookmark(item);
  const attention = item.metadata?.resolution_status === "needs_selection" ? "Choose a title" : "Needs a title";
  const progress = episodeProgress(item);
  const detail = progress ? `Episode ${progress.watched} of ${progress.total}` : [unresolved ? PROVIDER_LABELS[item.provider] : TYPE_LABELS[item.type], !unresolved && item.release_year].filter(Boolean).join(" · ");
  return (
    <Pressable accessibilityRole={selected === undefined ? "button" : "checkbox"} accessibilityState={selected === undefined ? undefined : { checked: selected }} accessibilityHint={selected === undefined && onLongPress ? "Hold to select" : undefined} onLongPress={onLongPress} delayLongPress={350} accessibilityLabel={[item.title, detail, STATUS_LABELS[item.status], unresolved && attention].filter(Boolean).join(", ")} onPress={onPress} style={({ pressed }) => [{ width, gap: 2 }, pressed && { opacity: 0.7 }]}>
      <Cover url={item.poster_url} provider={item.provider} width={width} style={{ marginBottom: 6 }}>
        {unresolved && <View style={[styles.corner, { right: 6, backgroundColor: color.warning }]}><Feather name="help-circle" size={14} color="#000" /></View>}
        {!unresolved && coverUrl(item.poster_url) && <View style={styles.source}><ProviderBadge provider={item.provider} /></View>}
        {item.status === "done" && <View style={[styles.corner, { left: 6, backgroundColor: color.success }]}><Feather name="check" size={14} color="#000" /></View>}
        {item.status === "watching" && <View style={[styles.corner, { left: 6, backgroundColor: color.primary }]}><Feather name="play" size={12} color="#fff" /></View>}
        {item.status === "scheduled" && <View style={[styles.corner, { left: 6, backgroundColor: color.text }]}><Feather name="calendar" size={12} color="#000" /></View>}
        {progress && <View style={styles.progress}><View style={[styles.progressDone, { width: `${Math.round((progress.watched / progress.total) * 100)}%` }]} /></View>}
        {selected !== undefined && (
          <View style={[styles.choice, selected && styles.chosen]}>
            <View style={[styles.tick, selected && styles.ticked]}>{selected && <Feather name="check" size={18} color="#fff" />}</View>
          </View>
        )}
      </Cover>
      <Text style={styles.tileTitle} numberOfLines={2}>{shortTitle(item.title)}</Text>
      <Text style={styles.tileDetail} numberOfLines={1}>{detail}</Text>
    </Pressable>
  );
}

function Loading({ cell, columns }: { cell: number; columns: number }) {
  const pulse = useRef(new Animated.Value(0.4)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([1, 0.4].map((toValue) => Animated.timing(pulse, { toValue, duration: 700, useNativeDriver: true }))));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View accessible accessibilityLabel="Loading your library" accessibilityState={{ busy: true }} style={[styles.skeleton, { opacity: pulse }]}>
      <View style={[styles.block, { width: "100%", height: 190, borderRadius: 12 }]} />
      {Array.from({ length: columns * 2 }, (_, index) => <View key={index} style={[styles.block, { width: cell, height: cell * 1.5 }]} />)}
    </Animated.View>
  );
}

function Options({ title, options, value, onPick }: { title: string; options: ReadonlyArray<{ value: string; label: string }>; value?: string; onPick: (value: string) => void }) {
  if (!options.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={text.muted}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={[styles.rail, { gap: space.sm }]} keyboardShouldPersistTaps="handled">
        {options.map((option) => <Chip key={option.value} label={option.label} selected={option.value === value} onPress={() => onPick(option.value)} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  brand: { flexDirection: "row", alignItems: "center", gap: space.sm },
  mark: { color: color.gold, fontSize: 30, lineHeight: 34, fontFamily: font.black },
  name: { flex: 1, color: color.text, fontSize: 20, lineHeight: 26, fontFamily: font.bold, letterSpacing: -0.3 },
  search: { flexDirection: "row", gap: space.sm },
  count: { position: "absolute", top: -5, right: -5, minWidth: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: color.primary },
  countText: { color: "#fff", fontSize: 11, fontFamily: font.bold },
  offline: { flexDirection: "row", alignItems: "center", gap: space.sm },
  filters: { gap: space.md, paddingTop: space.xs },
  list: { flexGrow: 1, paddingHorizontal: space.lg, gap: space.lg },
  lead: { gap: space.xl },
  bleed: { marginHorizontal: -space.lg },
  rail: { gap: GAP, paddingHorizontal: space.lg },
  results: { flexDirection: "row", alignItems: "center", minHeight: 48 },
  featured: { height: 210, borderRadius: 12, overflow: "hidden", justifyContent: "flex-end", backgroundColor: color.raised, borderWidth: 1, borderColor: color.hairline },
  featuredRow: { flexDirection: "row", alignItems: "flex-end", gap: space.md, padding: space.lg },
  next: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4, backgroundColor: color.primary, marginBottom: 2 },
  nextText: { color: "#fff", fontSize: 11, fontFamily: font.bold },
  attention: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: 12, borderWidth: 1, borderColor: "rgba(200,169,107,0.3)", backgroundColor: "rgba(200,169,107,0.1)" },
  attentionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(200,169,107,0.16)" },
  corner: { position: "absolute", top: 6, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  progress: { position: "absolute", left: 0, right: 0, bottom: 0, height: 4, backgroundColor: "rgba(0,0,0,0.6)" },
  progressDone: { height: 4, backgroundColor: color.primary },
  choice: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", borderRadius: radius, backgroundColor: "rgba(20,20,20,0.35)" },
  chosen: { backgroundColor: "rgba(20,20,20,0.55)", borderWidth: 3, borderColor: color.primary },
  tick: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#fff", backgroundColor: "rgba(0,0,0,0.35)" },
  ticked: { backgroundColor: color.primary, borderColor: color.primary },
  source: { position: "absolute", right: 6, bottom: 8 },
  tileTitle: { color: color.text, fontSize: 13, lineHeight: 17, fontFamily: font.medium },
  tileDetail: { color: color.muted, fontSize: 12, lineHeight: 16, fontFamily: font.regular },
  skeleton: { flexDirection: "row", flexWrap: "wrap", gap: GAP, paddingHorizontal: space.lg },
  block: { backgroundColor: color.raised, borderRadius: radius },
});
