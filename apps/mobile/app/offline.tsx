import { useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useLibrary } from "../components/LibraryProvider";
import { Waiting } from "../components/Waiting";
import { Card, text } from "../components/ui";
import { color, space } from "../lib/theme";

export default function OfflineScreen() {
  const { items, hidden, kept, setKept } = useLibrary();
  const [error, setError] = useState(false);
  const count = (items?.length ?? 0) + hidden.length;
  const change = (next: boolean) => { setError(false); setKept(next).catch(() => setError(true)); };
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Card>
        <View style={styles.row}>
          <Text style={[text.item, { flex: 1 }]}>Keep my bookmarks on this phone</Text>
          <Switch accessibilityLabel="Keep my bookmarks on this phone" disabled={kept === null} value={kept !== false} onValueChange={change} trackColor={{ true: color.primary, false: color.raised }} thumbColor={color.text} />
        </View>
        <Text style={text.muted}>{kept === false
          ? "Off. Your library only opens with a connection."
          : `On. You can open your library and change it without a connection.${items ? ` ${count === 1 ? "1 bookmark is" : `${count} bookmarks are`} on this phone.` : ""}`}</Text>
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>That could not be changed. Please try again.</Text>}
      </Card>
      <Card>
        <Text style={text.item}>Saving without a connection</Text>
        <Text style={text.muted}>This always works. What you save or share waits on this phone and is saved when you're online, even if Watchmarks is closed. Android chooses the moment, which can take 15 minutes or longer. Opening Watchmarks saves it at once.</Text>
      </Card>
      <Waiting />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
});
