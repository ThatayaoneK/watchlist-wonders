import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import { CAPTURE_STATUS_LABELS, CAPTURE_SURFACE_LABELS, type CaptureRecord } from "@watchmarks/shared/capture";
import { detectSourcePlatform } from "@watchmarks/shared/urls";
import { Bell } from "../../components/Bell";
import { useCaptures } from "../../components/CaptureProvider";
import { Cover } from "../../components/Cover";
import { useDock } from "../../components/Dock";
import { useLibrary } from "../../components/LibraryProvider";
import { Waiting } from "../../components/Waiting";
import { Button, Glow, Message, ScreenHeader, text, type IconName } from "../../components/ui";
import { shortTitle } from "../../lib/cover";
import { watchCaptures } from "../../lib/library";
import { color, space } from "../../lib/theme";

const LOOK: Record<CaptureRecord["status"], { icon: IconName; style: keyof typeof text }> = {
  processing: { icon: "loader", style: "muted" }, saved: { icon: "check-circle", style: "success" }, duplicate: { icon: "copy", style: "muted" },
  needs_review: { icon: "list", style: "warning" },
  needs_selection: { icon: "help-circle", style: "warning" }, unresolved: { icon: "link", style: "warning" }, failed: { icon: "alert-circle", style: "error" },
};
const TINT: Partial<Record<keyof typeof text, string>> = { success: color.success, warning: color.warning, error: color.danger, muted: color.muted };

function dayLabel(date: Date | null): string {
  if (!date) return "Just now";
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (date >= start) return "Today";
  start.setDate(start.getDate() - 1);
  return date >= start ? "Yesterday" : date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

export default function CapturesScreen() {
  const dock = useDock();
  const router = useRouter();
  const { resend } = useCaptures();
  const { items } = useLibrary();
  const [records, setRecords] = useState<CaptureRecord[] | null>(null);
  const [live, setLive] = useState(true);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  useEffect(() => { setFailed(false); return watchCaptures((next, fromServer) => { setRecords(next); setLive(fromServer); }, () => setFailed(true)); }, [run]);

  const row = ({ item, index }: { item: CaptureRecord; index: number }) => {
    const bookmark = items?.find((entry) => entry.bookmark.id === item.bookmarkId)?.bookmark;
    const day = dayLabel(item.createdAt);
    const look = LOOK[item.status];
    const target = item.status === "needs_review" && item.postId ? `/post/${item.postId}` as const : item.bookmarkId ? `/bookmark/${item.bookmarkId}` as const : null;
    return (
      <View style={{ gap: space.md }}>
        {(index === 0 || dayLabel(records![index - 1].createdAt) !== day) && <Text accessibilityRole="header" style={[text.heading, index > 0 && { marginTop: space.md }]}>{day}</Text>}
        <View style={styles.card}>
          <Pressable accessibilityRole={target ? "button" : undefined} disabled={!target} onPress={() => { if (target) router.push(target); }} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
            <Cover url={bookmark?.poster_url} provider={bookmark?.provider ?? detectSourcePlatform(item.url ?? "")} width={52} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={text.item} numberOfLines={2}>{shortTitle(item.title ?? item.url ?? "Saved item")}</Text>
              <Text style={text.muted} numberOfLines={1}>{[CAPTURE_SURFACE_LABELS[item.surface], item.createdAt?.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")}</Text>
              <View style={styles.status}><Feather name={look.icon} size={14} color={TINT[look.style]} /><Text style={text[look.style]}>{CAPTURE_STATUS_LABELS[item.status]}</Text></View>
            </View>
            {target && <Feather name="chevron-right" size={20} color={color.muted} />}
          </Pressable>
          {item.status === "failed" && item.request && <Button icon="refresh-cw" label="Try again" onPress={() => void resend(item.request!)} />}
        </View>
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <Glow />
      <ScreenHeader title="Save history" detail="Everything you shared or added, and what happened to it."><Bell /></ScreenHeader>
      {failed ? <Message icon="wifi-off" title="Couldn't load your save history" action={{ label: "Try again", onPress: () => setRun(run + 1) }} />
        : !records ? <Message busy title="Loading" />
        : <FlatList data={records} keyExtractor={(item) => item.id} contentContainerStyle={[styles.content, { paddingBottom: dock + space.md }]} renderItem={row} ListHeaderComponent={<Waiting />} ListEmptyComponent={!live ? <Message icon="wifi-off" title="Your save history needs a connection" detail="It will show here when you're online." /> : <Message icon="clock" title="Nothing saved yet" detail="Everything you share to Watchmarks is listed here." />} />}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.md, flexGrow: 1 },
  card: { gap: space.md, padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
});
