import { useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import type { Bookmark, BookmarkCollection } from "@watchmarks/shared/database";
import { Bell } from "../../components/Bell";
import { Cover } from "../../components/Cover";
import { useDock } from "../../components/Dock";
import { useLibrary } from "../../components/LibraryProvider";
import { Button, Card, Field, Glow, IconButton, Message, ScreenHeader, text } from "../../components/ui";
import { errorText } from "../../lib/functions";
import { createCollection, deleteCollection, renameCollection } from "../../lib/library";
import { coverUrl } from "../../lib/cover";
import { color, space } from "../../lib/theme";

export default function CollectionsScreen() {
  const dock = useDock();
  const router = useRouter();
  const { items, collections } = useLibrary();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = (action: Promise<unknown>) => { setError(null); action.catch((cause) => setError(errorText(cause))); };
  // Items with a picture come first, so a collection shows its best covers.
  const inside = (id: string) => (items ?? []).map((item) => item.bookmark).filter((item) => item.collection_ids?.includes(id))
    .sort((left, right) => Number(Boolean(coverUrl(right.poster_url))) - Number(Boolean(coverUrl(left.poster_url))));
  const open = (id: string) => router.navigate({ pathname: "/", params: { collection: id } });
  const remove = (item: BookmarkCollection) => Alert.alert(`Delete "${item.name}"?`, "The items in it stay in your library.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => attempt(deleteCollection(item.id)) },
  ]);

  return (
    <View style={{ flex: 1 }}>
      <Glow />
      <ScreenHeader title="Collections" detail="Group what you save, such as films for the weekend."><Bell /></ScreenHeader>
      <FlatList
        data={collections}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: dock + space.md }]}
        ListHeaderComponent={
          <View style={styles.block}>
            <View style={styles.create}>
              <View style={{ flex: 1 }}><Field icon="folder-plus" label="New collection name" value={name} onChangeText={setName} /></View>
              <Button kind="primary" label="Create" disabled={!name.trim()} onPress={() => attempt(createCollection(name, collections).then(() => setName("")))} />
            </View>
            {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
          </View>
        }
        ListEmptyComponent={<Message icon="folder" title="No collections yet" detail="Name your first one above, then add items to it from their page." />}
        renderItem={({ item }) => renaming?.id === item.id ? (
          <Card>
            <Field label="Collection name" value={renaming.name} onChangeText={(value) => setRenaming({ id: item.id, name: value })} autoFocus />
            <View style={styles.row}>
              <Button kind="primary" label="Save name" disabled={!renaming.name.trim()} onPress={() => attempt(renameCollection(item.id, renaming.name, collections).then(() => setRenaming(null)))} />
              <Button kind="quiet" label="Cancel" onPress={() => setRenaming(null)} />
            </View>
          </Card>
        ) : (
          <Folder item={item} contents={inside(item.id)} onOpen={() => open(item.id)} onRename={() => setRenaming({ id: item.id, name: item.name })} onDelete={() => remove(item)} />
        )}
      />
    </View>
  );
}

function Folder({ item, contents, onOpen, onRename, onDelete }: { item: BookmarkCollection; contents: Bookmark[]; onOpen: () => void; onRename: () => void; onDelete: () => void }) {
  return (
    <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${item.name}`} onPress={onOpen} style={({ pressed }) => [styles.covers, pressed && { opacity: 0.7 }]}>
        {Array.from({ length: 4 }, (_, index) => contents[index]
          ? <Cover key={index} url={contents[index].poster_url} provider={contents[index].provider} width="25%" style={styles.cover} />
          : <View key={index} style={[styles.cover, styles.blank]}>{contents.length === 0 && index === 0 && <Feather name="folder" size={24} color={color.muted} />}</View>)}
      </Pressable>
      <View style={styles.foot}>
        <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={onOpen} style={{ flex: 1 }}>
          <Text style={text.item} numberOfLines={1}>{item.name}</Text>
          <Text style={text.muted}>{contents.length === 1 ? "1 item" : `${contents.length} items`}</Text>
        </Pressable>
        <IconButton icon="edit-2" label={`Rename ${item.name}`} onPress={onRename} style={styles.tool} />
        <IconButton icon="trash-2" label={`Delete ${item.name}`} tint={color.danger} onPress={onDelete} style={styles.tool} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.lg, flexGrow: 1 },
  block: { gap: space.sm },
  create: { flexDirection: "row", gap: space.sm },
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  covers: { flexDirection: "row", height: 124, overflow: "hidden" },
  cover: { width: "25%", height: 124, aspectRatio: undefined, borderRadius: 0 },
  blank: { alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
  foot: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingLeft: space.lg, paddingRight: space.xs, paddingVertical: space.sm },
  tool: { backgroundColor: "transparent" },
});
