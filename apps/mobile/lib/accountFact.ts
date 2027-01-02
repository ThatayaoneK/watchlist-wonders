import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { auth } from "./firebase";

/**
 * One thing about the signed-in person that lives on the server, such as their picture.
 * Kept on the phone as well, so that it is there at once and without a connection.
 */
export function accountFact(name: string, load: () => Promise<string | null>) {
  const key = (owner: string) => `${name}:${owner}`;
  let shown: { owner: string; value: string | null } | null = null;
  let changes = 0;
  const listeners = new Set<() => void>();

  const show = (owner: string, value: string | null) => {
    if (auth.currentUser?.uid !== owner) return;
    shown = { owner, value };
    void (value ? AsyncStorage.setItem(key(owner), value) : AsyncStorage.removeItem(key(owner))).catch(() => undefined);
    listeners.forEach((listener) => listener());
  };
  return {
    use(): string | null {
      const owner = auth.currentUser?.uid;
      const value = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => (shown && shown.owner === owner ? shown.value : null));
      useEffect(() => {
        if (!owner) return;
        if (shown?.owner !== owner) void AsyncStorage.getItem(key(owner)).then((kept) => { if (kept && shown?.owner !== owner) show(owner, kept); }).catch(() => undefined);
        const before = changes;
        // Something saved in the meantime is newer than this answer.
        load().then((latest) => { if (changes === before) show(owner, latest); }, () => undefined);
      }, [owner]);
      return value;
    },
    /** Shows what the server answers to a change. */
    async change(save: () => Promise<string | null>): Promise<void> {
      const owner = auth.currentUser?.uid;
      if (!owner) return;
      changes += 1;
      show(owner, await save());
    },
    /** For signing out. */
    async forget(owner: string): Promise<void> {
      shown = null;
      await AsyncStorage.removeItem(key(owner)).catch(() => undefined);
    },
  };
}
