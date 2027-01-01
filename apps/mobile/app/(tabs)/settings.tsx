import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { signOut } from "firebase/auth";
import type { DigestPreferences } from "@watchmarks/shared/database";
import { Bell } from "../../components/Bell";
import { useDock } from "../../components/Dock";
import { Button, Card, Chip, Glow, Message, ScreenHeader, Section, text } from "../../components/ui";
import { DeleteAccount } from "../../components/DeleteAccount";
import { SocialAccounts } from "../../components/SocialAccounts";
import { forgetPushToken, loadDigest, registerForPush, saveDigest } from "../../lib/digest";
import { auth } from "../../lib/firebase";
import { forgetGoogleAccount } from "../../lib/googleSignIn";
import { removeCopies } from "../../lib/sync";
import { color, font, space } from "../../lib/theme";

const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function SettingsScreen() {
  const dock = useDock();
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
    const owner = auth.currentUser?.uid;
    await signOut(auth);
    if (owner) removeCopies(owner);
  };

  return (
    <View style={{ flex: 1 }}>
      <Glow />
      <ScreenHeader title="Settings"><Bell /></ScreenHeader>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: dock + space.md }]}>
        <Card style={styles.profile}>
          <View style={styles.avatar}><Text style={styles.initial}>{(auth.currentUser?.email ?? "W").slice(0, 1).toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}><Text style={text.muted}>Signed in as</Text><Text style={text.item} numberOfLines={1}>{auth.currentUser?.email}</Text></View>
        </Card>
        <SocialAccounts />
        <Section title="Daily digest">
          <Card>
          <Text style={text.muted}>One summary a day of what you saved and what still needs a title. Quiet days are skipped.</Text>
          {failed ? <Message title="Couldn't load your settings" action={{ label: "Try again", onPress: load }} /> : !digest ? <Message busy title="Loading" /> : (
            <>
              <Row label="Send me a daily digest" value={digest.enabled} onChange={(enabled) => void change({ enabled })} />
              {digest.enabled && (
                <>
                  <Row label="Notification on this phone" value={digest.push} onChange={(push) => void change({ push })} />
                  <Row label="Email" value={digest.email} onChange={(email) => void change({ email })} />
                  <Text style={text.muted}>Time: {hourLabel(digest.hour)}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                    {Array.from({ length: 24 }, (_, hour) => <Chip key={hour} label={hourLabel(hour)} selected={digest.hour === hour} onPress={() => void change({ hour })} />)}
                  </ScrollView>
                </>
              )}
            </>
          )}
          {notice && <Text accessibilityLiveRegion="polite" style={text.warning}>{notice}</Text>}
          </Card>
        </Section>
        <Button icon="log-out" label="Sign out" busy={leaving} onPress={() => void leave()} />
        <DeleteAccount />
      </ScrollView>
    </View>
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
  content: { paddingHorizontal: space.lg, gap: space.xl },
  profile: { flexDirection: "row", alignItems: "center" },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: color.primary },
  initial: { color: "#fff", fontSize: 20, fontFamily: font.black },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
});
