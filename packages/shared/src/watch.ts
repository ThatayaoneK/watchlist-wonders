import type { Bookmark } from "./database";
import type { SeriesEpisodes } from "./episodes";

/** What the `tmdbProxy` function takes and gives. */
export type TmdbMediaType = "movie" | "tv";
export interface WatchProvider { provider_id: number; provider_name: string; logo_path: string | null; logoUrl: string | null }
export interface WatchProvidersResponse { flatrate: WatchProvider[]; rent: WatchProvider[]; buy: WatchProvider[]; link?: string; resolvedRegion?: string }
export interface SimilarTitle { id: number; title: string; poster_path: string | null; posterUrl: string | null; release_year: number | null; vote_average: number; media_type: TmdbMediaType }
export interface TitleDetailsResponse {
  genres: { id: number; name: string }[];
  cast: { name: string; character: string; profileUrl: string | null }[];
  director: string | null;
  /** Only for a series. */
  series?: SeriesEpisodes | null;
}
export interface TrailerResponse { embedUrl: string | null }

/** A trailer to play on the page, and the same one on YouTube. */
export function trailerLinks(embedUrl: string | null | undefined): { embed: string; watch: string } | null {
  const key = embedUrl?.match(/^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,20})/)?.[1];
  return key ? { embed: `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0&playsinline=1`, watch: `https://www.youtube.com/watch?v=${key}` } : null;
}

export interface TitleRef { tmdbId: number; mediaType: TmdbMediaType }
export const tmdbMediaType = (type: Bookmark["type"]): TmdbMediaType => (type === "series" || type === "episode" ? "tv" : "movie");

/** The title an item is matched to. Null while it is not known, so that nobody sees the cast of a guess. */
export function titleRef(bookmark: Bookmark): TitleRef | null {
  if (["unresolved", "needs_selection"].includes(String(bookmark.metadata?.resolution_status))) return null;
  const tmdbId = Number(bookmark.metadata?.tmdb_id ?? bookmark.metadata?.tmdbId);
  return Number.isInteger(tmdbId) && tmdbId > 0 ? { tmdbId, mediaType: tmdbMediaType(bookmark.type) } : null;
}

/** Countries to choose from, by name. */
export const COUNTRIES: ReadonlyArray<{ code: string; name: string }> = [
  ["AO", "Angola"], ["AR", "Argentina"], ["AU", "Australia"], ["AT", "Austria"], ["BE", "Belgium"], ["BW", "Botswana"], ["BR", "Brazil"], ["CM", "Cameroon"],
  ["CA", "Canada"], ["CL", "Chile"], ["CO", "Colombia"], ["CI", "Côte d'Ivoire"], ["DK", "Denmark"], ["EG", "Egypt"], ["FI", "Finland"], ["FR", "France"],
  ["DE", "Germany"], ["GH", "Ghana"], ["HK", "Hong Kong"], ["IN", "India"], ["ID", "Indonesia"], ["IE", "Ireland"], ["IT", "Italy"], ["JP", "Japan"],
  ["KE", "Kenya"], ["MG", "Madagascar"], ["MW", "Malawi"], ["MY", "Malaysia"], ["MU", "Mauritius"], ["MX", "Mexico"], ["MA", "Morocco"], ["MZ", "Mozambique"],
  ["NA", "Namibia"], ["NL", "Netherlands"], ["NZ", "New Zealand"], ["NG", "Nigeria"], ["NO", "Norway"], ["PH", "Philippines"], ["PL", "Poland"], ["PT", "Portugal"],
  ["SA", "Saudi Arabia"], ["SN", "Senegal"], ["SG", "Singapore"], ["ZA", "South Africa"], ["KR", "South Korea"], ["ES", "Spain"], ["SE", "Sweden"], ["CH", "Switzerland"],
  ["TZ", "Tanzania"], ["TH", "Thailand"], ["TR", "Türkiye"], ["UG", "Uganda"], ["AE", "United Arab Emirates"], ["GB", "United Kingdom"], ["US", "United States"],
  ["ZM", "Zambia"], ["ZW", "Zimbabwe"],
].map(([code, name]) => ({ code, name }));
export const countryName = (code: string): string => COUNTRIES.find((item) => item.code === code)?.name ?? code;

