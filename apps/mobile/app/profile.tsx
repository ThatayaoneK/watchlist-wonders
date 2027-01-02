import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ProfilePicture } from "../components/ProfilePicture";
import { Button, Card, Field, text } from "../components/ui";
import { auth } from "../lib/firebase";
import { errorText } from "../lib/functions";
import { NAME_LENGTH, saveName, useName } from "../lib/name";
import { choosePicture, removePicture, usePicture } from "../lib/picture";
import { color, space } from "../lib/theme";

const METHODS: Record<string, string> = { password: "Email and password", "google.com": "Google" };

export default function ProfileScreen() {
  const picture = usePicture();
  const router = useRouter();
  const user = auth.currentUser;
  const saved = useName();
  // Null until the person types, so that a name that arrives late still shows.
  const [typed, setTyped] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [named, setNamed] = useState<{ ok: boolean; message: string } | null>(null);
  const name = typed ?? saved ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(errorText(cause, "Your picture could not be saved. Check your connection and try again.")); } finally { setBusy(false); }
  };
  const keepName = async () => {
    if (naming || typed === null) return;
    setNaming(true); setNamed(null);
    try { await saveName(typed); setTyped(null); setNamed({ ok: true, message: "Your name is saved." }); } catch (cause) {
      setNamed({ ok: false, message: errorText(cause, "Your name could not be saved. Check your connection and try again.") });
    } finally { setNaming(false); }
  };
  const since = user?.metadata.creationTime && new Date(user.metadata.creationTime).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  const methods = user?.providerData.map((item) => METHODS[item.providerId] ?? item.providerId).join(", ");

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.picture}>
        <ProfilePicture size={112} />
        <View style={styles.actions}>
          <Button icon="camera" label={picture ? "Change picture" : "Add a picture"} busy={busy} onPress={() => void run(choosePicture)} />
          {picture && <Button kind="quiet" label="Remove" disabled={busy} onPress={() => void run(removePicture)} />}
        </View>
        {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      </View>
      <Card>
        <Text style={text.item}>Your name</Text>
        <Field icon="user" label="Your name" value={name} onChangeText={(value) => { setTyped(value); setNamed(null); }} maxLength={NAME_LENGTH} autoComplete="name" autoCapitalize="words" returnKeyType="done" onSubmitEditing={() => void keepName()} />
        <Text style={text.muted}>Shown here, on the website, and to people you share with.</Text>
        {named && <Text accessibilityLiveRegion="polite" style={named.ok ? text.success : text.error}>{named.message}</Text>}
        {typed !== null && typed.trim() !== (saved ?? "") && <Button kind="primary" label="Save name" busy={naming} onPress={() => void keepName()} />}
      </Card>
      <Card>
        {[["Email", user?.email], ["You sign in with", methods], ["Member since", since]].map(([label, value], index) => value ? (
          <View key={label} style={[styles.fact, index > 0 && styles.line]}><Text style={text.muted}>{label}</Text><Text style={text.body}>{value}</Text></View>
        ) : null)}
      </Card>
      <Button icon="lock" label={user?.providerData.some((item) => item.providerId === "password") ? "Change password" : "Set a password"} onPress={() => router.push("/password")} />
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
