import { createHmac } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { MAX_POST_BYTES, POST_TYPES } from "../extraction/recognise";
import type { Picture } from "../extraction/recognise";
import { socialConfig, type SocialConfig } from "./config";
import type { SocialEvent } from "./events";
import { accountRef, GraphError, readAccount, type GraphFetch, type SocialAccount } from "./graph";
import { openToken, safeEqual, sealToken } from "./tokens";

/**
 * TikTok's Business Messaging API. It delivers direct messages sent to one connected
 * TikTok Business account. TikTok has no event for a comment on somebody else's video.
 */
const API = "https://business-api.tiktok.com/open_api/v1.3";
const SCOPES = ["user.info.basic", "user.info.username", "user.account.type", "message.list.read", "message.list.send", "message.list.manage"];
const SIGNATURE_LIFETIME_S = 300;

type Json = Record<string, unknown>;
interface Deps { request?: GraphFetch; config?: SocialConfig }
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const text = (value: unknown, max: number): string | null =>
  (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : typeof value === "number" ? String(value) : null);
const context = (accountId: string) => `tiktok:${accountId}`;
const expiry = (seconds: unknown): Timestamp => Timestamp.fromMillis(Date.now() + (Number(seconds) || 0) * 1000);

/** The header is "t=<seconds>,s=<hmac of `t.body`>". An old signature is refused, so a copied request can't be replayed later. */
export function verifyTikTokSignature(rawBody: Buffer, header: string | undefined, secret: string, now = Date.now()): boolean {
  const parts = Object.fromEntries((header ?? "").split(",").map((part) => part.trim().split("=", 2)));
  if (!secret || !/^\d+$/.test(parts.t ?? "") || !parts.s || Math.abs(now / 1000 - Number(parts.t)) > SIGNATURE_LIFETIME_S) return false;
  return safeEqual(createHmac("sha256", secret).update(`${parts.t}.`).update(rawBody).digest("hex"), parts.s);
}

