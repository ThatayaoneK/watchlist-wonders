import { createHash } from "node:crypto";
import { getFirestore, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import type { SocialCaptureSurface } from "@watchmarks/shared";
import { enqueueCapture, type CaptureOrigin } from "../capture/enqueue";
import { resolveAppUrl } from "../config";
import { socialConfig, type SocialConfig } from "./config";
import { contentFromMessage, decideAction, type SharedContent, type SocialEvent } from "./events";
import { asAccount, readAccount, type GraphFetch, type SocialAccount } from "./graph";
import { findLinkedUser, redeemLinkCode, unlinkUser } from "./link";
import { sendSocialReply } from "./replies";

export type SocialOutcome = "queued" | "linked" | "bad_code" | "unlinked" | "help" | "ignored" | "not_linked" | "no_sender" | "no_content" | "no_account";

const EVENT_LIFETIME_MS = 30 * 24 * 3_600_000;

/** The same event always becomes the same request, however often Meta delivers it. */
export function requestIdFor(event: Pick<SocialEvent, "platform" | "eventId">): string {
  const hex = createHash("sha256").update(`${event.platform}:${event.eventId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Stores events quickly so Meta gets its answer in time. A repeated delivery is dropped here. */
export async function storeEvents(events: SocialEvent[]): Promise<number> {
  const db = getFirestore();
  const stored = await Promise.all(events.map(async (event) => {
    try {
      await db.doc(`socialEvents/${requestIdFor(event)}`).create({ event, status: "received", createdAt: Timestamp.now(), expireAt: Timestamp.fromMillis(Date.now() + EVENT_LIFETIME_MS) });
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === 6) return false;
      throw error;
    }
  }));
  return stored.filter(Boolean).length;
}

const string = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Looks up the post behind a comment or mention, using only official endpoints. */
async function contentFromPost(event: SocialEvent, account: SocialAccount, deps: { request?: GraphFetch; config: SocialConfig }): Promise<SharedContent | null> {
  const get = async (path: string) => asAccount(account, path, {}, deps).catch(() => null);
  let post: Record<string, unknown> | null = null;
  if (event.mediaId && event.platform === "instagram") {
    const id = encodeURIComponent(event.mediaId);
    post = await get(`${id}?fields=permalink,caption,username`);
    if (!string(post?.permalink)) {
      // Someone else's post: Meta gives its caption but no link.
      const found = await get(`${account.accountId}?fields=mentioned_media.media_id(${id})%7Bcaption,username%7D`);
      post = (found?.mentioned_media as Record<string, unknown> | undefined) ?? post;
    }
  } else if (event.mediaId) {
    post = await get(`${encodeURIComponent(event.mediaId)}?fields=permalink_url,message`);
  }
  const url = string(post?.permalink) ?? string(post?.permalink_url) ?? event.permalink;
  const caption = (string(post?.caption) ?? string(post?.message))?.slice(0, 10_000);
  if (!url && !caption) return null;
  return { ...(url ? { url } : {}), ...(caption ? { text: caption } : {}) };
}

const surfaceFor = (event: SocialEvent): SocialCaptureSurface => `${event.platform}_${event.kind}`;

export async function handleSocialEvent(event: SocialEvent, deps: { request?: GraphFetch; config?: SocialConfig } = {}): Promise<SocialOutcome> {
  const config = deps.config ?? socialConfig();
  const account = await readAccount(event.platform);
  if (!account || account.accountId !== event.accountId) return "no_account";
  const action = decideAction(event, config.commands, account.username);
  if (action.type === "ignore") return "ignored";
  if (!event.senderId) return "no_sender";
  const origin: CaptureOrigin = { platform: event.platform, accountId: account.accountId, senderId: event.senderId, ...(event.commentId ? { commentId: event.commentId } : {}) };
  const reply = (text: string) => sendSocialReply(origin, text, deps.request, config);
  const settings = `${resolveAppUrl()}/settings`;

  if (action.type === "help") {
    await reply(`Send me a link or share a post here and I will save it to your Watchmarks library. Connect your account first at ${settings}. Send UNLINK to disconnect.`);
    return "help";
  }
  if (action.type === "link") {
    const profile = event.platform === "instagram"
      ? await asAccount(account, `${encodeURIComponent(event.senderId)}?fields=username`, {}, { request: deps.request, config }).catch(() => null) : null;
    const uid = await redeemLinkCode(event.platform, action.code, event.senderId, string(profile?.username));
    await reply(uid ? "Connected. Share a post or send a link here and it will be saved to your Watchmarks library." : `That code is wrong or has expired. Get a new one at ${settings}.`);
    return uid ? "linked" : "bad_code";
  }
  const uid = await findLinkedUser(event.platform, event.senderId);
  if (!uid) {
    // Only answer people who wrote to Watchmarks directly. Strangers' comments get no message.
    if (event.kind === "dm") await reply(`Connect your Watchmarks account first, at ${settings}.`);
    return "not_linked";
  }
  if (action.type === "unlink") {
    await unlinkUser(uid, event.platform);
    await reply("Disconnected. Nothing you saved was removed.");
    return "unlinked";
  }
  const content = event.kind === "dm" ? contentFromMessage(event, config.commands) : await contentFromPost(event, account, { request: deps.request, config });
  if (!content) {
    await reply("I could not read that post. Copy its link and send it here, or share it straight to the Watchmarks app.");
    return "no_content";
  }
  await enqueueCapture(uid, {
    requestId: requestIdFor(event), url: content.url, sharedText: content.text, sharedTitle: content.title,
    surface: surfaceFor(event), clientCapturedAt: new Date().toISOString(),
  }, origin);
  return "queued";
}

/** Runs one stored event and then forgets what the person wrote. */
export async function processStoredEvent(ref: DocumentReference, deps: { request?: GraphFetch; config?: SocialConfig } = {}): Promise<SocialOutcome | null> {
  const snapshot = await ref.get();
  if (snapshot.get("status") !== "received") return null;
  const outcome = await handleSocialEvent(snapshot.get("event") as SocialEvent, deps);
  await ref.set({ status: outcome, createdAt: snapshot.get("createdAt"), processedAt: Timestamp.now(), expireAt: snapshot.get("expireAt") });
  return outcome;
}
