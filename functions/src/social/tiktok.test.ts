import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { contentFromMessage, decideAction } from "./events";
import { parseTikTokEvent, verifyTikTokSignature } from "./tiktok";

const COMMANDS = ["SAVE"];
const NOW = 1_800_000_000_000;
const body = (content: object, extra: object = {}) => ({
  client_key: "app", event: "im_receive_msg", create_time: 1, user_openid: "biz",
  content: JSON.stringify({ message_id: "m1", conversation_id: "c1", from: "ann", from_user: { id: "u1" }, to_user: { id: "biz" }, timestamp: 1, ...content }), ...extra,
});

describe("TikTok signature", () => {
  const raw = Buffer.from("{\"a\":1}");
  const header = (seconds: number, secret = "s3cret") => `t=${seconds},s=${createHmac("sha256", secret).update(`${seconds}.${raw}`).digest("hex")}`;
  it("accepts only a fresh signature over the exact body", () => {
    expect(verifyTikTokSignature(raw, header(NOW / 1000), "s3cret", NOW)).toBe(true);
    expect(verifyTikTokSignature(Buffer.from("{\"a\":2}"), header(NOW / 1000), "s3cret", NOW)).toBe(false);
    expect(verifyTikTokSignature(raw, header(NOW / 1000, "wrong"), "s3cret", NOW)).toBe(false);
    expect(verifyTikTokSignature(raw, header(NOW / 1000 - 301), "s3cret", NOW)).toBe(false);
    expect(verifyTikTokSignature(raw, header(NOW / 1000, ""), "", NOW)).toBe(false);
    for (const bad of [undefined, "", "t=,s=", "s=abc", "t=1"]) expect(verifyTikTokSignature(raw, bad, "s3cret", NOW)).toBe(false);
  });
});

describe("TikTok messages", () => {
  it("turns a shared video into the link of the video", () => {
    const event = parseTikTokEvent(body({ type: "share_post", share_post: { embed_url: "https://www.tiktok.com/player/v1/7300000000000000001?x=1" } }))!;
    expect(event).toMatchObject({ platform: "tiktok", accountId: "biz", senderId: "u1", senderName: "ann", conversationId: "c1", eventId: "dm:m1" });
    expect(decideAction(event, COMMANDS, "wm").type).toBe("save");
    expect(contentFromMessage(event, COMMANDS)).toEqual({ url: "https://www.tiktok.com/@_/video/7300000000000000001" });
  });
  it("reads text and pictures", () => {
    const words = parseTikTokEvent(body({ type: "text", text: { body: "LINK ABCD2345" } }))!;
    expect(decideAction(words, COMMANDS, null)).toEqual({ type: "link", code: "ABCD2345" });
    const picture = parseTikTokEvent(body({ type: "image", image: { media_id: "img" } }))!;
    expect(decideAction(picture, COMMANDS, null).type).toBe("save");
    expect(contentFromMessage(picture, COMMANDS)).toEqual({ media: { key: "img", id: "img", messageId: "m1" } });
  });
  it("drops everything else", () => {
    expect(parseTikTokEvent(body({}, { event: "im_send_msg" }))).toBeNull();
    expect(parseTikTokEvent(body({ from_user: { id: "biz" } }))).toBeNull();
    expect(parseTikTokEvent(body({}, { content: "not json" }))).toBeNull();
    expect(parseTikTokEvent("nonsense")).toBeNull();
    const sticker = parseTikTokEvent(body({ type: "sticker", sticker: { url: "https://x" } }))!;
    expect(decideAction(sticker, COMMANDS, null).type).toBe("ignore");
  });
});
