import { useEffect, useState } from "react";
import { FlatList, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import FontAwesome from "@expo/vector-icons/FontAwesome";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bookmark } from "@watchmarks/shared/database";
import {
  COUNTRIES, countryName, guessCountry, titleRef, watchOptions, webSearchUrl, type SimilarTitle, type TitleDetailsResponse, type TitleRef, type WatchProvidersResponse,
} from "@watchmarks/shared/watch";
import { errorText, getSimilarTitles, getTitleDetails, getTrailer, getWatchProviders } from "../lib/functions";
import { color, font, space } from "../lib/theme";
import { useStored } from "../lib/useStored";
import { useCaptures } from "./CaptureProvider";
import { Cover } from "./Cover";
import { useLibrary } from "./LibraryProvider";
import { Button, Card, IconButton, Section, text } from "./ui";

type Loaded<T> = { data?: T; failed?: boolean };
/** Loads one thing about a title, and never shows what belongs to an earlier one. */
export function useFact<T>(key: string, load: () => Promise<T>): Loaded<T> & { retry: () => void } {
  const [state, setState] = useState<Loaded<T> & { key: string }>({ key });
  const [run, setRun] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ key });
    load().then((data) => { if (active) setState({ key, data }); }, () => { if (active) setState({ key, failed: true }); });
    return () => { active = false; };
    // The key says what is loaded.
  }, [key, run]);
  return { ...(state.key === key ? { data: state.data, failed: state.failed } : {}), retry: () => setRun(run + 1) };
}
export const keyOf = (title: TitleRef) => `${title.mediaType}:${title.tmdbId}`;

/** Opens the trailer on YouTube. It stays away when there is none. */
export function TrailerButton({ title }: { title: TitleRef }) {
  const [error, setError] = useState<string | null>(null);
  const { data: url } = useFact<string | null>(keyOf(title), () => getTrailer(title));
  if (!url) return null;
  return (
    <>
      <Button icon="play-circle" label="Watch the trailer" onPress={() => { setError(null); Linking.openURL(url).catch((cause) => setError(errorText(cause, "The trailer could not be opened."))); }} />
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
    </>
  );
}

export function WhereToWatch({ bookmark, title }: { bookmark: Bookmark; title: TitleRef }) {
  const [country, setCountry] = useStored("watch-country", guessCountry(), (stored) => (COUNTRIES.some((item) => item.code === stored) ? stored as string : guessCountry()));
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data, failed, retry } = useFact<WatchProvidersResponse>(`${keyOf(title)}:${country}`, () => getWatchProviders(title, country));
  const watch = data && watchOptions(data, bookmark.title, country);
  const open = (url: string) => { setError(null); Linking.openURL(url).catch((cause) => setError(errorText(cause, "That could not be opened."))); };
  return (
    <Section title="Where to watch">
      <Pressable accessibilityRole="button" accessibilityLabel={`Country, ${countryName(country)}`} accessibilityHint="Opens the list of countries" onPress={() => setChoosing(true)} style={({ pressed }) => [styles.country, pressed && styles.dim]}>
        <Feather name="map-pin" size={15} color={color.muted} /><Text style={text.body}>{countryName(country)}</Text><Feather name="chevron-down" size={16} color={color.muted} />
      </Pressable>
      {failed ? <View style={styles.line}><Text style={[text.muted, { flex: 1 }]}>Couldn't load the services.</Text><Button kind="quiet" label="Try again" onPress={retry} /></View>
        : !watch ? <Text accessibilityLiveRegion="polite" style={text.muted}>Looking for it…</Text>
        : !watch.options.length ? <Text style={text.muted}>No service is listed for this title yet.</Text>
        : (
          <>
            {!watch.isOwnCountry && <Text style={text.warning}>Nothing is listed for {countryName(country)}. These are for {countryName(watch.country)}.</Text>}
            <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
              {watch.options.map((option, index) => (
                <Pressable key={option.id} accessibilityRole="link" accessibilityLabel={`${option.name}, ${option.note}`} onPress={() => open(option.url)} style={({ pressed }) => [styles.service, index > 0 && styles.divided, pressed && styles.dim]}>
                  {option.logoUrl ? <Image source={{ uri: option.logoUrl }} style={styles.logo} accessibilityIgnoresInvertColors /> : <View style={styles.logo} />}
                  <Text style={[text.item, { flex: 1 }]} numberOfLines={1}>{option.name}</Text>
                  <Text style={text.muted}>{option.note}</Text>
                  <Feather name="external-link" size={16} color={color.muted} />
                </Pressable>
              ))}
            </Card>
            <Text style={[text.muted, { fontSize: 12 }]}>Services from JustWatch.</Text>
          </>
        )}
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      {(failed || (watch && (!watch.options.length || !watch.isOwnCountry))) && <Button icon="search" label="Search the web" onPress={() => open(webSearchUrl(bookmark.title))} />}
      {choosing && <CountryList chosen={country} onClose={() => setChoosing(false)} onChoose={(code) => { setCountry(code); setChoosing(false); }} />}
    </Section>
  );
}

