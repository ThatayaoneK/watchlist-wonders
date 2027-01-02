import { FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, space } from "../lib/theme";
import { IconButton, text } from "./ui";

/** One choice out of a list, over the whole screen. */
export function ChoiceList<T extends string>({ title, options, chosen, onChoose, onClose }: { title: string; options: ReadonlyArray<{ value: T; label: string }>; chosen: T; onChoose: (value: T) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.sheet, { paddingTop: insets.top + space.md }]}>
        <View style={styles.head}><Text accessibilityRole="header" style={[text.title, { flex: 1 }]}>{title}</Text><IconButton icon="x" label="Close" onPress={onClose} /></View>
        <FlatList data={options} keyExtractor={(item) => item.value} contentContainerStyle={{ paddingBottom: insets.bottom + space.lg }} initialNumToRender={60} renderItem={({ item }) => (
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: item.value === chosen }} onPress={() => { onChoose(item.value); onClose(); }} style={({ pressed }) => [styles.option, pressed && { opacity: 0.6 }]}>
            <Text style={[text.body, { flex: 1, fontSize: 16 }]}>{item.label}</Text>{item.value === chosen && <Feather name="check" size={18} color={color.gold} />}
          </Pressable>
        )} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: color.background, gap: space.md },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg },
  option: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: space.lg },
});
