import { useState } from "react";
import { COUNTRIES, guessCountry } from "@watchmarks/shared/watch";
import { storage } from "@/lib/storage";

const KEY = "wm_watch_country";

/** The country to look for streaming services in, remembered on this device. */
export function useWatchCountry(): [string, (code: string) => void] {
  const [country, setCountry] = useState(() => storage.get<string>(KEY, {
    fallback: guessCountry(),
    validate: (raw) => (COUNTRIES.some((item) => item.code === raw) ? raw as string : null),
  }));
  return [country, (code) => { storage.set(KEY, code); setCountry(code); }];
}
