import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { signOut } from "firebase/auth";
import type { DigestPreferences } from "@watchmarks/shared/database";
import { Button, Chip, Message, Section, text } from "../components/ui";
import { forgetPushToken, loadDigest, registerForPush, saveDigest } from "../lib/digest";
import { auth } from "../lib/firebase";
import { forgetGoogleAccount } from "../lib/googleSignIn";
import { color, space } from "../lib/theme";

const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function SettingsScreen() {
  const [digest, setDigest] = useState<DigestPreferences | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const load = () => { setFailed(false); loadDigest().then(setDigest, () => setFailed(true)); };
  useEffect(load, []);

  const change = async (patch: Partial<DigestPreferences>) => {
    if (!digest) return;
    const previous = digest;
    const next = { ...digest, ...patch };
    setDigest(next); setNotice(null);
    try {
      if (next.enabled && next.push && (patch.enabled || patch.push)) {
        const push = await registerForPush();
        if (push === "denied") setNotice("Android is blocking notifications for Watchmarks. Allow them in your phone's settings.");
        if (push === "unavailable") setNotice("Push notifications are not set up in this version of the app. The digest still appears on the web.");
      }
      setDigest(await saveDigest(next));
    } catch { setDigest(previous); setNotice("That could not be saved. Please try again."); }
  };
  const leave = async () => {
    setLeaving(true);
    // Signing out must work without a connection too.
    await Promise.race([Promise.allSettled([forgetPushToken(), forgetGoogleAccount()]), new Promise((resolve) => setTimeout(resolve, 3_000))]);
    await signOut(auth);
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Section title="Daily digest">
        <Text style={text.muted}>One summary a day of what you saved and what still needs a title. Quiet days are skipped.</Text>
        {failed ? <Message title="Couldn't load your settings" action={{ label: "Try again", onPress: load }} /> : !digest ? <Message busy title="Loading" /> : (
          <>
            <Row label="Send me a daily digest" value={digest.enabled} onChange={(enabled) => void change({ enabled })} />
            {digest.enabled && (
              <>
                <Row label="Notification on this phone" value={digest.push} onChange={(push) => void change({ push })} />
                <Row label="Email" value={digest.email} onChange={(email) => void change({ email })} />
                <Text style={text.muted}>Time</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                  {Array.from({ length: 24 }, (_, hour) => <Chip key={hour} label={hourLabel(hour)} selected={digest.hour === hour} onPress={() => void change({ hour })} />)}
                </ScrollView>
              </>
            )}
          </>
        )}
        {notice && <Text accessibilityLiveRegion="polite" style={text.warning}>{notice}</Text>}
      </Section>
      <Section title="Account">
        <Text style={text.muted}>{auth.currentUser?.email}</Text>
        <Button label="Sign out" busy={leaving} onPress={() => void leave()} />
      </Section>
    </ScrollView>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={[text.body, { flex: 1 }]}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: color.primary, false: color.raised }} thumbColor={color.text} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
});
