import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { PICK_TIMES, pickGenres, pickTitles, recentSkips, type Pick } from "@watchmarks/shared/picks";
import { Cover } from "../components/Cover";
import { useLibrary } from "../components/LibraryProvider";
import { Button, Card, Chip, IconButton, Message, text } from "../components/ui";
import { coverUrl, shortTitle } from "../lib/cover";
import { errorText } from "../lib/functions";
import { TYPE_LABELS } from "../lib/labels";
import { updateStatus } from "../lib/library";
import { color, space } from "../lib/theme";
import { useStored } from "../lib/useStored";

const AT_ONCE = 3;

export default function TonightScreen() {
  const router = useRouter();
  const { items } = useLibrary();
  const [minutes, setMinutes] = useState<number | undefined>();
  const [wanted, setWanted] = useState<string | undefined>();
  const [skips, setSkips] = useStored<Record<string, number>>("pick-skips", {}, recentSkips);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const bookmarks = useMemo(() => (items ?? []).map((item) => item.bookmark), [items]);
  const genres = useMemo(() => pickGenres(bookmarks).slice(0, 12), [bookmarks]);
  const genre = wanted && genres.includes(wanted) ? wanted : undefined;
  const picks = useMemo(() => pickTitles(bookmarks, { minutes, genre }, new Date(), new Set(Object.keys(skips))), [bookmarks, minutes, genre, skips]);
  if (!items) return <Message busy title="Loading" />;

  const pages = Math.max(1, Math.ceil(picks.length / AT_ONCE));
  const shown = picks.slice((page % pages) * AT_ONCE, (page % pages) * AT_ONCE + AT_ONCE);
  const mark = (pick: Pick, status: "watching" | "done") => {
    const item = items.find((entry) => entry.bookmark.id === pick.bookmark.id);
    setError(null);
    if (item) updateStatus(item, status).catch((cause) => setError(errorText(cause, "That change could not be saved.")));
  };
  const swapped = Object.keys(skips).length > 0;
  const narrowed = Boolean(minutes || genre);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Choices title="How much time do you have?" options={PICK_TIMES.map((item) => ({ value: item.minutes, label: item.label }))} value={minutes} any="Any length" onPick={(value) => { setMinutes(value); setPage(0); }} />
      {genres.length > 1 && <Choices title="What are you in the mood for?" options={genres.map((value) => ({ value, label: value }))} value={genre} any="Anything" onPick={(value) => { setWanted(value); setPage(0); }} />}
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      {shown.map((pick) => <PickCard key={pick.bookmark.id} pick={pick} onOpen={() => router.push(`/bookmark/${pick.bookmark.id}`)} onStart={() => { mark(pick, "watching"); router.push(`/bookmark/${pick.bookmark.id}`); }} onWatched={() => mark(pick, "done")} onSwap={() => setSkips({ ...skips, [pick.bookmark.id]: Date.now() })} />)}
      {shown.length === 0 && (narrowed
        ? <Message icon="search" title="Nothing you saved fits this" detail="Try more time or another genre." action={{ label: "Show everything", onPress: () => { setMinutes(undefined); setWanted(undefined); } }} />
        : swapped ? <Message icon="shuffle" title="You swapped everything away" detail="Swapped titles come back after a week." action={{ label: "Bring them back", onPress: () => setSkips({}) }} />
        : <Message icon="film" title="Nothing to pick from yet" detail="Save a movie or series first. Items that still need a title are not picked." action={{ label: "Add something", onPress: () => router.push("/add") }} />)}
      {pages > 1 && <Button icon="refresh-cw" label="Show others" onPress={() => setPage(page + 1)} />}
      {shown.length > 0 && swapped && <Button kind="quiet" label="Bring swapped titles back" onPress={() => setSkips({})} />}
    </ScrollView>
  );
}

function PickCard({ pick: { bookmark, reason }, onOpen, onStart, onWatched, onSwap }: { pick: Pick; onOpen: () => void; onStart: () => void; onWatched: () => void; onSwap: () => void }) {
  const wide = coverUrl(bookmark.backdrop_url);
  const title = shortTitle(bookmark.title);
  return (
    <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${reason}`} onPress={onOpen} style={({ pressed }) => pressed && { opacity: 0.7 }}>
        {wide && <Image source={{ uri: wide }} style={styles.wide} accessibilityIgnoresInvertColors />}
        <View style={styles.row}>
          {!wide && <Cover url={bookmark.poster_url} provider={bookmark.provider} width={84} />}
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[text.muted, { color: color.gold }]}>{reason}</Text>
            <Text style={text.heading} numberOfLines={2}>{title}</Text>
            <Text style={text.muted}>{[TYPE_LABELS[bookmark.type], bookmark.release_year, bookmark.runtime_minutes ? `${bookmark.runtime_minutes} min` : "length unknown"].filter(Boolean).join(" · ")}</Text>
          </View>
        </View>
      </Pressable>
      <View style={styles.actions}>
        <Button style={{ flex: 1 }} kind="primary" icon="play" label="Start" onPress={onStart} />
        <IconButton icon="check" label={`I already watched ${title}`} onPress={onWatched} />
        <IconButton icon="shuffle" label={`Not ${title}, show another`} onPress={onSwap} />
      </View>
    </Card>
  );
}

function Choices<T extends string | number>({ title, options, value, onPick, any }: { title: string; options: Array<{ value: T; label: string }>; value: T | undefined; onPick: (value: T | undefined) => void; any: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={text.item}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.lg }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}>
        <Chip label={any} selected={value === undefined} onPress={() => onPick(undefined)} />
        {options.map((option) => <Chip key={option.value} label={option.label} selected={value === option.value} onPress={() => onPick(option.value)} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: space.lg, gap: space.xl, paddingBottom: 48 },
  wide: { width: "100%", height: 170 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg, paddingBottom: space.md },
  actions: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
