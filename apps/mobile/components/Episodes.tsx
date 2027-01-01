import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Bookmark } from "@watchmarks/shared/database";
import { episodeName, episodesUpTo, episodesWatched, episodeTotal, episodeUpdate, nthEpisode } from "@watchmarks/shared/episodes";
import type { TitleDetailsResponse, TitleRef } from "@watchmarks/shared/watch";
import { getTitleDetails } from "../lib/functions";
import { color, font, space } from "../lib/theme";
import { keyOf, useFact } from "./TitleFacts";
import { Button, Chip, Section, text } from "./ui";

/** Where someone is in a series. It stays away while the seasons are not known. */
export function Episodes({ bookmark, title, onChange }: { bookmark: Bookmark; title: TitleRef; onChange: (update: Partial<Bookmark>) => void }) {
  const { data } = useFact<TitleDetailsResponse>(keyOf(title), () => getTitleDetails(title));
  const [chosen, setChosen] = useState<number | null>(null);
  const series = data?.series;
  if (!series) return null;
  const total = episodeTotal(series);
  const watched = episodesWatched(bookmark, total);
  const last = nthEpisode(series, watched);
  const next = nthEpisode(series, watched + 1);
  const number = chosen ?? (next ?? last)!.season;
  const season = series.seasons.find((item) => item.number === number) ?? series.seasons[0];
  const before = episodesUpTo(series, { season: season.number, episode: 0 });
  const mark = (count: number) => { setChosen(null); onChange(episodeUpdate(bookmark, series, count)); };
  return (
    <Section title="Episodes">
      <View style={{ gap: 6 }}>
        <Text accessibilityLiveRegion="polite" style={text.body}>{last ? next ? `You stopped at ${episodeName(last)}` : series.ended ? "You watched all of it" : "You are up to date" : "Not started"}</Text>
        <View style={styles.track}><View style={[styles.done, { width: `${Math.round((watched / total) * 100)}%` }]} /></View>
        <Text style={text.muted}>{watched} of {total} episodes</Text>
      </View>
      {next && <Button kind="primary" icon="check" label={`I watched ${episodeName(next)}`} onPress={() => mark(watched + 1)} />}
      {series.seasons.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
          {series.seasons.map((item) => <Chip key={item.number} label={`Season ${item.number}`} selected={item.number === season.number} onPress={() => setChosen(item.number)} />)}
        </ScrollView>
      )}
      <View style={styles.grid}>
        {Array.from({ length: season.episodes }, (_, index) => {
          const nth = before + index + 1;
          const seen = nth <= watched;
          // Tapping the last watched one takes it off again.
          return (
            <Pressable key={index} accessibilityRole="checkbox" accessibilityState={{ checked: seen }} accessibilityLabel={`Season ${season.number}, episode ${index + 1}`} onPress={() => { mark(nth === watched ? nth - 1 : nth); setChosen(season.number); }} style={({ pressed }) => [styles.episode, seen && styles.seen, pressed && { opacity: 0.6 }]}>
              <Text style={[styles.number, seen && { color: "#fff" }]}>{index + 1}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={text.muted}>Tap the last episode you watched. The ones before it count too.</Text>
    </Section>
  );
}

const styles = StyleSheet.create({
  track: { height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: color.raised },
  done: { height: 6, borderRadius: 3, backgroundColor: color.primary },
  bleed: { marginHorizontal: -space.lg },
  rail: { gap: space.sm, paddingHorizontal: space.lg },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  episode: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
  seen: { backgroundColor: color.primary },
  number: { color: color.muted, fontSize: 14, fontFamily: font.bold },
});
