import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { color, font } from "../lib/theme";
import { useReminders } from "./ReminderProvider";
import { IconButton } from "./ui";

/** Top right on every main screen. The number is how many reminders went off. */
export function Bell() {
  const router = useRouter();
  const { count } = useReminders();
  return (
    <View>
      <IconButton icon="bell" label={count ? `Notifications, ${count} new` : "Notifications"} onPress={() => router.push("/notifications")} style={styles.button} />
      {count > 0 && <View pointerEvents="none" style={styles.badge}><Text style={styles.count}>{count > 9 ? "9+" : count}</Text></View>}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { borderRadius: 24 },
  badge: { position: "absolute", top: -2, right: -2, minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: color.primary },
  count: { color: "#fff", fontSize: 11, fontFamily: font.bold },
});
