import { useState } from "react";
import { Text } from "react-native";
import { signOut } from "firebase/auth";
import { auth } from "../lib/firebase";
import { deleteAccount, errorText } from "../lib/functions";
import { forgetGoogleAccount } from "../lib/googleSignIn";
import { removeAlarms } from "../lib/reminders";
import { forgetPerson } from "../lib/sync";
import { Button, Card, Field, text } from "./ui";

export function DeleteAccount() {
  const [word, setWord] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (word === null) return <Button kind="danger" icon="trash-2" label="Delete my account" onPress={() => setWord("")} />;

  const remove = async () => {
    const owner = auth.currentUser?.uid;
    if (!owner) return;
    setBusy(true); setError(null);
    try { await deleteAccount(); } catch (cause) {
      setBusy(false); setError(errorText(cause, "Your account could not be deleted. Check your connection and try again."));
      return;
    }
    await Promise.allSettled([removeAlarms(), forgetGoogleAccount()]);
    await signOut(auth);
    // After signing out, so that nothing is written again by what was still open.
    await forgetPerson(owner).catch(() => undefined);
  };
  return (
    <Card>
      <Text accessibilityRole="header" style={text.heading}>Delete my account</Text>
      <Text style={text.body}>This deletes your library, collections, notes, ratings, reminders and sign-in, here and on the website. It can't be undone.</Text>
      <Field label="Type DELETE to confirm" value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} editable={!busy} />
      {error && <Text accessibilityLiveRegion="polite" style={text.error}>{error}</Text>}
      <Button kind="danger" label="Delete everything" busy={busy} disabled={word.trim().toUpperCase() !== "DELETE"} onPress={() => void remove()} />
      <Button kind="quiet" label="Keep my account" disabled={busy} onPress={() => { setWord(null); setError(null); }} />
    </Card>
  );
}