/** Reads a verified webhook body. Only messages from a person count; read receipts and our own replies are dropped. */
export function parseTikTokEvent(body: unknown): SocialEvent | null {
  const root = record(body);
  if (root.event !== "im_receive_msg") return null;
  let content: Json;
  try { content = record(typeof root.content === "string" ? JSON.parse(root.content) : root.content); } catch { return null; }
  const accountId = text(root.user_openid, 200);
  const senderId = text(record(content.from_user).id, 200);
  const messageId = text(content.message_id, 500);
  const conversationId = text(content.conversation_id, 500);
  if (!accountId || !senderId || senderId === accountId || !messageId || !conversationId) return null;
  const post = record(content.share_post);
  // The embed address is a player, not the post, but it holds the post's number.
  const postId = text(post.item_id, 40)?.match(/^\d{8,25}$/)?.[0] ?? text(post.embed_url, 2048)?.match(/\/(\d{8,25})(?:[/?#]|$)/)?.[1];
  const imageId = content.type === "image" ? text(record(content.image).media_id, 500) : null;
  return {
    platform: "tiktok", accountId, kind: "dm", eventId: `dm:${messageId}`, senderId, senderName: text(content.from, 100),
    text: text(record(content.text).body, 6000) ?? "",
    attachments: postId ? [{ type: "share", url: `https://www.tiktok.com/@_/video/${postId}`, title: null, mediaId: null }]
      : imageId ? [{ type: "image", url: null, title: null, mediaId: imageId }] : [],
    mediaId: null, commentId: null, permalink: null, conversationId, messageId,
  };
}

/** TikTok answers 200 for failures too; only code 0 is a success. */
async function tiktokJson(request: GraphFetch, path: string, options: { body?: unknown; token?: string } = {}): Promise<Json> {
  const response = await request(`${API}${path}`, {
    method: options.body ? "POST" : "GET",
    headers: { accept: "application/json", ...(options.body ? { "content-type": "application/json" } : {}), ...(options.token ? { "access-token": options.token } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(8000), redirect: "error",
  });
  const body = record(await response.json().catch(() => null));
  if (!response.ok || body.code !== 0) throw new GraphError(response.status, Number(body.code) || null);
  return record(body.data);
}

export function tiktokSignInUrl(state: string, config: SocialConfig): string {
  const url = new URL("https://www.tiktok.com/v2/auth/authorize");
  for (const [key, value] of Object.entries({ client_key: config.appId.tiktok, response_type: "code", scope: SCOPES.join(","), redirect_uri: config.redirectUri, state })) url.searchParams.set(key, value);
  return url.toString();
}

function sealedTokens(accountId: string, data: Json, config: SocialConfig) {
  if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string") throw new Error("TikTok gave no token.");
  return {
    sealedToken: sealToken(data.access_token, config.tokenKey, context(accountId)), tokenExpiresAt: expiry(data.expires_in),
    sealedRefreshToken: sealToken(data.refresh_token, config.tokenKey, context(accountId)), updatedAt: Timestamp.now(),
  };
}

/** Finishes the operator's sign-in and tells TikTok where to deliver messages. */
export async function tiktokAccount(code: string, config: SocialConfig, request: GraphFetch): Promise<SocialAccount> {
  const app = { client_id: config.appId.tiktok, client_secret: config.appSecret.tiktok };
  const data = await tiktokJson(request, "/tt_user/oauth2/token/", { body: { ...app, grant_type: "authorization_code", auth_code: code, redirect_uri: config.redirectUri } });
  const accountId = text(data.open_id, 200);
  const granted = String(data.scope ?? "").split(",");
  if (!accountId || !["message.list.read", "message.list.send"].every((scope) => granted.includes(scope))) throw new Error("TikTok messages were not allowed.");
  const tokens = sealedTokens(accountId, data, config);
  const fields = new URLSearchParams({ business_id: accountId, fields: JSON.stringify(["username"]) });
  const profile = await tiktokJson(request, `/business/get/?${fields}`, { token: String(data.access_token) });
  await tiktokJson(request, "/business/webhook/update/", {
    body: { app_id: app.client_id, secret: app.client_secret, event_type: "DIRECT_MESSAGE", callback_url: new URL("tiktokWebhook", config.redirectUri).toString() },
  });
  return { platform: "tiktok", accountId, username: text(profile.username, 100), ...tokens };
}

/** Access tokens last a day, so one is renewed when it is needed. TikTok replaces the refresh token each time. */
export async function tiktokToken(account: SocialAccount, { request = fetch, config = socialConfig() }: Deps = {}): Promise<string> {
  const open = (sealed: string) => openToken(sealed, config.tokenKey, context(account.accountId));
  const valid = (value: SocialAccount) => (value.tokenExpiresAt?.toMillis() ?? 0) - Date.now() > 5 * 60_000;
  if (valid(account) || !account.sealedRefreshToken) return open(account.sealedToken);
  try {
    const data = await tiktokJson(request, "/tt_user/oauth2/refresh_token/", {
      body: { client_id: config.appId.tiktok, client_secret: config.appSecret.tiktok, grant_type: "refresh_token", refresh_token: open(account.sealedRefreshToken) },
    });
    await accountRef("tiktok").update(sealedTokens(account.accountId, data, config));
    return String(data.access_token);
  } catch (error) {
    // Another message may have renewed it a moment earlier.
    const current = await readAccount("tiktok");
    if (current?.accountId === account.accountId && valid(current)) return open(current.sealedToken);
    throw error;
  }
}

export async function sendTikTokMessage(account: SocialAccount, conversationId: string, message: string, deps: Deps = {}): Promise<void> {
  await tiktokJson(deps.request ?? fetch, "/business/message/send/", {
    token: await tiktokToken(account, deps),
    body: { business_id: account.accountId, recipient_type: "CONVERSATION", recipient: conversationId, message_type: "TEXT", text: { body: message } },
  });
}

/** Downloads a picture someone sent. TikTok gives an address for it only to the connected account. */
export async function loadTikTokPicture(account: SocialAccount, picture: { id: string; conversationId: string; messageId: string }, deps: Deps = {}): Promise<Picture | null> {
  const request = deps.request ?? fetch;
  const token = await tiktokToken(account, deps);
  const data = await tiktokJson(request, "/business/message/media/download/", {
    token, body: { business_id: account.accountId, conversation_id: picture.conversationId, message_id: picture.messageId, media_id: picture.id, media_type: "IMAGE" },
  });
  const url = text(data.download_url, 4000);
  if (!url || new URL(url).protocol !== "https:") return null;
  const response = await request(url, { headers: { "x-user": token }, signal: AbortSignal.timeout(10_000), redirect: "error" });
  const mimeType = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
  if (!response.ok || !POST_TYPES.has(mimeType) || Number(response.headers.get("content-length") ?? 0) > MAX_POST_BYTES) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length > MAX_POST_BYTES ? null : { mimeType, data: bytes.toString("base64") };
}
