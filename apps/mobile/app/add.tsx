import { useRef, useState } from "react";
import { Keyboard, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useLocalSearchParams, useRouter } from "expo-router";
import { extractSharedUrl, titlePage, typedLink, type CaptureMatchCandidate } from "@watchmarks/shared/capture";
import { CandidateRow, candidateKey } from "../components/CandidateRow";
import { useCaptures } from "../components/CaptureProvider";
import { ProviderBadge } from "../components/Cover";
import { useLibrary } from "../components/LibraryProvider";
import { useReminders } from "../components/ReminderProvider";
import { ReminderPicker } from "../components/ReminderPicker";
import { SearchStatus, type SearchOutcome } from "../components/SearchStatus";
import { Button, Card, Chip, Field, Section, text } from "../components/ui";
import { errorText, searchTitles } from "../lib/functions";
import { savedWhenOnline, useOnline } from "../lib/online";
import { color, space } from "../lib/theme";

export default function AddScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ collection?: string }>();
  const { collections } = useLibrary();
  const { save } = useCaptures();
  const online = useOnline();
  const { setWhenSaved } = useReminders();
  const [remindAt, setRemindAt] = useState<Date | null>(null);
  const [input, setInput] = useState("");
  const [collection, setCollection] = useState(params.collection === "none" ? undefined : params.collection);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<CaptureMatchCandidate[] | null>(null);
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const [picked, setPicked] = useState<CaptureMatchCandidate | null>(null);
  // Goes up when the words change, so that a slow answer about the old ones is not shown.
  const turn = useRef(0);
  const link = typedLink(input);
  // A whole caption is the words of a post and is read like a link. Without a connection there is nothing to search in.
  const isTitle = Boolean(input.trim()) && !link && input.trim().length <= 80 && !input.includes("\n");
  const mustPick = isTitle && online && !picked;

  const change = (value: string) => {
    turn.current += 1;
    setInput(value); setError(null); setSearching(false); setFound(null); setOutcome(null); setPicked(null);
  };
  const store = async (send: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const requestId = await send();
      if (remindAt) await setWhenSaved(requestId, remindAt);
      // Always the whole library, where the new item appears, and not the collection or tab Add was opened from.
      router.dismissTo({ pathname: "/", params: { collection: undefined } });
    } catch (cause) { setError(errorText(cause)); setBusy(false); }
  };
  const search = async () => {
    const mine = ++turn.current;
    Keyboard.dismiss();
    setSearching(true); setFound(null); setOutcome(null); setError(null);
    try {
      const titles = await searchTitles(input);
      if (mine !== turn.current) return;
      setFound(titles);
      if (!titles.length) setOutcome({ tone: "nothing", title: "No title found", detail: "Check the spelling, or add a year such as Dune (2021)." });
    } catch (cause) {
      if (mine === turn.current) setOutcome({ tone: "failed", title: "The search didn't work", detail: errorText(cause) });
    } finally {
      if (mine === turn.current) setSearching(false);
    }
  };
  const submit = () => {
    if (!input.trim() || searching) return;
    if (mustPick) return void search();
    void store(() => picked ? save(titlePage(picked), collection, { label: picked.title }) : save(link && !extractSharedUrl(null, input) ? link : input, collection));
  };
  const choosing = mustPick && Boolean(found?.length);

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={{ gap: space.md }}>
        <Field icon={isTitle ? "search" : "link"} label="Paste a link or type a title" value={input} onChangeText={change} autoFocus autoCapitalize="none" returnKeyType={mustPick ? "search" : "done"} onSubmitEditing={submit} />
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
        {mustPick && <Button kind="primary" icon="search" label={searching ? "Searching" : "Search"} busy={searching} onPress={submit} />}
        {mustPick && !found && !outcome && !searching && <Text style={text.muted}>You pick the right title before it's saved.</Text>}
        <SearchStatus searching={false} outcome={mustPick ? outcome : null} />
        {choosing && <Text accessibilityRole="header" style={text.heading}>{found!.length === 1 ? "Is this the one? Tap it" : "Tap the right one"}</Text>}
        {choosing && found!.map((item) => <CandidateRow key={candidateKey(item)} item={item} onPress={() => setPicked(item)} />)}
        {mustPick && (found || outcome) && <Button kind="quiet" label={`${found?.length ? "None of these, save" : "Save"} "${input.trim()}" as I typed it`} busy={busy} onPress={() => void store(() => save(input, collection, { asTyped: true }))} />}
        {picked && (
          <>
            <CandidateRow item={picked} icon="check" disabled={false} onPress={() => setPicked(null)} />
            <Button kind="quiet" label="Pick another title" onPress={() => setPicked(null)} />
          </>
        )}
      </View>
      {!choosing && <>
      <Section title="Remind me to watch it"><ReminderPicker value={remindAt} onChange={setRemindAt} /></Section>
      {collections.length > 0 && (
        <Section title="Collection">
          <View style={styles.wrap}>
            {collections.map((item) => <Chip key={item.id} label={item.name} selected={collection === item.id} onPress={() => setCollection(collection === item.id ? undefined : item.id)} />)}
          </View>
        </Section>
      )}
      {!online && (
        <Card style={styles.offline}>
          <Feather name="wifi-off" size={20} color={color.gold} />
          <View style={{ flex: 1, gap: 2 }}><Text style={text.item}>You're offline</Text><Text style={text.muted}>{savedWhenOnline()}.</Text></View>
        </Card>
      )}
      {!mustPick && <Button kind="primary" icon="bookmark" label="Save" busy={busy} disabled={!input.trim()} onPress={submit} />}
      </>}
      <Card>
        <Text style={text.item}>Save without opening Watchmarks</Text>
        <Text style={text.muted}>In any of these apps, tap Share and choose Watchmarks.</Text>
        <View style={styles.wrap}>{(["instagram", "tiktok", "youtube", "facebook", "reddit", "x"] as const).map((provider) => <ProviderBadge key={provider} provider={provider} size={38} />)}</View>
        <Text style={text.muted}>TikTok links don't say which movie they show. Save the link, then tap Find title and add a screenshot, or share the screenshot itself to Watchmarks.</Text>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl },
  offline: { flexDirection: "row", alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
