import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { color, space } from "../lib/theme";
import { Card, text, type IconName } from "./ui";

export interface SearchOutcome { tone: "found" | "nothing" | "failed"; title: string; detail?: string }

const LOOKS: Record<SearchOutcome["tone"], [IconName, string]> = {
  found: ["check-circle", color.success], nothing: ["help-circle", color.warning], failed: ["alert-circle", color.danger],
};

/** Shows how far the work is, or keeps moving while that is not known. */
export function ProgressBar({ part }: { part?: number }) {
  const [width, setWidth] = useState(0);
  const slide = useRef(new Animated.Value(0)).current;
  const moving = !part;
  useEffect(() => {
    if (!moving || !width) return;
    slide.setValue(0);
    const loop = Animated.loop(Animated.timing(slide, { toValue: 1, duration: 1_300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [moving, width, slide]);
  const translateX = slide.interpolate({ inputRange: [0, 1], outputRange: [-width * 0.4, width] });
  return (
    <View style={styles.track} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {moving
        ? <Animated.View style={[styles.fill, { width: width * 0.4, transform: [{ translateX }] }]} />
        : <View style={[styles.fill, { width: `${Math.min(part, 1) * 100}%` }]} />}
    </View>
  );
}

/** Says that a search is still going, and afterwards how it ended. */
export function SearchStatus({ searching, outcome }: { searching: boolean; outcome: SearchOutcome | null }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!searching) return;
    setSeconds(0);
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1_000)), 1_000);
    return () => clearInterval(timer);
  }, [searching]);

  if (searching) {
    return (
      <Card style={styles.card}>
        <View style={styles.row}>
          <ActivityIndicator color={color.primary} />
          <Text accessibilityLiveRegion="polite" style={[text.item, { flex: 1 }]}>{seconds < 20 ? "Searching for the title" : "Still searching"}</Text>
          <Text style={text.muted}>{seconds}s</Text>
        </View>
        <ProgressBar />
        <Text style={text.muted}>This can take up to a minute. You can also search by name below.</Text>
      </Card>
    );
  }
  if (!outcome) return null;
  const [icon, tint] = LOOKS[outcome.tone];
  return (
    <Card style={[styles.card, styles.row]}>
      <Feather name={icon} size={22} color={tint} />
      <View accessibilityLiveRegion="polite" style={{ flex: 1, gap: 2 }}>
        <Text style={text.item}>{outcome.title}</Text>
        {outcome.detail && <Text style={text.muted}>{outcome.detail}</Text>}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, gap: space.md },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  track: { height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: color.raised },
  fill: { height: 4, borderRadius: 2, backgroundColor: color.primary },
});
