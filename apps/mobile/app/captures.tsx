import { useEffect, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { CAPTURE_STATUS_LABELS, CAPTURE_SURFACE_LABELS, type CaptureRecord } from "@watchmarks/shared/capture";
import { useCaptures } from "../components/CaptureProvider";
import { Button, Message, text } from "../components/ui";
import { watchCaptures } from "../lib/library";
import { color, radius, space } from "../lib/theme";

export default function CapturesScreen() {
  const router = useRouter();
  const { resend } = useCaptures();
  const [records, setRecords] = useState<CaptureRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => { setFailed(false); return watchCaptures(setRecords, () => setFailed(true)); }, [run]);

  if (failed) return <Message title="Couldn't load your save history" action={{ label: "Try again", onPress: () => setRun(run + 1) }} />;
  if (!records) return <Message busy title="Loading" />;
  return (
    <FlatList
      data={records}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.content}
      ListEmptyComponent={<Message title="Nothing saved yet" detail="Everything you share to Watchmarks is listed here." />}
      renderItem={({ item }) => (
        <View style={styles.card}>
          <Text style={text.item} numberOfLines={2}>{item.title ?? item.url ?? "Saved item"}</Text>
          <Text style={text.muted}>{[CAPTURE_SURFACE_LABELS[item.surface], item.createdAt?.toLocaleString()].filter(Boolean).join(" · ")}</Text>
          <Text style={item.status === "failed" ? text.error : item.status === "needs_selection" || item.status === "unresolved" ? text.warning : text.body}>{CAPTURE_STATUS_LABELS[item.status]}</Text>
          {item.status === "failed" && item.request
            ? <Button label="Try again" onPress={() => void resend(item.request!)} />
            : item.bookmarkId && <Button kind="quiet" label="Open" onPress={() => router.push(`/bookmark/${item.bookmarkId}`)} />}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.md, flexGrow: 1 },
  card: { gap: space.xs, padding: space.md, borderRadius: radius, backgroundColor: color.card },
});
