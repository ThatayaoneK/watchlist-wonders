import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { launchImageLibraryAsync } from "expo-image-picker";
import { auth } from "./firebase";
import { getProfilePicture, setProfilePicture } from "./functions";

const SIZE = 256;
const key = (owner: string) => `profile-picture:${owner}`;
let shown: { owner: string; image: string | null } | null = null;
let changes = 0;
const listeners = new Set<() => void>();

function show(owner: string, image: string | null): void {
  if (auth.currentUser?.uid !== owner) return;
  shown = { owner, image };
  // Kept on the phone as well, so that it is there at once and without a connection.
  void (image ? AsyncStorage.setItem(key(owner), image) : AsyncStorage.removeItem(key(owner))).catch(() => undefined);
  listeners.forEach((listener) => listener());
}

/** The signed-in person's picture, the same one as on the website. */
export function usePicture(): string | null {
  const owner = auth.currentUser?.uid;
  const image = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => (shown && shown.owner === owner ? shown.image : null));
  useEffect(() => {
    if (!owner) return;
    if (shown?.owner !== owner) void AsyncStorage.getItem(key(owner)).then((kept) => { if (kept && shown?.owner !== owner) show(owner, kept); }).catch(() => undefined);
    const before = changes;
    // A picture chosen in the meantime is newer than this answer.
    getProfilePicture().then((latest) => { if (changes === before) show(owner, latest); }, () => undefined);
  }, [owner]);
  return image;
}

/** Lets the person choose a picture, and saves its middle as a small square. False when they chose none. */
export async function choosePicture(): Promise<boolean> {
  const owner = auth.currentUser?.uid;
  const picked = await launchImageLibraryAsync({ mediaTypes: ["images"] });
  if (!owner || picked.canceled) return false;
  const whole = await ImageManipulator.manipulate(picked.assets[0].uri).renderAsync();
  const side = Math.min(whole.width, whole.height);
  const square = { originX: Math.floor((whole.width - side) / 2), originY: Math.floor((whole.height - side) / 2), width: side, height: side };
  const small = await ImageManipulator.manipulate(whole).crop(square).resize({ width: SIZE, height: SIZE }).renderAsync();
  const { base64 } = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  if (!base64) throw new Error("This picture can't be used.");
  changes += 1;
  show(owner, await setProfilePicture(`data:image/jpeg;base64,${base64}`));
  return true;
}
export async function removePicture(): Promise<void> {
  const owner = auth.currentUser?.uid;
  if (!owner) return;
  changes += 1;
  show(owner, await setProfilePicture(null));
}
/** For signing out. */
export async function forgetPicture(owner: string): Promise<void> {
  shown = null;
  await AsyncStorage.removeItem(key(owner)).catch(() => undefined);
}
