import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { metaEnabled, parseCommands, socialSecrets } from "./config";
import { contentFromMessage, decideAction, parseMetaEvents, type SocialEvent } from "./events";
import { requestIdFor } from "./process";
import { confirmationText } from "./replies";
import { openToken, safeEqual, sealToken, verifySignature } from "./tokens";

const COMMANDS = ["SAVE", "WATCHMARKS"];
const event = (extra: Partial<SocialEvent>): SocialEvent => ({
  platform: "instagram", accountId: "acct", kind: "comment", eventId: "comment:1", senderId: "u1", senderName: "ann",
  text: "", attachments: [], mediaId: "m1", commentId: "1", permalink: null, ...extra,
});

describe("webhook signature", () => {
  const sign = (body: string, secret = "s3cret") => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  it("accepts only the exact body signed with a known secret", () => {
    const body = Buffer.from("{\"a\":1}");
    expect(verifySignature(body, sign("{\"a\":1}"), ["other", "s3cret"])).toBe(true);
    expect(verifySignature(Buffer.from("{\"a\":2}"), sign("{\"a\":1}"), ["s3cret"])).toBe(false);
    expect(verifySignature(body, sign("{\"a\":1}", "wrong"), ["s3cret"])).toBe(false);
    expect(verifySignature(body, undefined, ["s3cret"])).toBe(false);
    expect(verifySignature(body, "sha256=", ["s3cret"])).toBe(false);
  });
  it("never accepts anything when no secret is configured", () => {
    expect(verifySignature(Buffer.from("x"), sign("x", ""), ["", ""])).toBe(false);
    expect(safeEqual("", "")).toBe(false);
  });
  it("accepts the escaped-unicode form that Meta signs", () => {
    expect(verifySignature(Buffer.from("{\"t\":\"äöå\"}"), sign("{\"t\":\"\\u00e4\\u00f6\\u00e5\"}"), ["s3cret"])).toBe(true);
  });
});

describe("token storage", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  it("round-trips, hides the token, and is bound to one account", () => {
    const sealed = sealToken("IGtoken", key, "instagram:1");
    expect(sealed).not.toContain("IGtoken");
    expect(openToken(sealed, key, "instagram:1")).toBe("IGtoken");
    expect(() => openToken(sealed, key, "instagram:2")).toThrow();
    expect(() => openToken(sealed, Buffer.alloc(32, 8).toString("base64"), "instagram:1")).toThrow();
    expect(() => sealToken("x", "short", "a")).toThrow();
  });
});

describe("reading events", () => {
  it("reads messages, comments and mentions, and drops echoes, own and unknown events", () => {
    const events = parseMetaEvents({ object: "instagram", entry: [{ id: "acct",
      messaging: [
        { sender: { id: "u1" }, message: { mid: "a", text: "hi" } },
        { sender: { id: "acct" }, message: { mid: "b", text: "echo", is_echo: true } },
        { sender: { id: "u1" }, read: { mid: "a" } },
      ],
      changes: [
        { field: "comments", value: { id: "c1", from: { id: "u1", username: "ann" }, text: "SAVE", media: { id: "m1" } } },
        { field: "comments", value: { id: "c2", from: { id: "acct" }, text: "SAVE", media: { id: "m1" } } },
        { field: "mentions", value: { media_id: "m2", comment_id: "c3" } },
        { field: "story_insights", value: {} },
      ] }] });
    expect(events.map((item) => [item.kind, item.eventId, item.senderId])).toEqual([["dm", "dm:a", "u1"], ["comment", "comment:c1", "u1"], ["mention", "comment:c3", null]]);
    expect(parseMetaEvents({ object: "user", entry: [{ id: "x" }] })).toEqual([]);
    expect(parseMetaEvents("nonsense")).toEqual([]);
  });
  it("reads the Instagram Login shape, with the change in the entry itself", () => {
    const [comment] = parseMetaEvents([{ object: "instagram", entry: [{ id: "acct", time: 1, field: "comments", value: { id: "c1", from: { id: "u1", username: "ann" }, text: "@wm", media: { id: "m1" } } }] }]);
    expect(comment).toMatchObject({ kind: "comment", senderId: "u1", mediaId: "m1" });
  });
  it("reads Facebook Page comments and mentions", () => {
    const events = parseMetaEvents({ object: "page", entry: [{ id: "page", changes: [
      { field: "feed", value: { item: "comment", verb: "add", comment_id: "c", post_id: "p", from: { id: "u" }, message: "save", post: { permalink_url: "https://facebook.com/p" } } },
      { field: "feed", value: { item: "comment", verb: "remove", comment_id: "c" } },
      { field: "mention", value: { item: "post", verb: "add", post_id: "p2", sender_id: "u", message: "@page" } },
    ] }] });
    expect(events.map((item) => item.eventId)).toEqual(["comment:c", "mention:p2"]);
    expect(events[0].permalink).toBe("https://facebook.com/p");
  });
});

