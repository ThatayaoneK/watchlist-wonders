import { useEffect, useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from "react-native";
import FontAwesome6 from "@expo/vector-icons/FontAwesome6";
import { sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import ShareInbox from "../modules/share-inbox";
import { auth } from "../lib/firebase";
import { canUseGoogle, GOOGLE_MESSAGES, signInWithGoogle } from "../lib/googleSignIn";
import { color, font, space } from "../lib/theme";
import { Button, Card, Field, Glow, text } from "./ui";

const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "That email and password don't match. If you usually sign in with Google, use Continue with Google.",
  "auth/user-not-found": "There is no account with that email.",
  "auth/wrong-password": "That password is not right.",
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes.",
  "auth/invalid-email": "That email address is not valid.",
  "auth/user-disabled": "This account has been turned off.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
};

export function AuthGate() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [held, setHeld] = useState(() => ShareInbox?.pending().length ?? 0);

  // Something can also be shared while this screen is already open.
  useEffect(() => {
    const count = () => setHeld(ShareInbox?.pending().length ?? 0);
    count();
    const listener = ShareInbox?.addListener("onShare", count);
    return () => listener?.remove();
  }, []);

  const attempt = async (action: () => Promise<unknown>, messages = MESSAGES) => {
    setBusy(true); setError(null); setNotice(null);
    try { await action(); } catch (cause) {
      setError(messages[String((cause as { code?: unknown }).code)] ?? "Something went wrong. Please try again.");
    } finally { setBusy(false); }
  };
  const signIn = () => {
    if (!email.trim() || !password) return setError("Enter your email and password.");
    void attempt(() => signInWithEmailAndPassword(auth, email.trim(), password));
  };
  const withGoogle = () => void attempt(signInWithGoogle, { ...MESSAGES, ...GOOGLE_MESSAGES });
  const reset = () => {
    if (!email.trim()) return setError("Enter your email first.");
    void attempt(async () => {
      await sendPasswordResetEmail(auth, email.trim());
      setNotice("If that email has an account, a link to set a password is on its way.");
    });
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <Glow />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}><Text style={styles.mark}>W</Text><Text style={styles.name}>Watchmarks</Text></View>
        <Card style={styles.card}>
          <View style={{ gap: space.xs }}>
            <Text accessibilityRole="header" style={text.title}>Sign in</Text>
            <Text style={text.muted}>
              {held ? `Sign in to finish saving ${held === 1 ? "the item" : `the ${held} items`} you shared.` : "Your watchlist is waiting. Use the same account as on the web."}
            </Text>
          </View>
          {canUseGoogle && (
            <>
              <Button kind="light" icon={<FontAwesome6 name="google" size={16} color="#4285F4" />} label="Continue with Google" disabled={busy} onPress={withGoogle} />
              <View style={styles.or}><View style={styles.line} /><Text style={text.muted}>or with email</Text><View style={styles.line} /></View>
            </>
          )}
          <Field icon="mail" label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} />
          <Field icon="lock" label="Password" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} onSubmitEditing={signIn} />
          {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
          {notice && <Text accessibilityLiveRegion="polite" style={text.body}>{notice}</Text>}
          <Button kind="primary" label="Sign in" busy={busy} onPress={signIn} />
          <Button kind="quiet" label="Set or reset my password" disabled={busy} onPress={reset} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.background },
  content: { flexGrow: 1, justifyContent: "center", padding: space.lg, gap: space.xl },
  brand: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  mark: { color: color.primary, fontSize: 42, lineHeight: 48, fontFamily: font.black },
  name: { color: color.text, fontSize: 26, lineHeight: 32, fontFamily: font.bold, letterSpacing: -0.5 },
  card: { padding: space.xl },
  or: { flexDirection: "row", alignItems: "center", gap: space.md },
  line: { flex: 1, height: 1, backgroundColor: color.border },
});
