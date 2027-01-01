import { useEffect, useRef, useState } from "react";
import { Animated, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter, type Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, font, space } from "../lib/theme";
import { CaptureNotices } from "./CaptureNotices";
import { SelectionBar, useSelection } from "./Selection";
import type { IconName } from "./ui";

type Props = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];
const TABS: Record<string, { label: string; icon: IconName }> = {
  index: { label: "Library", icon: "film" }, collections: { label: "Collections", icon: "folder" },
  captures: { label: "History", icon: "clock" }, settings: { label: "Settings", icon: "settings" },
};

const ADD_SLOT = 2;
const SLOTS = 5;
const INSIDE = 6;

/** A floating bar with Add in the middle. Screens scroll behind it, and save results float right above it. */
export function TabBar({ state, navigation, onHeight }: Props & { onHeight: (height: number) => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const selecting = useSelection().ids !== null;
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const listeners = [Keyboard.addListener("keyboardDidShow", () => setTyping(true)), Keyboard.addListener("keyboardDidHide", () => setTyping(false))];
    return () => listeners.forEach((listener) => listener.remove());
  }, []);

  // The highlight slides to the open tab. It appears in place the first time the bar is measured.
  const [slot, setSlot] = useState(0);
  const place = (state.index < ADD_SLOT ? state.index : state.index + 1) * slot;
  const slide = useRef(new Animated.Value(0)).current;
  const measured = useRef(false);
  useEffect(() => {
    if (!slot) return;
    if (measured.current) Animated.spring(slide, { toValue: place, useNativeDriver: true, speed: 18, bounciness: 5 }).start();
    else slide.setValue(place);
    measured.current = true;
  }, [place, slot, slide]);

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
        <Feather name={tab.icon} size={21} color={active ? "#fff" : INACTIVE} />
        <Text style={[styles.label, active && { color: "#fff" }]} numberOfLines={1}>{tab.label}</Text>
      </Pressable>
    );
  });
  const open = state.routes[state.index];
  const collection = open?.name === "index" ? (open.params as { collection?: string } | undefined)?.collection : undefined;
  tabs.splice(ADD_SLOT, 0, (
    <Pressable key="add" accessibilityRole="button" accessibilityLabel="Add" onPress={() => router.push({ pathname: "/add", params: collection ? { collection } : {} })} style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}>
      <View style={styles.add}><Feather name="plus" size={24} color="#fff" /></View>
    </Pressable>
  ));

  return (
    <View pointerEvents="box-none" style={styles.dock} onLayout={(event) => onHeight(event.nativeEvent.layout.height)}>
      <LinearGradient pointerEvents="none" colors={["rgba(20,20,20,0)", "rgba(20,20,20,0.85)", color.background]} locations={[0, 0.6, 1]} style={StyleSheet.absoluteFill} />
      <CaptureNotices floating />
      {selecting ? <SelectionBar style={{ marginBottom: insets.bottom + space.md }} /> : !typing && (
        <View accessibilityRole="tablist" style={[styles.bar, { marginBottom: insets.bottom + space.md }]} onLayout={(event) => setSlot((event.nativeEvent.layout.width - 2 - INSIDE * 2) / SLOTS)}>
          {slot > 0 && <Animated.View pointerEvents="none" style={[styles.highlight, { width: slot, transform: [{ translateX: slide }] }]} />}
          {tabs}
        </View>
      )}
    </View>
  );
}

const INACTIVE = "rgba(255,255,255,0.6)";
const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: space.md },
  bar: {
    flexDirection: "row", alignSelf: "center", width: "92%", maxWidth: 460, height: 68, padding: INSIDE, borderRadius: 34,
    backgroundColor: "#232326", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", boxShadow: "0 10px 28px rgba(0,0,0,0.6)",
  },
  highlight: { position: "absolute", top: INSIDE, bottom: INSIDE, left: INSIDE, borderRadius: 28, backgroundColor: "rgba(255,255,255,0.1)" },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3 },
  label: { color: INACTIVE, fontSize: 10.5, fontFamily: font.medium },
  add: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: color.primary, boxShadow: "0 0 16px rgba(229,9,20,0.45)" },
});
