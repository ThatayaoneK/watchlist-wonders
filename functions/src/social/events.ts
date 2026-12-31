import { detectSourcePlatform, extractSharedUrl, type SocialPlatform } from "@watchmarks/shared";
import type { CaptureMedia } from "../capture/enqueue";

export interface SocialEvent {
  platform: SocialPlatform;
  /** The connected Watchmarks account that received the event. */
  accountId: string;
  kind: "dm" | "comment" | "mention";
  eventId: string;
  senderId: string | null;
  senderName: string | null;
  text: string;
  attachments: Array<{ type: string; url: string | null; title: string | null; mediaId?: string | null }>;
  mediaId: string | null;
  commentId: string | null;
  permalink: string | null;
  /** TikTok answers a conversation, not a person. */
  conversationId?: string;
  messageId?: string;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown, max = 10_000): string | null =>
  (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : typeof value === "number" ? String(value) : null);

function parseMessage(platform: SocialPlatform, accountId: string, item: Json): SocialEvent | null {
  const message = record(item.message);
  const senderId = text(record(item.sender).id, 100);
  const eventId = text(message.mid, 500);
  // Echoes are messages Watchmarks itself sent.
  if (!eventId || !senderId || senderId === accountId || message.is_echo || message.is_deleted || message.is_unsupported) return null;
  return {
    platform, accountId, kind: "dm", eventId: `dm:${eventId}`, senderId, senderName: null, text: text(message.text) ?? "",
    attachments: list(message.attachments).slice(0, 10).map((attachment) => ({
      type: text(attachment.type, 40) ?? "unknown",
      url: text(record(attachment.payload).url, 4000),
      title: text(record(attachment.payload).title, 2000) ?? text(attachment.title, 2000),
      mediaId: text(record(attachment.payload).ig_post_media_id, 200),
    })),
    mediaId: null, commentId: null, permalink: null,
  };
}

function parseChange(platform: SocialPlatform, accountId: string, change: Json): SocialEvent | null {
  const value = record(change.value);
  const field = text(change.field, 40);
  const from = record(value.from);
  const base = {
    platform, accountId, senderId: text(from.id, 100) ?? text(value.sender_id, 100),
    senderName: text(from.username, 100) ?? text(from.name, 100) ?? text(value.sender_name, 100), attachments: [],
  };
  if (platform === "instagram" && field === "comments") {
    const id = text(value.id, 200);
    return !id ? null : { ...base, kind: "comment", eventId: `comment:${id}`, text: text(value.text) ?? "", mediaId: text(record(value.media).id, 200), commentId: id, permalink: null };
  }
  if (platform === "instagram" && field === "mentions") {
    const commentId = text(value.comment_id, 200);
    const mediaId = text(value.media_id, 200);
    return !mediaId ? null : { ...base, kind: "mention", eventId: commentId ? `comment:${commentId}` : `mention:${mediaId}`, text: text(value.text) ?? "", mediaId, commentId, permalink: null };
  }
  if (platform === "facebook" && field === "feed" && value.item === "comment" && value.verb === "add") {
    const id = text(value.comment_id, 200);
    return !id ? null : { ...base, kind: "comment", eventId: `comment:${id}`, text: text(value.message) ?? "", mediaId: text(value.post_id, 200), commentId: id, permalink: text(record(value.post).permalink_url, 2048) };
  }
  if (platform === "facebook" && field === "mention" && value.verb !== "remove") {
    const commentId = text(value.comment_id, 200);
    const postId = text(value.post_id, 200);
    const id = commentId ?? postId;
    return !id ? null : { ...base, kind: "mention", eventId: commentId ? `comment:${id}` : `mention:${id}`, text: text(value.message) ?? "", mediaId: postId, commentId, permalink: null };
  }
  return null;
}

