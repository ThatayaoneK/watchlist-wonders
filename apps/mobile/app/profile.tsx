import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { ProfilePicture } from "../components/ProfilePicture";
import { Button, Card, text } from "../components/ui";
import { auth } from "../lib/firebase";
import { errorText } from "../lib/functions";
import { choosePicture, removePicture, usePicture } from "../lib/picture";
import { color, space } from "../lib/theme";

const METHODS: Record<string, string> = { password: "Email and password", "google.com": "Google" };

export default function ProfileScreen() {
  const picture = usePicture();
  const user = auth.currentUser;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(errorText(cause, "Your picture could not be saved. Check your connection and try again.")); } finally { setBusy(false); }
  };
  const since = user?.metadata.creationTime && new Date(user.metadata.creationTime).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  const methods = user?.providerData.map((item) => METHODS[item.providerId] ?? item.providerId).join(", ");

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.picture}>
        <ProfilePicture size={112} />
        <View style={styles.actions}>
          <Button icon="camera" label={picture ? "Change picture" : "Add a picture"} busy={busy} onPress={() => void run(choosePicture)} />
          {picture && <Button kind="quiet" label="Remove" disabled={busy} onPress={() => void run(removePicture)} />}
        </View>
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      </View>
      <Card>
        {[["Email", user?.email], ["You sign in with", methods], ["Member since", since]].map(([label, value], index) => value ? (
          <View key={label} style={[styles.fact, index > 0 && styles.line]}><Text style={text.muted}>{label}</Text><Text style={text.body}>{value}</Text></View>
        ) : null)}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl },
  picture: { alignItems: "center", gap: space.lg },
  actions: { flexDirection: "row", gap: space.sm },
  fact: { gap: 2 },
  line: { borderTopWidth: 1, borderTopColor: color.hairline, paddingTop: space.md },
});
