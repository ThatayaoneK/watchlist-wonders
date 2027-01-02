import { useState } from "react";
import { Alert, Image, Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Bookmark } from "@watchmarks/shared/database";
import { bookmarkGenres, isUnresolvedBookmark, MAX_COLLECTIONS } from "@watchmarks/shared/library";
import { Cover, ProviderBadge, tint } from "../../components/Cover";
import { Episodes } from "../../components/Episodes";
import { useLibrary } from "../../components/LibraryProvider";
import { SavedFromPosts } from "../../components/Posts";
import { useReminders } from "../../components/ReminderProvider";
import { CastAndSimilar, Stars, TrailerButton, WhereToWatch } from "../../components/TitleFacts";
import { Button, Card, Chip, Field, Message, Section, text, type IconName } from "../../components/ui";
import { coverUrl, shortTitle } from "../../lib/cover";
import { remindAt, reminderLabel } from "@watchmarks/shared/reminders";
import { titleRef } from "@watchmarks/shared/watch";
import { errorText } from "../../lib/functions";
import { PROVIDER_LABELS, STATUS_LABELS, TYPE_LABELS } from "../../lib/labels";
import { createCollection, deleteBookmark, updateBookmark, updateStatus } from "../../lib/library";
import { color, font, space } from "../../lib/theme";

const STATUSES: Array<[Bookmark["status"], IconName]> = [["backlog", "bookmark"], ["watching", "play"], ["done", "check"], ["dropped", "slash"]];

