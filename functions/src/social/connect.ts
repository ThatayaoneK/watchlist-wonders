import { createHash, randomBytes } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { SocialPlatform } from "@watchmarks/shared";
import { platformEnabled, type SocialConfig } from "./config";
import { accountRef, asAccount, GRAPH, graphJson, readAccount, type GraphFetch, type SocialAccount } from "./graph";
import { tiktokAccount, tiktokSignInUrl, tiktokToken } from "./tiktok";
import { sealToken } from "./tokens";

const PAGE_SCOPES = "pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement,pages_read_user_content";
const FIELDS = { instagram: "messages,comments,mentions", facebook: "messages,feed,mention" };
const STATE_LIFETIME_MS = 10 * 60_000;
const stateRef = (state: string) => getFirestore().doc(`socialOAuthStates/${createHash("sha256").update(state).digest("hex")}`);

/** Starts the operator's sign-in for the one Watchmarks account that receives shares. */
export async function startConnection(adminUid: string, platform: SocialPlatform, config: SocialConfig): Promise<string> {
  const state = randomBytes(32).toString("base64url");
  await stateRef(state).set({ adminUid, platform, expiresAt: Timestamp.fromMillis(Date.now() + STATE_LIFETIME_MS) });
  if (platform === "tiktok") return tiktokSignInUrl(state, config);
  const url = new URL(`https://www.facebook.com/${config.version}/dialog/oauth`);
  // For Instagram the permissions are part of the configuration in the Meta dashboard.
  const access = platform === "instagram" ? { config_id: config.instagramConfigId } : { scope: PAGE_SCOPES };
  for (const [key, value] of Object.entries({ client_id: config.appId[platform], redirect_uri: config.redirectUri, response_type: "code", state, ...access })) url.searchParams.set(key, value);
  return url.toString();
}

const query = (values: Record<string, string>): string => new URLSearchParams(values).toString();
const seconds = (value: unknown): Timestamp | null => (Number(value) > 0 ? Timestamp.fromMillis(Date.now() + Number(value) * 1000) : null);

const exchangeToken = (platform: "instagram" | "facebook", values: Record<string, string>, config: SocialConfig, request: GraphFetch) =>
  graphJson(request, `${GRAPH}/${config.version}/oauth/access_token?${query({ client_id: config.appId[platform], client_secret: config.appSecret[platform], ...values })}`);

/** Meta's Unified Login. New Meta apps can no longer use the older Instagram Login. */
async function instagramAccount(code: string, config: SocialConfig, request: GraphFetch) {
  const answer = await exchangeToken("instagram", { redirect_uri: config.redirectUri, code }, config, request);
  const token = String(answer.access_token);
  const found = await graphJson(request, `${GRAPH}/${config.version}/me/assigned_instagram_accounts?fields=id,username`, { headers: { authorization: `Bearer ${token}` } });
  const accounts = (Array.isArray(found.data) ? found.data : []) as Array<Record<string, unknown>>;
  if (accounts.length !== 1) throw new Error("Choose exactly one Instagram account.");
  return { token, accountId: String(accounts[0].id), username: String(accounts[0].username ?? "") || null, expiresAt: seconds(answer.expires_in) };
}

async function facebookAccount(code: string, config: SocialConfig, request: GraphFetch) {
  const exchange = (values: Record<string, string>) => exchangeToken("facebook", values, config, request);
  const short = await exchange({ redirect_uri: config.redirectUri, code });
  const long = await exchange({ grant_type: "fb_exchange_token", fb_exchange_token: String(short.access_token) });
  const pages = await graphJson(request, `${GRAPH}/${config.version}/me/accounts?fields=id,username,access_token`, { headers: { authorization: `Bearer ${String(long.access_token)}` } });
  const all = (Array.isArray(pages.data) ? pages.data : []) as Array<Record<string, unknown>>;
  const wanted = process.env.META_PAGE_ID;
  const page = wanted ? all.find((item) => item.id === wanted) : all.length === 1 ? all[0] : undefined;
  if (!page) throw new Error("Choose exactly one Page, or set META_PAGE_ID.");
  return { token: String(page.access_token), accountId: String(page.id), username: page.username ? String(page.username) : null, expiresAt: null };
}

export async function finishConnection(state: string, code: string, config: SocialConfig, request: GraphFetch = fetch): Promise<SocialPlatform | null> {
  const ref = stateRef(state);
  const platform = await getFirestore().runTransaction(async (tx) => {
    const saved = await tx.get(ref);
    if (!saved.exists) return null;
    tx.delete(ref);
    return (saved.get("expiresAt") as Timestamp).toMillis() > Date.now() ? saved.get("platform") as SocialPlatform : null;
  });
  if (!platform) return null;
  if (platform === "tiktok") {
    await accountRef(platform).set(await tiktokAccount(code, config, request));
    return platform;
  }
  const found = await (platform === "instagram" ? instagramAccount : facebookAccount)(code, config, request);
  const account: SocialAccount = {
    platform, accountId: found.accountId, username: found.username,
    sealedToken: sealToken(found.token, config.tokenKey, `${platform}:${found.accountId}`),
    tokenExpiresAt: found.expiresAt, updatedAt: Timestamp.now(),
  };
  await asAccount(account, `${account.accountId}/subscribed_apps?subscribed_fields=${FIELDS[platform]}`, { method: "POST" }, { request, config });
  await accountRef(platform).set(account);
  return platform;
}

/** Keeps the TikTok sign-in alive when nobody has written for a while. Meta's lasts as long as its configuration says. */
export async function refreshConnections(config: SocialConfig, request: GraphFetch = fetch): Promise<void> {
  const account = platformEnabled("tiktok") ? await readAccount("tiktok") : null;
  if (account) await tiktokToken(account, { config, request });
}
