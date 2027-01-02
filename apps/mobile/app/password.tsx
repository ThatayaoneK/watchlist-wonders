import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, updatePassword } from "firebase/auth";
import { Button, Card, Field, text } from "../components/ui";
import { auth } from "../lib/firebase";
import { space } from "../lib/theme";

const SHORTEST = 6;
const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "Your current password is not right.",
  "auth/wrong-password": "Your current password is not right.",
  "auth/weak-password": "Choose a longer password.",
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
};

export default function PasswordScreen() {
  const user = auth.currentUser;
  const email = user?.email;
  const hasPassword = user?.providerData.some((item) => item.providerId === "password");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const attempt = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(null); setDone(null);
    try { await work(); setDone(success); } catch (cause) {
      setError(MESSAGES[String((cause as { code?: unknown }).code)] ?? "That didn't work. Please try again.");
    } finally { setBusy(false); }
  };
  const change = () => {
    setDone(null);
    if (next.length < SHORTEST) return setError(`Your new password needs at least ${SHORTEST} characters.`);
    if (next !== again) return setError("The new passwords are not the same.");
    void attempt(async () => {
      if (!user || !email) return;
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(email, current));
      await updatePassword(user, next);
      setCurrent(""); setNext(""); setAgain("");
    }, "Your password is changed.");
  };
  const sendLink = () => { if (email) void attempt(() => sendPasswordResetEmail(auth, email), `A link to set a password is on its way to ${email}.`); };

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg }} keyboardShouldPersistTaps="handled">
      {hasPassword ? (
        <>
          <Card>
            <Field icon="lock" label="Current password" secureTextEntry autoComplete="current-password" value={current} onChangeText={setCurrent} />
            <Field icon="key" label="New password" secureTextEntry autoComplete="new-password" value={next} onChangeText={setNext} />
            <Field icon="key" label="New password again" secureTextEntry autoComplete="new-password" value={again} onChangeText={setAgain} onSubmitEditing={change} />
            <Button kind="primary" label="Change password" busy={busy} disabled={!current || !next || !again} onPress={change} />
          </Card>
          <Button kind="quiet" label="I forgot my current password" disabled={busy} onPress={sendLink} />
        </>
      ) : (
        <Card>
          <Text style={text.item}>You sign in with Google</Text>
          <Text style={text.muted}>So you don't need a password here. If you want to sign in with your email too, we can send you a link to set one.</Text>
          <Button icon="mail" label="Send me a link" busy={busy} onPress={sendLink} />
        </Card>
      )}
      <View accessibilityLiveRegion="polite">
        {error && <Text style={text.error}>{error}</Text>}
        {done && <Text style={text.success}>{done}</Text>}
      </View>
    </ScrollView>
  );
}