function CountryList({ chosen, onChoose, onClose }: { chosen: string; onChoose: (code: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.sheet, { paddingTop: insets.top + space.md }]}>
        <View style={[styles.line, { paddingHorizontal: space.lg }]}><Text accessibilityRole="header" style={[text.title, { flex: 1 }]}>Your country</Text><IconButton icon="x" label="Close" onPress={onClose} /></View>
        <FlatList data={COUNTRIES} keyExtractor={(item) => item.code} contentContainerStyle={{ paddingBottom: insets.bottom + space.lg }} initialNumToRender={60} renderItem={({ item }) => (
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: item.code === chosen }} onPress={() => onChoose(item.code)} style={({ pressed }) => [styles.option, pressed && styles.dim]}>
            <Text style={[text.body, { flex: 1, fontSize: 16 }]}>{item.name}</Text>{item.code === chosen && <Feather name="check" size={18} color={color.gold} />}
          </Pressable>
        )} />
      </View>
    </Modal>
  );
}

/** Cast and similar titles. Neither is needed, so they stay away when they can't be loaded. */
export function CastAndSimilar({ title }: { title: TitleRef }) {
  const { items } = useLibrary();
  const { save, recent, waiting } = useCaptures();
  const [added, setAdded] = useState<Record<number, string>>({});
  const { data: details } = useFact<TitleDetailsResponse>(keyOf(title), () => getTitleDetails(title));
  const { data: similar } = useFact<SimilarTitle[]>(keyOf(title), () => getSimilarTitles(title));
  const mine = new Set((items ?? []).flatMap(({ bookmark }) => { const ref = titleRef(bookmark); return ref && bookmark.type !== "episode" ? [keyOf(ref)] : []; }));
  const add = async (item: SimilarTitle) => {
    const id = await save(`https://www.themoviedb.org/${item.media_type}/${item.id}`);
    setAdded((old) => ({ ...old, [item.id]: id }));
  };
  const state = (item: SimilarTitle): "none" | "saving" | "saved" => {
    if (mine.has(keyOf({ tmdbId: item.id, mediaType: item.media_type }))) return "saved";
    const id = added[item.id];
    if (!id) return "none";
    const result = recent.find((entry) => entry.id === id)?.status;
    return result === "failed" ? "none" : result && result !== "processing" ? "saved" : result || waiting.some((entry) => entry.id === id) ? "saving" : "none";
  };
  return (
    <>
      {details && details.cast.length > 0 && (
        <Section title="Cast">
          {details.director && <Text style={text.muted}>Directed by {details.director}</Text>}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
            {details.cast.map((person) => (
              <View key={`${person.name}-${person.character}`} accessible style={{ width: 88, gap: 2 }}>
                <View style={styles.face}>{person.profileUrl ? <Image source={{ uri: person.profileUrl }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors /> : <Feather name="user" size={28} color={color.muted} />}</View>
                <Text style={styles.name} numberOfLines={2}>{person.name}</Text>
                <Text style={styles.small} numberOfLines={1}>{person.character}</Text>
              </View>
            ))}
          </ScrollView>
        </Section>
      )}
      {similar && similar.length > 0 && (
        <Section title="Similar titles">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
            {similar.map((item) => {
              const now = state(item);
              return (
                <View key={item.id} style={{ width: 112, gap: 2 }}>
                  <Cover url={item.posterUrl} provider="generic" width={112} style={{ marginBottom: 4 }}>
                    <Pressable accessibilityRole="button" accessibilityLabel={now === "none" ? `Save ${item.title}` : `${item.title} is ${now === "saved" ? "in your library" : "being saved"}`} disabled={now !== "none"} hitSlop={6} onPress={() => void add(item)} style={({ pressed }) => [styles.add, now === "saved" && { backgroundColor: color.success }, pressed && styles.dim]}>
                      <Feather name={now === "none" ? "plus" : now === "saved" ? "check" : "clock"} size={20} color={now === "saved" ? "#000" : "#fff"} />
                    </Pressable>
                  </Cover>
                  <Text style={styles.name} numberOfLines={2}>{item.title}</Text>
                  <Text style={styles.small}>{item.release_year ?? ""}</Text>
                </View>
              );
            })}
          </ScrollView>
        </Section>
      )}
    </>
  );
}

export function Stars({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  return (
    <View style={{ flexDirection: "row", marginLeft: -10 }}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Pressable key={star} accessibilityRole="button" accessibilityLabel={`${star} ${star === 1 ? "star" : "stars"}`} accessibilityState={{ selected: value === star }} accessibilityHint={value === star ? "Takes your rating away" : undefined} onPress={() => onChange(value === star ? null : star)} style={styles.star}>
          <FontAwesome name={star <= (value ?? 0) ? "star" : "star-o"} size={28} color={star <= (value ?? 0) ? color.gold : color.muted} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { opacity: 0.6 },
  line: { flexDirection: "row", alignItems: "center", gap: space.md },
  country: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, minHeight: 44 },
  service: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 60, paddingHorizontal: space.md },
  divided: { borderTopWidth: 1, borderTopColor: color.hairline },
  logo: { width: 36, height: 36, borderRadius: 8, backgroundColor: color.raised },
  sheet: { flex: 1, backgroundColor: color.background, gap: space.md },
  option: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: space.lg },
  bleed: { marginHorizontal: -space.lg },
  rail: { gap: space.md, paddingHorizontal: space.lg },
  face: { width: 88, height: 110, borderRadius: 8, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: color.raised, marginBottom: 4 },
  name: { color: color.text, fontSize: 13, lineHeight: 17, fontFamily: font.medium },
  small: { color: color.muted, fontSize: 12, lineHeight: 16, fontFamily: font.regular },
  add: { position: "absolute", right: 6, bottom: 6, width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.75)" },
  star: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
});
