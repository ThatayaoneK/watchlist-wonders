import { useState } from "react";
import { Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import type { BookmarkCollection } from "@watchmarks/shared/database";
import { useLibrary } from "../components/LibraryProvider";
import { Button, Field, Message, text } from "../components/ui";
import { errorText } from "../lib/functions";
import { createCollection, deleteCollection, renameCollection } from "../lib/library";
import { color, radius, space } from "../lib/theme";

export default function CollectionsScreen() {
  const router = useRouter();
  const { items, collections } = useLibrary();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = (action: Promise<unknown>) => { setError(null); action.catch((cause) => setError(errorText(cause))); };
  const count = (id: string) => (items ?? []).filter((item) => item.bookmark.collection_ids?.includes(id)).length;
  const remove = (item: BookmarkCollection) => Alert.alert(`Delete "${item.name}"?`, "The items in it stay in your library.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => attempt(deleteCollection(item.id)) },
  ]);

  return (
    <FlatList
      data={collections}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={styles.block}>
          <Field label="New collection name" value={name} onChangeText={setName} />
          <Button kind="primary" label="Create" disabled={!name.trim()} onPress={() => attempt(createCollection(name, collections).then(() => setName("")))} />
          {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
        </View>
      }
      ListEmptyComponent={<Message title="No collections yet" detail="Group what you save, such as films for the weekend." />}
      renderItem={({ item }) => renaming?.id === item.id ? (
        <View style={styles.card}>
          <Field label="Collection name" value={renaming.name} onChangeText={(value) => setRenaming({ id: item.id, name: value })} autoFocus />
          <View style={styles.row}>
            <Button label="Save name" disabled={!renaming.name.trim()} onPress={() => attempt(renameCollection(item.id, renaming.name, collections).then(() => setRenaming(null)))} />
            <Button kind="quiet" label="Cancel" onPress={() => setRenaming(null)} />
          </View>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={text.item}>{item.name}</Text>
          <Text style={text.muted}>{count(item.id) === 1 ? "1 item" : `${count(item.id)} items`}</Text>
          <View style={styles.row}>
            <Button label="Open" onPress={() => router.dismissTo({ pathname: "/", params: { collection: item.id } })} />
            <Button kind="quiet" label="Rename" onPress={() => setRenaming({ id: item.id, name: item.name })} />
            <Button kind="danger" label="Delete" onPress={() => remove(item)} />
          </View>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.md, flexGrow: 1 },
  block: { gap: space.sm },
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  card: { gap: space.sm, padding: space.md, borderRadius: radius, backgroundColor: color.card },
});
