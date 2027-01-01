import { StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { color, space } from "../lib/theme";
import { notSavedYet, savedWhenOnline, useOnline } from "../lib/online";
import { useCaptures } from "./CaptureProvider";
import { Button, Card, IconButton, text } from "./ui";

const SHOWN = 5;

/** What is kept on this phone until the server has it. Shows nothing while everything is saved or on its way. */
export function Waiting() {
  const { waiting, retryNow, dismiss } = useCaptures();
  const online = useOnline();
  const entries = waiting.filter((entry) => entry.state === "waiting" && (!online || entry.attempts > 0));
  if (!entries.length) return null;
  return (
    <Card>
      <View style={styles.row}>
        <Feather name={online ? "clock" : "wifi-off"} size={20} color={color.gold} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={text.item}>{online ? notSavedYet(entries.length) : savedWhenOnline(entries.length)}</Text>
          <Text style={text.muted}>{online ? entries[0].message : "Kept on this phone until then. Just open Watchmarks when you have a connection."}</Text>
        </View>
      </View>
      {entries.slice(0, SHOWN).map((entry) => (
        <View key={entry.id} style={styles.entry}>
          <Text style={[text.body, { flex: 1 }]} numberOfLines={1}>{entry.label}</Text>
          <IconButton icon="x" label={`Don't save ${entry.label}`} tint={color.muted} style={styles.remove} onPress={() => dismiss(entry.id)} />
        </View>
      ))}
      {entries.length > SHOWN && <Text style={text.muted}>And {entries.length - SHOWN} more</Text>}
      {online && <Button icon="refresh-cw" label="Try now" onPress={retryNow} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  entry: { flexDirection: "row", alignItems: "center", gap: space.sm, borderTopWidth: 1, borderTopColor: color.hairline, paddingTop: space.sm },
  remove: { backgroundColor: "transparent" },
});
