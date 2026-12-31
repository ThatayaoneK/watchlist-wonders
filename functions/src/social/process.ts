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

let onStored: ((refs: DocumentReference[]) => void) | null = null;

/** Firebase starts the work through a database event. Another host sets its own starter here. */
export function setEventStarter(start: (refs: DocumentReference[]) => void): void {
  onStored = start;
}

/** Stores events quickly so the platform gets its answer in time. A repeated delivery is dropped here. */
export async function storeEvents(events: SocialEvent[]): Promise<number> {
  const db = getFirestore();
  const stored = await Promise.all(events.map(async (event) => {
    const ref = db.doc(`socialEvents/${requestIdFor(event)}`);
    try {
      await ref.create({ event, status: "received", createdAt: Timestamp.now(), expireAt: Timestamp.fromMillis(Date.now() + EVENT_LIFETIME_MS) });
      return ref;
    } catch (error) {
      if ((error as { code?: number }).code === 6) return null;
      throw error;
    }
  }));
  const created = stored.filter((ref) => ref !== null);
  if (created.length) onStored?.(created);
  return created.length;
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
      const found = await get(`${account.accountId}?fields=mentioned_media.media_id(${id})%7Bcaption,username,media_type,media_url%7D`);
      post = (found?.mentioned_media as Record<string, unknown> | undefined) ?? post;
    }
  } else if (event.mediaId) {
    post = await get(`${encodeURIComponent(event.mediaId)}?fields=permalink_url,message`);
  }
  const url = string(post?.permalink) ?? string(post?.permalink_url) ?? event.permalink;
  const caption = (string(post?.caption) ?? string(post?.message))?.slice(0, 10_000);
  const mediaUrl = !url && string(post?.media_url)?.startsWith("https://") ? string(post?.media_url) : null;
  if (!url && !caption && !mediaUrl) return null;
  return { ...(url ? { url } : {}), ...(caption ? { text: caption } : {}), ...(mediaUrl && event.mediaId ? { media: { key: event.mediaId, url: mediaUrl } } : {}) };
}

const surfaceFor = (event: SocialEvent): SocialCaptureSurface => (event.platform === "tiktok" ? "tiktok_dm" : `${event.platform}_${event.kind}`);

export async function handleSocialEvent(event: SocialEvent, deps: { request?: GraphFetch; config?: SocialConfig } = {}): Promise<SocialOutcome> {
  const config = deps.config ?? socialConfig();
  const account = await readAccount(event.platform);
  if (!account || account.accountId !== event.accountId) return "no_account";
  const action = decideAction(event, config.commands, account.username);
  if (action.type === "ignore") return "ignored";
  if (!event.senderId && event.commentId) {
    // A mention names the comment but not its writer. Without one, nothing can be saved for anybody.
    const writer = await asAccount(account, `${encodeURIComponent(event.commentId)}?fields=from`, {}, { request: deps.request, config }).catch(() => null);
    event = { ...event, senderId: string((writer?.from as { id?: unknown } | undefined)?.id) };
  }
  if (!event.senderId) return "no_sender";
  const origin: CaptureOrigin = { platform: event.platform, accountId: account.accountId, senderId: event.senderId, ...(event.commentId ? { commentId: event.commentId } : {}), ...(event.conversationId ? { conversationId: event.conversationId } : {}) };
  const reply = (text: string) => sendSocialReply(origin, text, deps.request, config);
  const settings = `${resolveAppUrl()}/settings`;

  if (action.type === "help") {
    await reply(`Share a post, send a link or send a screenshot here and I will save it to your Watchmarks library. Connect your account first at ${settings}. Send UNLINK to disconnect.`);
    return "help";
  }
  if (action.type === "link") {
    const profile = event.platform === "instagram"
      ? await asAccount(account, `${encodeURIComponent(event.senderId)}?fields=username`, {}, { request: deps.request, config }).catch(() => null) : null;
    const uid = await redeemLinkCode(event.platform, action.code, event.senderId, string(profile?.username) ?? (event.platform === "tiktok" ? event.senderName : null));
    await reply(uid ? "Connected. Share a post, send a link or send a screenshot here and it will be saved to your Watchmarks library." : `That code is wrong or has expired. Get a new one at ${settings}.`);
    return uid ? "linked" : "bad_code";
  }
  const uid = await findLinkedUser(event.platform, event.senderId);
  if (!uid) {
    // Only people who asked for a save get here, so ordinary comments never get a message.
    await reply(`Connect your Watchmarks account first, at ${settings}. Then share the post here again.`);
    return "not_linked";
  }
  if (action.type === "unlink") {
    await unlinkUser(uid, event.platform);
    await reply("Disconnected. Nothing you saved was removed.");
    return "unlinked";
  }
  const content = event.kind === "dm" ? contentFromMessage(event, config.commands) : await contentFromPost(event, account, { request: deps.request, config });
  if (content && !content.url && event.kind === "dm" && event.platform === "instagram") {
    // Meta gives the number of a shared post. Its link is only given out for some of them.
    const id = event.attachments.find((item) => item.mediaId)?.mediaId;
    const post = id ? await asAccount(account, `${encodeURIComponent(id)}?fields=permalink`, {}, { request: deps.request, config }).catch(() => null) : null;
    const permalink = string(post?.permalink);
    if (permalink) { content.url = permalink; delete content.media; }
  }
  if (!content) {
    await reply("I could not read that post. Copy its link and send it here, or share it straight to the Watchmarks app.");
    return "no_content";
  }
  await enqueueCapture(uid, {
    requestId: requestIdFor(event), url: content.url, sharedText: content.text, sharedTitle: content.title,
    surface: surfaceFor(event), clientCapturedAt: new Date().toISOString(),
  }, { ...origin, ...(content.media ? { media: content.media } : {}) });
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
