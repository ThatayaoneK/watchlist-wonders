import { useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import { signOut } from "firebase/auth";
import { LIBRARY_SORTS } from "@watchmarks/shared/library";
import { usualTime } from "@watchmarks/shared/reminders";
import { countryName } from "@watchmarks/shared/watch";
import { Bell } from "../../components/Bell";
import { useCaptures } from "../../components/CaptureProvider";
import { ChoiceList } from "../../components/ChoiceList";
import { DeleteAccount } from "../../components/DeleteAccount";
import { useDock } from "../../components/Dock";
import { useLibrary } from "../../components/LibraryProvider";
import { ProfilePicture } from "../../components/ProfilePicture";
import { pick } from "../../components/ReminderPicker";
import { useReminders } from "../../components/ReminderProvider";
import { SocialAccounts } from "../../components/SocialAccounts";
import { CountryList } from "../../components/TitleFacts";
import { Button, Glow, ScreenHeader, text, type IconName } from "../../components/ui";
import { useCountry, useLibrarySort, useUsualTime } from "../../lib/choices";
import { auth } from "../../lib/firebase";
import { forgetGoogleAccount } from "../../lib/googleSignIn";
import { saveLibraryCopy } from "../../lib/libraryCopy";
import { forgetName, useName } from "../../lib/name";
import { forgetPicture } from "../../lib/picture";
import { removeCopies } from "../../lib/sync";
import { color, space } from "../../lib/theme";

/** "8:30 PM" or "20:30", as the phone shows times. */
const clock = (usual: string): string => {
  const time = usualTime(usual);
  return time ? new Date(new Date().setHours(time.hour, time.minute)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
};

export default function SettingsScreen() {
  const dock = useDock();
  const router = useRouter();
  const { kept, items, hidden, collections } = useLibrary();
  const name = useName();
  const [usual, setUsual] = useUsualTime();
  const [country, setCountry] = useCountry();
  const [sort, setSort] = useLibrarySort();
  const [choosing, setChoosing] = useState<"country" | "sort" | null>(null);
  const [copy, setCopy] = useState<string | null>(null);
  const { waiting } = useCaptures();
  const { access, askAccess } = useReminders();
  const [leaving, setLeaving] = useState(false);
  const queued = waiting.filter((entry) => entry.state === "waiting").length;
  const chooseTime = async () => {
    const { hour, minute } = usualTime(usual) ?? { hour: 20, minute: 0 };
    const time = await pick("time", new Date(new Date().setHours(hour, minute, 0, 0)));
    if (time) setUsual([time.getHours(), time.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":"));
  };
  const download = async () => {
    if (!items) return setCopy("Your library is still loading. Try again in a moment.");
    const all = [...items, ...hidden].map((item) => item.bookmark);
    try { if (await saveLibraryCopy(all, collections)) setCopy(all.length === 1 ? "Saved, with 1 bookmark" : `Saved, with ${all.length} bookmarks`); } catch (error) {
      console.warn("The copy could not be written", error);
      setCopy("The file could not be saved. Please try again.");
    }
  };
  const leave = async () => {
    setLeaving(true);
    // Signing out must work without a connection too.
    await Promise.race([forgetGoogleAccount().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3_000))]);
    const owner = auth.currentUser?.uid;
    await signOut(auth);
    if (owner) { removeCopies(owner); await Promise.all([forgetPicture(owner), forgetName(owner)]); }
  };

  return (
    <View style={{ flex: 1 }}>
      <Glow />
      <ScreenHeader title="Settings"><Bell /></ScreenHeader>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: dock + space.md }]}>
        <View style={styles.list}>
          <Row start={<ProfilePicture size={44} />} title="Profile" detail={[name, auth.currentUser?.email].filter(Boolean).join(" · ")} onPress={() => router.push("/profile")} />
          <Row icon="download-cloud" title="Offline saving" detail={[kept === false ? "Off" : "On", queued > 0 && `${queued} waiting to be saved`].filter(Boolean).join(" · ")} onPress={() => router.push("/offline")} />
          <Row icon="bell" title="Notifications" detail={access === "on" ? "On, for your watch reminders" : "Off. Allow them to get your watch reminders."}
            onPress={() => void (access === "ask" ? askAccess() : Linking.openSettings()).catch(() => undefined)} />
          <Row icon="clock" title="Usual reminder time" detail={usual ? clock(usual) : "Not chosen. Reminders are offered for the evening."} onPress={() => void chooseTime()} />
          <Row icon="map-pin" title="Your country" detail={`${countryName(country)}, for where to watch`} onPress={() => setChoosing("country")} />
          <Row icon="list" title="Sort your library" detail={LIBRARY_SORTS.find((item) => item.value === sort)?.label ?? ""} onPress={() => setChoosing("sort")} />
          <Row icon="download" title="Download a copy" detail={copy ?? "Your bookmarks as a file for Excel or Google Sheets"} onPress={() => void download()} />
        </View>
        {choosing === "country" && <CountryList chosen={country} onChoose={setCountry} onClose={() => setChoosing(null)} />}
        {choosing === "sort" && <ChoiceList title="Sort your library" options={LIBRARY_SORTS} chosen={sort} onChoose={setSort} onClose={() => setChoosing(null)} />}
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
