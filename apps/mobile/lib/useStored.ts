import { useCallback, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

/** A small choice that is remembered on this phone. */
export function useStored<T>(key: string, initial: T, accept: (stored: unknown) => T): [T, (value: T) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key).then((stored) => { if (active && stored) setValue(accept(JSON.parse(stored))); }).catch(() => undefined);
    return () => { active = false; };
    // The check never changes what it means, only its identity.
  }, [key]);
  const save = useCallback((next: T) => { setValue(next); void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined); }, [key]);
  return [value, save];
}