export default function BookmarkScreen() {
  const { id, found } = useLocalSearchParams<{ id: string; /** Set when a search has just found the title. */ found?: string }>();
  const router = useRouter();
  const { items, collections } = useLibrary();
  const { forBookmark, remove: removeReminder } = useReminders();
  const [edit, setEdit] = useState<{ title: string; notes: string } | null>(null);
  const [newCollection, setNewCollection] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const item = items?.find((entry) => entry.bookmark.id === id);

  if (!items) return <Message busy title="Loading" />;
  if (!item) return <Message icon="search" title="This item is not in your library" action={{ label: "Back to the library", onPress: () => router.dismissTo("/") }} />;

  const { bookmark } = item;
  const { metadata } = bookmark;
  const matched = metadata?.resolution_status === "matched";
  const unresolved = isUnresolvedBookmark(bookmark);
  const picture = coverUrl(bookmark.backdrop_url) ?? coverUrl(bookmark.poster_url);
  const genres = bookmarkGenres(bookmark).slice(0, 4);
  const hasSource = /^https?:\/\//i.test(bookmark.source_url ?? "");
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

  const title = titleRef(bookmark);
  const reminder = forBookmark(bookmark.id);
  const match = () => router.push(`/capture/change?bookmarkId=${bookmark.id}&search=1`);

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.hero}>
        {!picture && <LinearGradient colors={tint(bookmark.provider)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
        {picture && <Image source={{ uri: picture }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={coverUrl(bookmark.backdrop_url) ? 0 : 14} accessibilityIgnoresInvertColors />}
        <LinearGradient colors={["rgba(20,20,20,0.7)", "rgba(20,20,20,0.25)", color.background]} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
      </View>
      <View style={styles.header}>
        <Cover url={bookmark.poster_url} provider={bookmark.provider} width={116} style={styles.poster} />
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={text.title}>{shortTitle(bookmark.title)}</Text>
          <Text style={text.muted}>{[TYPE_LABELS[bookmark.type], bookmark.release_year, bookmark.runtime_minutes && `${bookmark.runtime_minutes} min`].filter(Boolean).join(" · ")}</Text>
          {found && !unresolved && <Text accessibilityLiveRegion="polite" style={text.success}>Title found</Text>}
          {unresolved && <Text style={text.warning}>{metadata?.resolution_status === "needs_selection" ? "Choose a title" : "No title found yet"}</Text>}
        </View>
      </View>
      {genres.length > 0 && <View style={styles.wrap}>{genres.map((genre) => <View key={genre} style={styles.genre}><Text style={styles.genreText}>{genre}</Text></View>)}</View>}
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}

      <View style={{ gap: space.sm }}>
        {title && <TrailerButton title={title} />}
        {!matched && <Button kind="primary" icon="search" label="Find the title" onPress={match} />}
        {hasSource && <Button icon="external-link" label="Open the original" onPress={() => change(Linking.openURL(bookmark.source_url!))} />}
      </View>

      {title && bookmark.type === "series" && <Episodes bookmark={bookmark} title={title} onChange={(update) => change(updateBookmark(item, update))} />}
      {title && <WhereToWatch bookmark={bookmark} title={title} />}

      <Section title="Status">
        <View style={styles.wrap}>{STATUSES.map(([status, icon]) => <Chip key={status} icon={icon} label={STATUS_LABELS[status]} selected={bookmark.status === status || (status === "backlog" && bookmark.status === "scheduled")} onPress={() => change(updateStatus(item, status))} />)}</View>
      </Section>

      <Section title="Reminder">
        {reminder && <Text style={text.body}>{reminderLabel(remindAt(reminder), new Date())}</Text>}
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button style={{ flex: 1 }} icon="bell" label={reminder ? "Change" : "Remind me to watch it"} onPress={() => router.push(`/remind/${bookmark.id}`)} />
          {reminder && <Button style={{ flex: 1 }} label="Remove" onPress={() => change(removeReminder(bookmark.id))} />}
        </View>
      </Section>

      <Section title="My rating"><Stars value={bookmark.user_rating ?? null} onChange={(user_rating) => change(updateBookmark(item, { user_rating }))} /></Section>

      <Section title="Collections">
        <View style={styles.wrap}>
          {collections.map((entry) => <Chip key={entry.id} label={entry.name} selected={chosen.includes(entry.id)} onPress={() => toggle(entry.id)} />)}
          <Chip icon={newCollection === null ? "plus" : "x"} label={newCollection === null ? "New collection" : "Cancel"} onPress={() => setNewCollection(newCollection === null ? "" : null)} />
        </View>
        {newCollection !== null && (
          <>
            <Field label="Collection name" value={newCollection} onChangeText={setNewCollection} autoFocus />
            <Button kind="primary" label="Create and add" disabled={!newCollection.trim()} onPress={() => change(createCollection(newCollection, collections).then((created) => { setNewCollection(null); return updateBookmark(item, { collection_ids: [...chosen, created] }); }))} />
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
            <Button icon="edit-2" label="Edit title and notes" onPress={() => setEdit({ title: bookmark.title, notes: bookmark.notes ?? "" })} />
          </>
        )}
      </Section>

      {title && <CastAndSimilar title={title} />}

      {hasSource && (
        <Section title="Saved from">
          <Card style={styles.source}>
            <ProviderBadge provider={bookmark.provider} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={text.item} numberOfLines={2}>{metadata?.source_title || PROVIDER_LABELS[bookmark.provider]}</Text>
              <Text style={text.muted} numberOfLines={1}>{[PROVIDER_LABELS[bookmark.provider], metadata?.source_author && `by ${metadata.source_author}`].filter(Boolean).join(" · ")}</Text>
            </View>
          </Card>
        </Section>
      )}
      <SavedFromPosts bookmark={bookmark} />
      <View style={{ gap: space.sm }}>
        {matched && <Button icon="refresh-cw" label="Wrong title? Change it" onPress={match} />}
        <Button kind="danger" icon="trash-2" label="Delete" onPress={remove} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.xl, paddingBottom: 48 },
  hero: { height: 270, marginHorizontal: -space.lg, marginBottom: -space.xl, backgroundColor: color.raised },
  header: { flexDirection: "row", gap: space.lg, marginTop: -84 },
  poster: { borderWidth: 1, borderColor: color.hairline },
  heading: { flex: 1, gap: 6, justifyContent: "flex-end" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  genre: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: "rgba(200,169,107,0.4)" },
  genreText: { color: color.gold, fontSize: 12, fontFamily: font.medium },
  source: { flexDirection: "row", alignItems: "center" },
});
