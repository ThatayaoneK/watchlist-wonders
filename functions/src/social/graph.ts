import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { SocialPlatform } from "@watchmarks/shared";
import { socialConfig, type SocialConfig } from "./config";
import { openToken } from "./tokens";

export interface SocialAccount {
  platform: SocialPlatform;
  accountId: string;
  username: string | null;
  sealedToken: string;
  tokenExpiresAt: Timestamp | null;
  /** TikTok only. */
  sealedRefreshToken?: string;
  updatedAt: Timestamp;
}

export type GraphFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Instagram accounts connected with Meta's Unified Login use the same host as Pages. */
export const GRAPH = "https://graph.facebook.com";
export const accountRef = (platform: SocialPlatform) => getFirestore().doc(`socialAccounts/${platform}`);

export async function readAccount(platform: SocialPlatform): Promise<SocialAccount | null> {
  const snapshot = await accountRef(platform).get();
  return snapshot.exists ? snapshot.data() as SocialAccount : null;
}

/** A sign-in that ended has to be done again. TikTok renews its own. */
export async function readUsableAccount(platform: SocialPlatform): Promise<SocialAccount | null> {
  const account = await readAccount(platform);
  return account && platform !== "tiktok" && account.tokenExpiresAt && account.tokenExpiresAt.toMillis() < Date.now() ? null : account;
}

export class GraphError extends Error {
  constructor(readonly status: number, readonly code: number | null) {
    super(`Social request failed (${status}${code ? `, code ${code}` : ""})`);
    this.name = "GraphError";
  }
}

export async function graphJson(request: GraphFetch, url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await request(url, { ...init, signal: AbortSignal.timeout(8000), redirect: "error" });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new GraphError(response.status, Number((body.error as { code?: unknown } | undefined)?.code) || null);
  return body;
}

/** Calls the Graph API as the connected Watchmarks account. The token travels in a header, never in a URL. */
export async function asAccount(account: SocialAccount, path: string, init: { method?: string; body?: unknown } = {}, deps: { request?: GraphFetch; config?: SocialConfig } = {}): Promise<Record<string, unknown>> {
  const config = deps.config ?? socialConfig();
  const token = openToken(account.sealedToken, config.tokenKey, `${account.platform}:${account.accountId}`);
  return graphJson(deps.request ?? fetch, `${GRAPH}/${config.version}/${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
}
