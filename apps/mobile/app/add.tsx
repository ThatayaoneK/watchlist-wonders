import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCaptures } from "../components/CaptureProvider";
import { ProviderBadge } from "../components/Cover";
import { useLibrary } from "../components/LibraryProvider";
import { useReminders } from "../components/ReminderProvider";
import { ReminderPicker } from "../components/ReminderPicker";
import { Button, Card, Chip, Field, Section, text } from "../components/ui";
import { errorText } from "../lib/functions";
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

  const add = async () => {
    if (!input.trim() || busy) return;
    setBusy(true);
    try {
      const requestId = await save(input, collection);
      if (remindAt) await setWhenSaved(requestId, remindAt);
      // Always the whole library, where the new item appears, and not the collection or tab Add was opened from.
      router.dismissTo({ pathname: "/", params: { collection: undefined } });
    } catch (cause) { setError(errorText(cause)); setBusy(false); }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={{ gap: space.sm }}>
        <Field icon="link" label="Paste a link or type a title" value={input} onChangeText={(value) => { setInput(value); setError(null); }} autoFocus autoCapitalize="none" returnKeyType="done" onSubmitEditing={() => void add()} />
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      </View>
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
      <Button kind="primary" icon="bookmark" label="Save" busy={busy} disabled={!input.trim()} onPress={() => void add()} />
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
