import { LIBRARY_SORTS, type LibrarySort } from "@watchmarks/shared/library";
import { usualTime } from "@watchmarks/shared/reminders";
import { COUNTRIES, guessCountry } from "@watchmarks/shared/watch";
import { useStored } from "./useStored";

// Choices from Settings. They are kept on this phone.
const country = (stored: unknown) => (COUNTRIES.some((item) => item.code === stored) ? stored as string : guessCountry());
const sort = (stored: unknown): LibrarySort => LIBRARY_SORTS.find((item) => item.value === stored)?.value ?? "newest";
const time = (stored: unknown) => (usualTime(stored) ? stored as string : null);

/** Where to look for streaming services. */
export const useCountry = () => useStored("watch-country", guessCountry(), country);
export const useLibrarySort = () => useStored<LibrarySort>("library-sort", "newest", sort);
/** Such as "20:30", or null while the person chose none. */
export const useUsualTime = () => useStored<string | null>("usual-reminder-time", null, time);
