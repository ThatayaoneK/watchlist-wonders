import { doc, getDoc, setDoc } from "firebase/firestore";
import * as Notifications from "expo-notifications";
import type { DigestPreferences } from "@watchmarks/shared/database";
import { defaultDigest } from "@watchmarks/shared/library";
import { auth, db } from "./firebase";

function privateProfile() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in first.");
  return doc(db, "users", uid, "profile", "private");
}

export async function loadDigest(): Promise<DigestPreferences> {
  return ((await getDoc(privateProfile())).data()?.digest as DigestPreferences | undefined) ?? defaultDigest();
}

/** The hour is meant in the time zone the phone is in when it is chosen. */
export async function saveDigest(digest: DigestPreferences): Promise<DigestPreferences> {
  const next = { ...digest, time_zone: defaultDigest().time_zone };
  await setDoc(privateProfile(), { digest: next, updated_at: new Date().toISOString() }, { merge: true });
  return next;
}

export async function registerForPush(): Promise<"on" | "denied" | "unavailable"> {
  await Notifications.setNotificationChannelAsync("default", { name: "Daily digest", importance: Notifications.AndroidImportance.DEFAULT });
  if (!(await Notifications.requestPermissionsAsync()).granted) return "denied";
  try {
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data !== "string") return "unavailable";
    await setDoc(privateProfile(), { mobile_fcm_token: data, updated_at: new Date().toISOString() }, { merge: true });
    return "on";
  } catch {
    // This build was made without the Firebase Android settings file.
    return "unavailable";
  }
}

/** Stops this phone receiving the previous person's digest. */
export async function forgetPushToken(): Promise<void> {
  await setDoc(privateProfile(), { mobile_fcm_token: null, updated_at: new Date().toISOString() }, { merge: true });
}
