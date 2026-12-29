import { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Bookmark } from "@watchmarks/shared/database";
import { browseLibrary, isUnresolvedBookmark, LIBRARY_SORTS, type LibraryFilters, type LibrarySort } from "@watchmarks/shared/library";
import { useCaptures } from "../components/CaptureProvider";
import { useLibrary } from "../components/LibraryProvider";
import { Button, Chip, Field, Message, Poster, text } from "../components/ui";
import { errorText } from "../lib/functions";
import { PROVIDER_LABELS, STATUS_LABELS, TYPE_LABELS } from "../lib/labels";
import { color, space } from "../lib/theme";

const present = <T extends string>(items: Bookmark[], pick: (item: Bookmark) => T): T[] => [...new Set(items.map(pick))].sort();

export default function LibraryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ collection?: string }>();
  const { items, collections, failed, retry } = useLibrary();
  const { save } = useCaptures();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<LibraryFilters>({});
  const [sort, setSort] = useState<LibrarySort>("newest");
  const bookmarks = useMemo(() => (items ?? []).map((item) => item.bookmark), [items]);
  const active = useMemo(() => ({ ...filters, collection: params.collection }), [filters, params.collection]);
  const shown = useMemo(() => browseLibrary(bookmarks, search, active, sort), [bookmarks, search, active, sort]);
  const unresolved = useMemo(() => bookmarks.filter(isUnresolvedBookmark).length, [bookmarks]);
  const collectionName = params.collection === "none" ? "Not in a collection" : collections.find((item) => item.id === params.collection)?.name;
  const filterCount = Object.values(active).filter(Boolean).length;
  const toggle = (key: keyof LibraryFilters, value: string) => setFilters((old) => ({ ...old, [key]: old[key] === value ? undefined : value }));
  const clear = () => { setFilters({}); setSearch(""); router.setParams({ collection: undefined }); };

  const add = async () => {
    try {
      await save(adding ?? "", params.collection && params.collection !== "none" ? params.collection : undefined);
      setAdding(null); setAddError(null);
    } catch (error) { setAddError(errorText(error)); }
  };

  if (failed && !items) return <Message title="Couldn't load your library" detail="Check your connection and try again." action={{ label: "Try again", onPress: retry }} />;
  if (!items) return <Message busy title="Loading your library" />;

  return (
    <View style={styles.root}>
      <View style={styles.bar}>
        <Field label="Search your library" value={search} onChangeText={setSearch} autoCorrect={false} returnKeyType="search" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
          <Chip label={adding === null ? "Add" : "Cancel"} onPress={() => { setAdding(adding === null ? "" : null); setAddError(null); }} />
          <Chip label={filterCount ? `Filters (${filterCount})` : "Filters"} selected={showFilters} onPress={() => setShowFilters(!showFilters)} />
          {unresolved > 0 && <Chip label={`Needs a title (${unresolved})`} selected={filters.attention === "yes"} onPress={() => toggle("attention", "yes")} />}
          <Chip label="Collections" onPress={() => router.push("/collections")} />
          <Chip label="Save history" onPress={() => router.push("/captures")} />
          <Chip label="Settings" onPress={() => router.push("/settings")} />
        </ScrollView>
        {adding !== null && (
          <View style={styles.add}>
            <Field label="Paste a link or type a title" value={adding} onChangeText={setAdding} autoFocus autoCapitalize="none" onSubmitEditing={() => void add()} />
            {addError && <Text style={text.error}>{addError}</Text>}
            <Button kind="primary" label="Save" disabled={!adding.trim()} onPress={() => void add()} />
          </View>
        )}
        {showFilters && (
          <View style={styles.filters}>
            <Options title="Sort" options={LIBRARY_SORTS} value={sort} onPick={(value) => setSort(value as LibrarySort)} />
            <Options title="Saved from" options={present(bookmarks, (item) => item.provider).map((value) => ({ value, label: PROVIDER_LABELS[value] }))} value={filters.provider} onPick={(value) => toggle("provider", value)} />
            <Options title="Type" options={present(bookmarks, (item) => item.type).map((value) => ({ value, label: TYPE_LABELS[value] }))} value={filters.type} onPick={(value) => toggle("type", value)} />
            <Options title="Status" options={present(bookmarks, (item) => item.status).map((value) => ({ value, label: STATUS_LABELS[value] }))} value={filters.status} onPick={(value) => toggle("status", value)} />
          </View>
        )}
        {collectionName && (
          <View style={styles.collection}><Text style={text.title}>{collectionName}</Text><Button kind="quiet" label="Show all" onPress={() => router.setParams({ collection: undefined })} /></View>
        )}
      </View>
      <FlatList
        data={shown}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={shown.length ? undefined : { flexGrow: 1 }}
        renderItem={({ item }) => <Row item={item} onPress={() => router.push(`/bookmark/${item.id}`)} />}
        ListEmptyComponent={bookmarks.length
          ? <Message title="Nothing matches" detail="Try another search or fewer filters." action={{ label: "Clear search and filters", onPress: clear }} />
          : <Message title="Your library is empty" detail="In any app, tap Share and choose Watchmarks. You can also tap Add above." />}
      />
    </View>
  );
}

function Row({ item, onPress }: { item: Bookmark; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}>
      <Poster url={item.poster_url} title={item.title} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={text.item} numberOfLines={2}>{item.title}</Text>
        <Text style={text.muted}>{[TYPE_LABELS[item.type], item.release_year, PROVIDER_LABELS[item.provider], STATUS_LABELS[item.status]].filter(Boolean).join(" · ")}</Text>
        {isUnresolvedBookmark(item) && <Text style={text.warning}>{item.metadata?.resolution_status === "needs_selection" ? "Choose a title" : "No title found yet"}</Text>}
      </View>
    </Pressable>
  );
}

function Options({ title, options, value, onPick }: { title: string; options: ReadonlyArray<{ value: string; label: string }>; value?: string; onPick: (value: string) => void }) {
  if (!options.length) return null;
  return (
    <View style={{ gap: space.xs }}>
      <Text style={text.muted}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {options.map((option) => <Chip key={option.value} label={option.label} selected={option.value === value} onPress={() => onPick(option.value)} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { padding: space.md, gap: space.sm, borderBottomWidth: 1, borderBottomColor: color.border },
  row: { gap: space.sm, alignItems: "center" },
  add: { gap: space.sm },
  filters: { gap: space.sm },
  collection: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  item: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
});
