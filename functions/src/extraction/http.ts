import { fetchUrl } from "../enrichment/fetchUrl";
import type { Fetcher } from "./types";

/** Every outbound request goes through the SSRF-guarded, size-limited fetcher. */
export const safeFetcher: Fetcher = async (url, options) => {
  const response = await fetchUrl(url, { totalTimeoutMs: options?.timeoutMs ?? 8000, maxRedirects: 5 });
  return { url: response.url, status: response.status, text: () => response.text() };
};

export async function fetchJson<T>(fetcher: Fetcher, url: string, timeoutMs?: number): Promise<T | null> {
  try {
    const response = await fetcher(url, { timeoutMs });
    if (response.status < 200 || response.status >= 300) return null;
    return JSON.parse(response.text()) as T;
  } catch {
    return null;
  }
}
