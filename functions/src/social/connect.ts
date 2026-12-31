import { createHash, randomBytes } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { SocialPlatform } from "@watchmarks/shared";
import { platformEnabled, type SocialConfig } from "./config";
import { accountRef, asAccount, graphHost, graphJson, readAccount, type GraphFetch, type SocialAccount } from "./graph";
import { tiktokAccount, tiktokSignInUrl, tiktokToken } from "./tiktok";
import { openToken, sealToken } from "./tokens";

type MetaPlatform = Exclude<SocialPlatform, "tiktok">;
const SCOPES: Record<MetaPlatform, string> = {
  instagram: "instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments",
  facebook: "pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement,pages_read_user_content",
};
const FIELDS: Record<MetaPlatform, string> = { instagram: "messages,comments", facebook: "messages,feed,mention" };
const STATE_LIFETIME_MS = 10 * 60_000;
const stateRef = (state: string) => getFirestore().doc(`socialOAuthStates/${createHash("sha256").update(state).digest("hex")}`);

/** Starts the operator's sign-in for the one Watchmarks account that receives shares. */
export async function startConnection(adminUid: string, platform: SocialPlatform, config: SocialConfig): Promise<string> {
  const state = randomBytes(32).toString("base64url");
  await stateRef(state).set({ adminUid, platform, expiresAt: Timestamp.fromMillis(Date.now() + STATE_LIFETIME_MS) });
  if (platform === "tiktok") return tiktokSignInUrl(state, config);
  const url = new URL(platform === "instagram" ? "https://www.instagram.com/oauth/authorize" : `https://www.facebook.com/${config.version}/dialog/oauth`);
  for (const [key, value] of Object.entries({ client_id: config.appId[platform], redirect_uri: config.redirectUri, response_type: "code", scope: SCOPES[platform], state })) url.searchParams.set(key, value);
  return url.toString();
}

const query = (values: Record<string, string>): string => new URLSearchParams(values).toString();
const seconds = (value: unknown): Timestamp | null => (Number(value) > 0 ? Timestamp.fromMillis(Date.now() + Number(value) * 1000) : null);

async function instagramAccount(code: string, config: SocialConfig, request: GraphFetch) {
  const short = await graphJson(request, "https://api.instagram.com/oauth/access_token", {
    method: "POST",
    body: new URLSearchParams({ client_id: config.appId.instagram, client_secret: config.appSecret.instagram, grant_type: "authorization_code", redirect_uri: config.redirectUri, code }),
  });
  const first = (Array.isArray(short.data) ? short.data[0] : short) as Record<string, unknown>;
  const long = await graphJson(request, `https://graph.instagram.com/access_token?${query({ grant_type: "ig_exchange_token", client_secret: config.appSecret.instagram, access_token: String(first.access_token) })}`);
  const token = String(long.access_token);
  const me = await graphJson(request, `${graphHost("instagram")}/${config.version}/me?fields=user_id,username`, { headers: { authorization: `Bearer ${token}` } });
  return { token, accountId: String(me.user_id ?? me.id), username: String(me.username ?? "") || null, expiresAt: seconds(long.expires_in) };
}

async function facebookAccount(code: string, config: SocialConfig, request: GraphFetch) {
  const exchange = (values: Record<string, string>) => graphJson(request, `https://graph.facebook.com/${config.version}/oauth/access_token?${query({ client_id: config.appId.facebook, client_secret: config.appSecret.facebook, ...values })}`);
  const short = await exchange({ redirect_uri: config.redirectUri, code });
  const long = await exchange({ grant_type: "fb_exchange_token", fb_exchange_token: String(short.access_token) });
  const pages = await graphJson(request, `https://graph.facebook.com/${config.version}/me/accounts?fields=id,username,access_token`, { headers: { authorization: `Bearer ${String(long.access_token)}` } });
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

/** Instagram tokens last 60 days. This renews one well before it ends. */
export async function refreshInstagramToken(config: SocialConfig, request: GraphFetch = fetch): Promise<boolean> {
  const account = await readAccount("instagram");
  if (!account?.tokenExpiresAt || account.tokenExpiresAt.toMillis() - Date.now() > 30 * 24 * 3_600_000) return false;
  const context = `instagram:${account.accountId}`;
  const token = openToken(account.sealedToken, config.tokenKey, context);
  const next = await graphJson(request, `https://graph.instagram.com/refresh_access_token?${query({ grant_type: "ig_refresh_token", access_token: token })}`);
  await accountRef("instagram").update({ sealedToken: sealToken(String(next.access_token), config.tokenKey, context), tokenExpiresAt: seconds(next.expires_in), updatedAt: Timestamp.now() });
  return true;
}

/** Keeps both sign-ins alive when nobody has written for a while. Does nothing for a token that is still good. */
export async function refreshConnections(config: SocialConfig, request: GraphFetch = fetch): Promise<void> {
  const tiktok = platformEnabled("tiktok") ? await readAccount("tiktok") : null;
  const results = await Promise.allSettled([
    platformEnabled("instagram") ? refreshInstagramToken(config, request) : null,
    tiktok ? tiktokToken(tiktok, { config, request }) : null,
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}
