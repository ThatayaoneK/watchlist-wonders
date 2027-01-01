import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import type { Schedule } from "@watchmarks/shared/database";
import { reminderLabel, type ReminderItem } from "@watchmarks/shared/reminders";
import { Cover } from "../components/Cover";
import { useReminders } from "../components/ReminderProvider";
import { Button, Card, Message, Section, text } from "../components/ui";
import { shortTitle } from "../lib/cover";
import { errorText } from "../lib/functions";
import { color, space } from "../lib/theme";

export default function NotificationsScreen() {
  const router = useRouter();
  const { due, upcoming, unresolved, failed, access, remove, watched, askAccess } = useReminders();
  const [error, setError] = useState<string | null>(null);
  const change = (action: Promise<unknown>) => { setError(null); action.catch((cause) => setError(errorText(cause, "That change could not be saved."))); };
  const empty = !due.length && !upcoming.length && !unresolved;
  const row = (item: ReminderItem<Schedule>, late: boolean) => (
    <Card key={item.reminder.id}>
      <Pressable accessibilityRole="button" onPress={() => router.push(`/bookmark/${item.bookmark.id}`)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
        <Cover url={item.bookmark.poster_url} provider={item.bookmark.provider} width={52} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={text.item} numberOfLines={2}>{shortTitle(item.bookmark.title)}</Text>
          <Text style={late ? text.warning : text.muted}>{reminderLabel(item.at, new Date())}</Text>
        </View>
        <Feather name="chevron-right" size={20} color={color.muted} />
      </Pressable>
      <View style={styles.actions}>
        {late && <Button style={styles.action} icon="check" label="Watched" onPress={() => change(watched(item))} />}
        <Button style={styles.action} icon="clock" label={late ? "Later" : "Change"} onPress={() => router.push(`/remind/${item.bookmark.id}`)} />
        <Button style={styles.action} kind="quiet" label="Remove" onPress={() => change(remove(item.bookmark.id))} />
      </View>
    </Card>
  );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      {failed && <Text style={text.error}>Couldn't load your reminders. Check your connection.</Text>}
      {access !== null && access !== "on" && (
        <Card>
          <Text style={text.item}>Notifications are off</Text>
          <Text style={text.muted}>Watchmarks can't tell you when a reminder goes off until you allow them.</Text>
          <Button kind="primary" icon="bell" label={access === "ask" ? "Allow notifications" : "Open phone settings"} onPress={() => change(access === "ask" ? askAccess() : Linking.openSettings())} />
        </Card>
      )}
      {due.length > 0 && <Section title="Time to watch">{due.map((item) => row(item, true))}</Section>}
      {upcoming.length > 0 && <Section title="Coming up">{upcoming.map((item) => row(item, false))}</Section>}
      {unresolved > 0 && (
        <Section title="Needs you">
          <Pressable accessibilityRole="button" onPress={() => router.dismissTo({ pathname: "/", params: { attention: "yes" } })} style={({ pressed }) => pressed && { opacity: 0.7 }}>
            <Card style={styles.row}>
              <Feather name="help-circle" size={22} color={color.gold} />
              <View style={{ flex: 1 }}>
                <Text style={text.item}>{unresolved === 1 ? "1 item needs a title" : `${unresolved} items need a title`}</Text>
                <Text style={text.muted}>Choose the right movie or series.</Text>
              </View>
              <Feather name="chevron-right" size={20} color={color.muted} />
            </Card>
          </Pressable>
        </Section>
      )}
      {empty && !failed && <Message icon="bell" title="Nothing waiting for you" detail="Open anything you saved and choose when you want to watch it. Your reminders show up here." />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: space.lg, gap: space.xl, paddingBottom: 48 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1, paddingHorizontal: space.sm },
});
