import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CAPTURE_STATUS_LABELS } from "@watchmarks/shared/capture";
import { useCaptures, type TrackedCapture } from "./CaptureProvider";
import { useLibrary } from "./LibraryProvider";
import { useReminders } from "./ReminderProvider";
import { Button, text } from "./ui";
import { color, space } from "../lib/theme";

const QUIET_AFTER_MS = 8_000;

/** Says what happened to the latest shares, on whichever screen the person is. */
export function CaptureNotices({ floating = false }: { floating?: boolean }) {
  const { waiting, recent, retryNow, dismiss } = useCaptures();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const rejected = waiting.filter((entry) => entry.state === "rejected");
  const queued = waiting.filter((entry) => entry.state === "waiting");
  const delayed = queued.filter((entry) => entry.attempts > 0);
  if (!waiting.length && !recent.length) return null;

  return (
    <View style={floating ? styles.floating : [styles.dock, { paddingBottom: insets.bottom + space.sm }]} accessibilityLiveRegion="polite">
      {recent.slice(0, 3).map((item) => (
        <Capture key={item.id} item={item} onDismiss={() => dismiss(item.id)} onRemind={() => { dismiss(item.id); router.push(`/remind/${item.bookmarkId}`); }} onOpen={() => {
          dismiss(item.id);
          if (item.status === "failed") router.push("/captures");
          else if (item.status === "needs_selection" || item.status === "unresolved") router.push(`/capture/${item.status}?bookmarkId=${item.bookmarkId}`);
          else if (item.bookmarkId) router.push(`/bookmark/${item.bookmarkId}`);
        }} />
      ))}
      {rejected.slice(0, 2).map((entry) => (
        <View key={entry.id} style={styles.card}>
          <View style={styles.words}><Text style={text.item} numberOfLines={1}>{entry.label}</Text><Text style={text.error}>{entry.message}</Text></View>
          <Button kind="quiet" label="Dismiss" onPress={() => dismiss(entry.id)} />
        </View>
      ))}
      {queued.length > 0 && (
        <View style={styles.card}>
          {!delayed.length && <ActivityIndicator color={color.primary} />}
          <View style={styles.words}>
            <Text style={text.item}>{delayed.length ? "Not saved yet:" : "Saving"} {queued.length} {queued.length === 1 ? "item" : "items"}</Text>
            {delayed[0] && <Text style={text.muted}>{delayed[0].message} It is safe on this phone.</Text>}
          </View>
          {delayed.length > 0 && <Button kind="quiet" label="Try now" onPress={retryNow} />}
        </View>
      )}
    </View>
  );
}

function Capture({ item, onOpen, onRemind, onDismiss }: { item: TrackedCapture; onOpen: () => void; onRemind: () => void; onDismiss: () => void }) {
  const { items } = useLibrary();
  const { forBookmark } = useReminders();
  const settled = item.status === "saved" || item.status === "duplicate";
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(onDismiss, QUIET_AFTER_MS);
    return () => clearTimeout(timer);
    // The timer starts once, when the result arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  const title = items?.find((entry) => entry.bookmark.id === item.bookmarkId)?.bookmark.title ?? item.label;
  const offerReminder = item.status === "saved" && item.bookmarkId !== null && !forBookmark(item.bookmarkId);
  return (
    <View style={styles.card}>
      {item.status === "processing" && <ActivityIndicator color={color.primary} />}
      <Pressable accessibilityRole="button" disabled={item.status === "processing"} onPress={onOpen} style={styles.words}>
        <Text style={text.item} numberOfLines={1}>{title}</Text>
        <Text style={item.status === "failed" ? text.error : settled ? text.success : text.muted}>
          {item.status === "processing" ? "Looking up the title. You can leave this screen." : CAPTURE_STATUS_LABELS[item.status]}
        </Text>
      </Pressable>
      {item.status === "processing"
        ? <Button kind="quiet" label="Hide" onPress={onDismiss} />
        : offerReminder ? <Button kind="quiet" icon="bell" label="Remind me" onPress={onRemind} />
        : <Button kind="quiet" label={item.status === "needs_selection" ? "Choose" : item.status === "unresolved" ? "Find title" : item.status === "failed" ? "Details" : "Open"} onPress={onOpen} />}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { padding: space.sm, gap: space.sm, backgroundColor: color.background, borderTopWidth: 1, borderTopColor: color.hairline },
  floating: { alignSelf: "center", width: "92%", maxWidth: 460, gap: space.sm, paddingBottom: space.sm },
  card: { flexDirection: "row", alignItems: "center", gap: space.md, paddingLeft: space.md, minHeight: 60, borderRadius: 16, backgroundColor: color.raised, borderWidth: 1, borderColor: color.hairline },
  words: { flex: 1, gap: 2, paddingVertical: space.sm },
});
