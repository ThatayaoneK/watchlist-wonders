import { useCallback, useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

/** What was read or chosen since the app opened. Shared, so that every screen sees a change at once. */
const known = new Map<string, unknown>();
const reading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function read(key: string, accept: (stored: unknown) => unknown): void {
  if (reading.has(key)) return;
  reading.set(key, AsyncStorage.getItem(key).then((stored) => {
    // Something chosen in the meantime is newer.
    if (stored && !known.has(key)) { known.set(key, accept(JSON.parse(stored))); tell(); }
  }).catch(() => undefined));
}

/** A small choice that is remembered on this phone. */
export function useStored<T>(key: string, initial: T, accept: (stored: unknown) => T): [T, (value: T) => void] {
  const value = useSyncExternalStore(listen, () => known.get(key)) as T | undefined;
  useEffect(() => read(key, accept), [key, accept]);
  const save = useCallback((next: T) => { known.set(key, next); tell(); void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined); }, [key]);
  return [value === undefined ? initial : value, save];
}
