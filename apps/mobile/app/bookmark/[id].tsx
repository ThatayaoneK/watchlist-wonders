import { useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Bookmark } from "@watchmarks/shared/database";
import { isUnresolvedBookmark } from "@watchmarks/shared/library";
import { useLibrary } from "../../components/LibraryProvider";
import { Button, Chip, Field, Message, Poster, Section, text } from "../../components/ui";
import { errorText } from "../../lib/functions";
import { PROVIDER_LABELS, STATUS_LABELS, TYPE_LABELS } from "../../lib/labels";
import { createCollection, deleteBookmark, updateBookmark, updateStatus } from "../../lib/library";
import { space } from "../../lib/theme";

const STATUSES: Bookmark["status"][] = ["backlog", "watching", "done", "dropped"];
const MAX_COLLECTIONS = 20;

export default function BookmarkScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { items, collections } = useLibrary();
  const [edit, setEdit] = useState<{ title: string; notes: string } | null>(null);
  const [newCollection, setNewCollection] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const item = items?.find((entry) => entry.bookmark.id === id);

  if (!items) return <Message busy title="Loading" />;
  if (!item) return <Message title="This item is not in your library" action={{ label: "Back to the library", onPress: () => router.dismissTo("/") }} />;

  const { bookmark } = item;
  const { metadata } = bookmark;
  const matched = metadata?.resolution_status === "matched";
  const chosen = bookmark.collection_ids ?? [];
  // Edits show at once and are sent when there is a connection, so nothing waits for them here.
  const change = (action: Promise<unknown>) => { setError(null); action.catch((cause) => setError(errorText(cause, "That change could not be saved."))); };
  const setCollections = (ids: string[]) => ids.length > MAX_COLLECTIONS
    ? setError(`An item can be in up to ${MAX_COLLECTIONS} collections.`)
    : change(updateBookmark(item, { collection_ids: ids }));
  const toggle = (collectionId: string) => setCollections(chosen.includes(collectionId) ? chosen.filter((value) => value !== collectionId) : [...chosen, collectionId]);
  const remove = () => Alert.alert("Delete this item?", `"${bookmark.title}" will be removed from your library.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => { change(deleteBookmark(bookmark.id)); router.dismissTo("/"); } },
  ]);

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Poster url={bookmark.poster_url} title={bookmark.title} size={88} />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={text.title}>{bookmark.title}</Text>
          <Text style={text.muted}>{[TYPE_LABELS[bookmark.type], bookmark.release_year, bookmark.runtime_minutes && `${bookmark.runtime_minutes} min`].filter(Boolean).join(" · ")}</Text>
          {isUnresolvedBookmark(bookmark) && <Text style={text.warning}>{metadata?.resolution_status === "needs_selection" ? "Choose a title" : "No title found yet"}</Text>}
        </View>
      </View>
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}

      <Button kind={matched ? "secondary" : "primary"} label={matched ? "Wrong title? Change it" : "Find the title"} onPress={() => router.push(`/capture/change?bookmarkId=${bookmark.id}`)} />

      <Section title="Status">
        <View style={styles.wrap}>{STATUSES.map((status) => <Chip key={status} label={STATUS_LABELS[status]} selected={bookmark.status === status} onPress={() => change(updateStatus(item, status))} />)}</View>
      </Section>

      <Section title="Collections">
        <View style={styles.wrap}>
          {collections.map((entry) => <Chip key={entry.id} label={entry.name} selected={chosen.includes(entry.id)} onPress={() => toggle(entry.id)} />)}
          <Chip label={newCollection === null ? "New collection" : "Cancel"} onPress={() => setNewCollection(newCollection === null ? "" : null)} />
        </View>
        {newCollection !== null && (
          <>
            <Field label="Collection name" value={newCollection} onChangeText={setNewCollection} autoFocus />
            <Button label="Create and add" disabled={!newCollection.trim()} onPress={() => change(createCollection(newCollection, collections).then((created) => { setNewCollection(null); return updateBookmark(item, { collection_ids: [...chosen, created] }); }))} />
          </>
        )}
      </Section>

      <Section title="Details">
        {edit ? (
          <>
            <Field label="Title" value={edit.title} onChangeText={(title) => setEdit({ ...edit, title })} maxLength={300} />
            <Field label="Notes" value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline maxLength={5000} style={{ minHeight: 96, paddingTop: 12, textAlignVertical: "top" }} />
            <Button kind="primary" label="Save changes" disabled={!edit.title.trim()} onPress={() => { change(updateBookmark(item, { title: edit.title.trim(), notes: edit.notes.trim() || null })); setEdit(null); }} />
            <Button kind="quiet" label="Cancel" onPress={() => setEdit(null)} />
          </>
        ) : (
          <>
            {typeof metadata?.overview === "string" && <Text style={text.body}>{metadata.overview}</Text>}
            <Text style={bookmark.notes ? text.body : text.muted}>{bookmark.notes || "No notes yet."}</Text>
            <Button label="Edit title and notes" onPress={() => setEdit({ title: bookmark.title, notes: bookmark.notes ?? "" })} />
          </>
        )}
      </Section>

      {/^https?:\/\//i.test(bookmark.source_url ?? "") && (
        <Section title="Saved from">
          <Text style={text.muted}>{[PROVIDER_LABELS[bookmark.provider], metadata?.source_title, metadata?.source_author && `by ${metadata.source_author}`].filter(Boolean).join(" · ")}</Text>
          <Button label="Open the original" onPress={() => change(Linking.openURL(bookmark.source_url!))} />
        </Section>
      )}
      <Button kind="danger" label="Delete" onPress={remove} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl, paddingBottom: 48 },
  header: { flexDirection: "row", gap: space.lg },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
