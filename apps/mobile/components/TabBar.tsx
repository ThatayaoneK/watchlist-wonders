import { useEffect, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter, type Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, font } from "../lib/theme";
import { CaptureNotices } from "./CaptureNotices";
import type { IconName } from "./ui";

type Props = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];
const TABS: Record<string, { label: string; icon: IconName }> = {
  index: { label: "Library", icon: "film" }, collections: { label: "Collections", icon: "folder" },
  captures: { label: "History", icon: "clock" }, settings: { label: "Settings", icon: "settings" },
};

/** The web app's bottom bar, with Add in the middle. Save results sit right above it. */
export function TabBar({ state, navigation }: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const listeners = [Keyboard.addListener("keyboardDidShow", () => setTyping(true)), Keyboard.addListener("keyboardDidHide", () => setTyping(false))];
    return () => listeners.forEach((listener) => listener.remove());
  }, []);

  const tabs = state.routes.map((route, index) => {
    const tab = TABS[route.name];
    if (!tab) return null;
    const active = state.index === index;
    const press = () => {
      const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
      if (!active && !event.defaultPrevented) navigation.navigate(route.name);
    };
    return (
      <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: active }} onPress={press} style={styles.tab}>
        <View style={[styles.dot, active && { backgroundColor: color.primary }]} />
        <Feather name={tab.icon} size={21} color={active ? "#fff" : INACTIVE} />
        <Text style={[styles.label, active && { color: "#fff" }]} numberOfLines={1}>{tab.label}</Text>
      </Pressable>
    );
  });
  const open = state.routes[state.index];
  const collection = open?.name === "index" ? (open.params as { collection?: string } | undefined)?.collection : undefined;
  tabs.splice(2, 0, (
    <Pressable key="add" accessibilityRole="button" accessibilityLabel="Add" onPress={() => router.push({ pathname: "/add", params: collection ? { collection } : {} })} style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}>
      <View style={styles.add}><Feather name="plus" size={24} color="#fff" /></View>
    </Pressable>
  ));

  return (
    <View>
      <CaptureNotices />
      {!typing && <View accessibilityRole="tablist" style={[styles.bar, { paddingBottom: insets.bottom }]}>{tabs}</View>}
    </View>
  );
}

const INACTIVE = "rgba(255,255,255,0.6)";
const styles = StyleSheet.create({
  bar: { flexDirection: "row", backgroundColor: color.background, borderTopWidth: 1, borderTopColor: color.hairline },
  tab: { flex: 1, height: 60, alignItems: "center", justifyContent: "center", gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2 },
  label: { color: INACTIVE, fontSize: 11, fontFamily: font.medium },
  add: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: color.primary, boxShadow: "0 0 14px rgba(229,9,20,0.4)" },
});
