import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import type { CaptureMatchCandidate } from "@watchmarks/shared/capture";
import { color, space } from "../lib/theme";
import { Cover } from "./Cover";
import { text, type IconName } from "./ui";

export const candidateKey = (item: CaptureMatchCandidate) => `${item.mediaType}-${item.tmdbId}-${item.seasonNumber ?? ""}-${item.episodeNumber ?? ""}`;

/** One title to choose from. */
export function CandidateRow({ item, onPress, disabled, busy, icon = "chevron-right" }: { item: CaptureMatchCandidate; onPress: () => void; disabled?: boolean; busy?: boolean; icon?: IconName }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.row, (pressed || disabled) && { opacity: 0.6 }]}>
      <Cover url={item.posterUrl} provider="imdb" width={64} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={text.item} numberOfLines={2}>{item.title}</Text>
        <Text style={text.muted}>{[item.mediaType === "tv" ? "Series" : "Movie", item.releaseYear, item.seasonNumber !== undefined && item.episodeNumber !== undefined && `S${item.seasonNumber} E${item.episodeNumber}`].filter(Boolean).join(" · ")}</Text>
      </View>
      {busy ? <ActivityIndicator color={color.primary} /> : <Feather name={icon} size={20} color={color.muted} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.md, padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline, alignItems: "center" },
});
