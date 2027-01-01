import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, BackHandler, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withCollection } from "@watchmarks/shared/library";
import { errorText } from "../lib/functions";
import { createCollection, deleteBookmark, updateBookmark, updateStatus, type StoredBookmark } from "../lib/library";
import { color, font, space } from "../lib/theme";
import { useLibrary } from "./LibraryProvider";
import { Button, Field, IconButton, text, type IconName } from "./ui";

interface Selection {
  /** Null when nothing is being chosen. An empty set means choosing has started. */
  ids: ReadonlySet<string> | null;
  start: (id?: string) => void;
  toggle: (id: string) => void;
  add: (ids: string[]) => void;
  stop: () => void;
}
const SelectionContext = createContext<Selection | null>(null);

/** Which posters are chosen on the library screen. The bar at the bottom acts on them. */
export function SelectionProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  const value = useMemo<Selection>(() => ({
    ids,
    // The keyboard would cover the bar.
    start: (id) => { Keyboard.dismiss(); setIds(new Set(id ? [id] : [])); },
    toggle: (id) => setIds((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; }),
    add: (more) => setIds((old) => new Set([...(old ?? []), ...more])),
    stop: () => setIds(null),
  }), [ids]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (!selection) throw new Error("SelectionProvider is missing");
  return selection;
}

export function SelectionBar({ style }: { style?: StyleProp<ViewStyle> }) {
  const { ids, stop } = useSelection();
  const { items } = useLibrary();
  const [choosing, setChoosing] = useState(false);
  const chosen = (items ?? []).filter((item) => ids?.has(item.bookmark.id));
  const count = chosen.length;
  const allWatched = count > 0 && chosen.every((item) => item.bookmark.status === "done");

  // The back button ends choosing, unless another screen is open on top.
  const inFront = usePathname() === "/";
  useEffect(() => {
    if (!inFront) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { stop(); return true; });
    return () => back.remove();
  }, [stop, inFront]);

  // Changes show at once and are sent when there is a connection, so the bar closes without waiting.
  const each = (action: (item: StoredBookmark) => Promise<unknown> | undefined) => {
    stop();
    void Promise.allSettled(chosen.map(async (item) => action(item))).then((results) => {
      const failed = results.filter((result) => result.status === "rejected");
      if (failed.length) Alert.alert(failed.length === 1 ? "1 item was not changed" : `${failed.length} items were not changed`, errorText(failed[0].reason, "Please try again."));
    });
  };
  const remove = () => Alert.alert(count === 1 ? "Delete this item?" : `Delete ${count} items?`, `${count === 1 ? `"${chosen[0].bookmark.title}"` : "They"} will be removed from your library. This can't be undone.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => each((item) => deleteBookmark(item.bookmark.id)) },
  ]);

  return (
    <View style={[styles.bar, style]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Stop selecting" onPress={stop} style={({ pressed }) => [styles.close, pressed && styles.dim]}><Feather name="x" size={20} color="#fff" /></Pressable>
      <Text accessibilityLiveRegion="polite" accessibilityLabel={`${count} selected`} style={styles.count}>{count}</Text>
      <Action icon={allWatched ? "rotate-ccw" : "check"} label={allWatched ? "Not watched" : "Watched"} disabled={!count} onPress={() => each((item) => allWatched ? updateStatus(item, "backlog") : item.bookmark.status === "done" ? undefined : updateStatus(item, "done"))} />
      <Action icon="folder-plus" label="Collection" disabled={!count} onPress={() => setChoosing(true)} />
      <Action icon="trash-2" label="Delete" tint={color.danger} disabled={!count} onPress={remove} />
      {choosing && <CollectionSheet count={count} onClose={() => setChoosing(false)} onChoose={(id) => {
        setChoosing(false);
        each((item) => { const next = withCollection(item.bookmark, id); return next ? updateBookmark(item, { collection_ids: next }) : undefined; });
      }} />}
    </View>
  );
}

function Action({ icon, label, onPress, disabled, tint = "#fff" }: { icon: IconName; label: string; onPress: () => void; disabled: boolean; tint?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, (pressed || disabled) && styles.dim]}>
      <Feather name={icon} size={20} color={tint} /><Text style={[styles.label, { color: tint }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function CollectionSheet({ count, onChoose, onClose }: { count: number; onChoose: (id: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { collections } = useLibrary();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = () => { setError(null); createCollection(name, collections).then(onChoose, (cause) => setError(errorText(cause))); };
  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <ScrollView style={{ backgroundColor: color.background }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.lg, paddingHorizontal: space.lg, gap: space.md }}>
        <View style={styles.line}><Text accessibilityRole="header" style={[text.title, { flex: 1 }]}>Add {count === 1 ? "1 item" : `${count} items`} to</Text><IconButton icon="x" label="Close" onPress={onClose} /></View>
        <View style={styles.line}>
          <View style={{ flex: 1 }}><Field icon="folder-plus" label="New collection name" value={name} onChangeText={setName} /></View>
          <Button kind="primary" label="Create" disabled={!name.trim()} onPress={create} />
        </View>
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
        {collections.map((item) => (
          <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name} onPress={() => onChoose(item.id)} style={({ pressed }) => [styles.option, pressed && styles.dim]}>
            <Feather name="folder" size={20} color={color.gold} /><Text style={[text.body, { flex: 1, fontSize: 16 }]} numberOfLines={1}>{item.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row", alignItems: "center", alignSelf: "center", width: "92%", maxWidth: 460, height: 68, padding: 6, borderRadius: 34,
    backgroundColor: "#232326", borderWidth: 1, borderColor: "rgba(229,9,20,0.6)", boxShadow: "0 10px 28px rgba(0,0,0,0.6)",
  },
  close: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  count: { minWidth: 40, textAlign: "center", color: "#fff", fontSize: 18, fontFamily: font.bold },
  action: { flex: 1, height: 54, alignItems: "center", justifyContent: "center", gap: 3 },
  label: { fontSize: 11, fontFamily: font.medium },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm },
  option: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 52, borderBottomWidth: 1, borderBottomColor: color.hairline },
  dim: { opacity: 0.45 },
});
