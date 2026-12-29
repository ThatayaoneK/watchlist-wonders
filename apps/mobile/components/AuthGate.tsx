import { useEffect, useState } from "react";
import { KeyboardAvoidingView, StyleSheet, Text } from "react-native";
import { sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import ShareInbox from "../modules/share-inbox";
import { auth } from "../lib/firebase";
import { canUseGoogle, GOOGLE_MESSAGES, signInWithGoogle } from "../lib/googleSignIn";
import { color, space } from "../lib/theme";
import { Button, Field, text } from "./ui";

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
      <Text style={styles.brand}>Watchmarks</Text>
      <Text style={text.muted}>
        {held ? `Sign in to finish saving ${held === 1 ? "the item" : `the ${held} items`} you shared.` : "Sign in with the same account you use on the web."}
      </Text>
      <Field label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} />
      <Field label="Password" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} onSubmitEditing={signIn} />
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      {notice && <Text accessibilityLiveRegion="polite" style={text.body}>{notice}</Text>}
      <Button kind="primary" label="Sign in" busy={busy} onPress={signIn} />
      {canUseGoogle && <Button label="Continue with Google" disabled={busy} onPress={withGoogle} />}
      <Button kind="quiet" label="Set or reset my password" disabled={busy} onPress={reset} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.md, backgroundColor: color.background },
  brand: { fontSize: 30, fontWeight: "800", color: color.primary },
});