describe("deciding what to save", () => {
  it.each([
    ["SAVE", "save"], ["save!", "save"], ["@watchmarks.app please", "save"], ["Watchmarks 🔥", "save"],
    ["save me a seat for this one", "ignore"], ["I love this", "ignore"], ["saved!", "ignore"], ["@watchmarks.apps hi", "ignore"], ["", "ignore"],
  ])("comment %j -> %s", (text, type) => {
    expect(decideAction(event({ text }), COMMANDS, "watchmarks.app").type).toBe(type);
  });
  it.each([
    ["https://www.instagram.com/reel/A1/", "save"], ["SAVE Inception 2010", "save"], ["thanks!", "ignore"], ["save", "ignore"],
    ["link ABCD2345", "link"], ["UNLINK", "unlink"], ["help", "help"], ["can you help me", "ignore"],
  ])("message %j -> %s", (text, type) => {
    expect(decideAction(event({ kind: "dm", text }), COMMANDS, null).type).toBe(type);
  });
  it("accepts a shared post or a screenshot but not a voice note", () => {
    const share = (type: string) => event({ kind: "dm", attachments: [{ type, url: "https://lookaside.fbsbx.com/x", title: null }] });
    expect(decideAction(share("ig_reel"), COMMANDS, null).type).toBe("save");
    expect(decideAction(share("image"), COMMANDS, null).type).toBe("save");
    expect(decideAction(share("audio"), COMMANDS, null).type).toBe("ignore");
  });
  it("uses configured commands", () => {
    expect(parseCommands(" keep, KEEP ,x,later!")).toEqual(["KEEP"]);
    expect(parseCommands("")).toEqual(COMMANDS);
    expect(decideAction(event({ text: "keep" }), ["KEEP"], null).type).toBe("save");
  });
});

describe("shared content", () => {
  it("keeps a caption but never presents Meta's temporary file address as the link", () => {
    expect(contentFromMessage(event({ kind: "dm", attachments: [{ type: "ig_reel", url: "https://lookaside.fbsbx.com/ig?x=1", title: "Watch Arrival (2016)" }] }), COMMANDS))
      .toEqual({ text: "Watch Arrival (2016)", title: "Watch Arrival (2016)", media: { key: "comment:1", url: "https://lookaside.fbsbx.com/ig?x=1" } });
    // Without a caption, the post itself is looked at.
    expect(contentFromMessage(event({ kind: "dm", attachments: [{ type: "ig_post", url: "https://lookaside.fbsbx.com/ig", title: null, mediaId: "p1" }] }), COMMANDS))
      .toEqual({ media: { key: "p1", url: "https://lookaside.fbsbx.com/ig" } });
    expect(contentFromMessage(event({ kind: "dm", attachments: [{ type: "ig_post", url: "http://insecure.example/x", title: null }] }), COMMANDS)).toBeNull();
  });
  it("reads the link and removes the command", () => {
    expect(contentFromMessage(event({ kind: "dm", text: "SAVE: https://youtu.be/abcdefghijk" }), COMMANDS)).toEqual({ url: "https://youtu.be/abcdefghijk", text: "https://youtu.be/abcdefghijk" });
    expect(contentFromMessage(event({ kind: "dm", text: "save Inception (2010)" }), COMMANDS)).toEqual({ text: "Inception (2010)" });
  });
  it("gives a repeated event the same request id", () => {
    const id = requestIdFor({ platform: "instagram", eventId: "dm:1" });
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(requestIdFor({ platform: "instagram", eventId: "dm:1" })).toBe(id);
    expect(requestIdFor({ platform: "facebook", eventId: "dm:1" })).not.toBe(id);
  });
});

it("is off by default and declares no secrets, so it can't block a deployment", () => {
  expect(metaEnabled).toBe(false);
  expect(socialSecrets).toEqual([]);
  expect(confirmationText({ status: "duplicate", captureId: "c", bookmarkId: "b" }, "https://app")).toContain("https://app/b/b");
});