// A phone or browser set to US English says "US" wherever it is, so the time zone is asked first.
const ZONES: Record<string, string> = {
  "Africa/Gaborone": "BW", "Africa/Johannesburg": "ZA", "Africa/Harare": "ZW", "Africa/Lusaka": "ZM", "Africa/Windhoek": "NA", "Africa/Maputo": "MZ", "Africa/Blantyre": "MW",
  "Africa/Nairobi": "KE", "Africa/Kampala": "UG", "Africa/Dar_es_Salaam": "TZ", "Africa/Lagos": "NG", "Africa/Accra": "GH", "Africa/Cairo": "EG", "Africa/Casablanca": "MA",
  "Africa/Luanda": "AO", "Africa/Dakar": "SN", "Africa/Abidjan": "CI", "Africa/Douala": "CM", "Indian/Mauritius": "MU", "Indian/Antananarivo": "MG",
  "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR", "Europe/Berlin": "DE", "Europe/Madrid": "ES", "Europe/Rome": "IT", "Europe/Amsterdam": "NL", "Europe/Brussels": "BE",
  "Europe/Lisbon": "PT", "Europe/Zurich": "CH", "Europe/Vienna": "AT", "Europe/Stockholm": "SE", "Europe/Oslo": "NO", "Europe/Copenhagen": "DK", "Europe/Helsinki": "FI", "Europe/Warsaw": "PL", "Europe/Istanbul": "TR",
  "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Tokyo": "JP", "Asia/Seoul": "KR", "Asia/Singapore": "SG", "Asia/Hong_Kong": "HK", "Asia/Manila": "PH", "Asia/Jakarta": "ID", "Asia/Bangkok": "TH",
  "Asia/Kuala_Lumpur": "MY", "Asia/Dubai": "AE", "Asia/Riyadh": "SA", "Australia/Sydney": "AU", "Australia/Melbourne": "AU", "Australia/Brisbane": "AU", "Australia/Perth": "AU", "Pacific/Auckland": "NZ",
  "America/Toronto": "CA", "America/Vancouver": "CA", "America/Mexico_City": "MX", "America/Sao_Paulo": "BR", "America/Bogota": "CO", "America/Santiago": "CL",
};

/** The country to start with, until the person chooses one. */
export function guessCountry(options: { locale?: string; timeZone?: string } = Intl.DateTimeFormat().resolvedOptions()): string {
  const region = options.locale?.match(/[-_]([A-Za-z]{2})(?=$|[-_])/)?.[1]?.toUpperCase();
  const code = ZONES[options.timeZone ?? ""] ?? region;
  return code && COUNTRIES.some((item) => item.code === code) ? code : "US";
}

// Searching at the service itself opens its app on a phone. The others open the page that lists where the title is.
const SEARCH: ReadonlyArray<[RegExp, string]> = [
  [/^netflix/i, "https://www.netflix.com/search?q="], [/^(amazon )?prime video/i, "https://www.primevideo.com/search/?phrase="], [/^apple tv/i, "https://tv.apple.com/search?term="],
  [/^youtube/i, "https://www.youtube.com/results?search_query="], [/^google play/i, "https://play.google.com/store/search?c=movies&q="],
];

export interface WatchOption { id: number; name: string; logoUrl: string | null; url: string; note: "Stream" | "Rent" | "Buy" | "Rent or buy" }
export interface WatchOptions {
  /** The country the services are for. It is another one when nothing is known for the person's own. */
  country: string;
  isOwnCountry: boolean;
  options: WatchOption[];
}

/** Streaming first, then rent and buy, with each service once. */
export function watchOptions(response: WatchProvidersResponse, title: string, country: string): WatchOptions {
  const options = new Map<number, WatchOption>();
  const add = (items: WatchProvider[] | undefined, note: WatchOption["note"]) => {
    for (const item of items ?? []) {
      const known = options.get(item.provider_id);
      if (known) { if (known.note === "Rent" && note === "Buy") known.note = "Rent or buy"; continue; }
      const search = SEARCH.find(([name]) => name.test(item.provider_name))?.[1];
      const url = search ? search + encodeURIComponent(title) : response.link ?? `https://www.google.com/search?q=${encodeURIComponent(`watch ${title} ${item.provider_name}`)}`;
      options.set(item.provider_id, { id: item.provider_id, name: item.provider_name, logoUrl: item.logoUrl?.replace("/original/", "/w92/") ?? null, url, note });
    }
  };
  add(response.flatrate, "Stream"); add(response.rent, "Rent"); add(response.buy, "Buy");
  const found = response.resolvedRegion ?? country;
  return { country: found, isOwnCountry: found === country, options: [...options.values()] };
}

export const webSearchUrl = (title: string): string => `https://www.google.com/search?q=${encodeURIComponent(`where to watch ${title}`)}`;
