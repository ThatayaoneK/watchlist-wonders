import { useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import { signOut } from "firebase/auth";
import { Bell } from "../../components/Bell";
import { useCaptures } from "../../components/CaptureProvider";
import { DeleteAccount } from "../../components/DeleteAccount";
import { useDock } from "../../components/Dock";
import { useLibrary } from "../../components/LibraryProvider";
import { ProfilePicture } from "../../components/ProfilePicture";
import { useReminders } from "../../components/ReminderProvider";
import { SocialAccounts } from "../../components/SocialAccounts";
import { Button, Glow, ScreenHeader, text, type IconName } from "../../components/ui";
import { auth } from "../../lib/firebase";
import { forgetGoogleAccount } from "../../lib/googleSignIn";
import { forgetPicture } from "../../lib/picture";
import { removeCopies } from "../../lib/sync";
import { color, space } from "../../lib/theme";

export default function SettingsScreen() {
  const dock = useDock();
  const router = useRouter();
  const { kept } = useLibrary();
  const { waiting } = useCaptures();
  const { access, askAccess } = useReminders();
  const [leaving, setLeaving] = useState(false);
  const queued = waiting.filter((entry) => entry.state === "waiting").length;
  const leave = async () => {
    setLeaving(true);
    // Signing out must work without a connection too.
    await Promise.race([forgetGoogleAccount().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3_000))]);
    const owner = auth.currentUser?.uid;
    await signOut(auth);
    if (owner) { removeCopies(owner); await forgetPicture(owner); }
  };

  return (
    <View style={{ flex: 1 }}>
      <Glow />
      <ScreenHeader title="Settings"><Bell /></ScreenHeader>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: dock + space.md }]}>
        <View style={styles.list}>
          <Row start={<ProfilePicture size={44} />} title="Profile" detail={auth.currentUser?.email ?? ""} onPress={() => router.push("/profile")} />
          <Row icon="download-cloud" title="Offline saving" detail={[kept === false ? "Off" : "On", queued > 0 && `${queued} waiting to be saved`].filter(Boolean).join(" · ")} onPress={() => router.push("/offline")} />
          <Row icon="bell" title="Notifications" detail={access === "on" ? "On, for your watch reminders" : "Off. Allow them to get your watch reminders."}
            onPress={() => void (access === "ask" ? askAccess() : Linking.openSettings()).catch(() => undefined)} />
        </View>
        <SocialAccounts />
        <Button icon="log-out" label="Sign out" busy={leaving} onPress={() => void leave()} />
        <DeleteAccount />
      </ScrollView>
    </View>
  );
}

function Row({ icon, start, title, detail, onPress }: { icon?: IconName; start?: ReactNode; title: string; detail: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`} onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      {start ?? <View style={styles.icon}><Feather name={icon} size={20} color={color.gold} /></View>}
      <View style={{ flex: 1, gap: 2 }}><Text style={text.item}>{title}</Text><Text style={text.muted} numberOfLines={2}>{detail}</Text></View>
      <Feather name="chevron-right" size={20} color={color.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.xl },
  list: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 72, padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
});