/** Reads a verified webhook body. Anything unknown is dropped, so new event types can't create saves. */
export function parseMetaEvents(body: unknown): SocialEvent[] {
  // Meta's examples for Instagram Login wrap the body in a list.
  if (Array.isArray(body)) return body.slice(0, 100).flatMap((item) => (Array.isArray(item) ? [] : parseMetaEvents(item)));
  const root = record(body);
  const platform = root.object === "instagram" ? "instagram" : root.object === "page" ? "facebook" : null;
  if (!platform) return [];
  return list(root.entry).slice(0, 100).flatMap((entry) => {
    const accountId = text(entry.id, 100);
    if (!accountId) return [];
    return [
      ...list(entry.messaging).map((item) => parseMessage(platform, accountId, item)),
      // With Instagram Login the change can also stand in the entry itself.
      ...[...list(entry.changes), entry].map((change) => parseChange(platform, accountId, change)),
    ].filter((event): event is SocialEvent => event !== null && event.senderId !== accountId);
  });
}

export type SocialAction =
  | { type: "link"; code: string }
  | { type: "unlink" }
  | { type: "help" }
  | { type: "save" }
  | { type: "ignore" };

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (value: string): string[] => value.replace(/@[\w.]+/g, " ").replace(/[^\p{L}\p{N}_-]+/gu, " ").trim().split(/\s+/).filter(Boolean);

/** Decides from the words alone. Ordinary conversation and comments must never save anything. */
export function decideAction(event: SocialEvent, commands: string[], accountUsername: string | null): SocialAction {
  const said = words(event.text);
  const first = said[0]?.toUpperCase();
  const isCommand = first !== undefined && commands.includes(first);
  if (event.kind === "dm") {
    const code = event.text.match(/^\s*LINK\s+([A-Z0-9]{8})\s*$/i)?.[1];
    if (code) return { type: "link", code: code.toUpperCase() };
    if (said.length === 1 && (first === "UNLINK" || first === "STOP")) return { type: "unlink" };
    if (said.length === 1 && first === "HELP") return { type: "help" };
    const isShare = event.attachments.some((item) => SHARED.test(item.type) && (item.url || item.title || item.mediaId));
    if (extractSharedUrl(null, event.text) || isShare) return { type: "save" };
    return isCommand && said.length > 1 ? { type: "save" } : { type: "ignore" };
  }
  const mentioned = accountUsername !== null && new RegExp(`(?:^|[^\\w.])@${escape(accountUsername)}(?![\\w])`, "i").test(event.text);
  if (event.kind === "mention" || mentioned) return { type: "save" };
  // "Save me a seat" is conversation. A command stands alone or with a word or two.
  return isCommand && said.length <= 2 ? { type: "save" } : { type: "ignore" };
}

/** A picture is a screenshot of a title, as in the app. Voice notes, stickers and own videos are not. */
const SHARED = /^(?:share|ig_post|ig_reel|reel|fallback|post|template|image)$/;

export interface SharedContent { url?: string; text?: string; title?: string; media?: CaptureMedia }


/**
 * Finds what a message shares. Meta often gives only a temporary file address for a
 * shared post; that is not the post's link, so it is only used to look at the post.
 */
export function contentFromMessage(event: SocialEvent, commands: string[]): SharedContent | null {
  const typed = extractSharedUrl(null, event.text);
  const isPostLink = (url: string | null): url is string => url !== null && detectSourcePlatform(url) !== "generic";
  const attached = event.attachments.map((item) => item.url).find(isPostLink);
  const title = event.attachments.map((item) => item.title).find(Boolean) ?? undefined;
  const url = typed ?? attached;
  const command = new RegExp(`^\\s*(?:${commands.map(escape).join("|")})\\b[:,-]?\\s*`, "i");
  const text = [event.text.replace(command, "").trim(), title && title !== event.text ? title : ""].filter(Boolean).join("\n").slice(0, 10_000);
  const shown = event.attachments.find((item) => SHARED.test(item.type) && (item.url ? item.url.startsWith("https://") : event.messageId && item.mediaId));
  const media: CaptureMedia | undefined = !shown || url ? undefined
    : { key: shown.mediaId ?? event.eventId, ...(shown.url ? { url: shown.url } : { id: shown.mediaId!, messageId: event.messageId! }) };
  if (!url && !text && !media) return null;
  return { ...(media ? { media } : {}), ...(url ? { url } : {}), ...(text ? { text } : {}), ...(title ? { title: title.slice(0, 500) } : {}) };
}
