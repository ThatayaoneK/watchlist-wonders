import { createHash, randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCaptureJob } from "../../src/capture/captureBookmark";
import type { Extraction, ExtractionInput } from "../../src/extraction";
import { runDigest } from "../../src/digest";
import { removeCollectionFromBookmarks } from "../../src/library/collections";
import { finishConnection, startConnection } from "../../src/social/connect";
import type { SocialConfig } from "../../src/social/config";
import type { SocialEvent } from "../../src/social/events";
import type { SocialAccount } from "../../src/social/graph";
import { parseTikTokEvent, tiktokToken } from "../../src/social/tiktok";
import { createLinkCode, socialStatus } from "../../src/social/link";
import { handleSocialEvent, processStoredEvent, requestIdFor, storeEvents } from "../../src/social/process";
import { openToken, sealToken } from "../../src/social/tokens";

vi.hoisted(() => { process.env.META_INTEGRATION_ENABLED = "true"; });
if (!getApps().length) initializeApp({ projectId: "demo-watchmarks" });
process.env.APP_URL = "https://app.example";
const db = getFirestore();
const config: SocialConfig = {
  version: "v26.0", appId: { instagram: "meta-app", facebook: "meta-app", tiktok: "tt-app" }, appSecret: { instagram: "igs", facebook: "fbs", tiktok: "tts" },
  instagramConfigId: "conf", verifyToken: "v", tokenKey: Buffer.alloc(32, 1).toString("base64"), redirectUri: "https://cb.example/x", commands: ["SAVE", "WATCHMARKS"],
};
let uid = "";
let sent: Array<{ url: string; body: { recipient: Record<string, string>; message: { text: string } } }> = [];
let media: Record<string, unknown> = {};
const request = vi.fn();
beforeEach(async () => {
  uid = `user-${randomUUID()}`;
  sent = [];
  media = { permalink: "https://www.instagram.com/reel/XYZ/", caption: "Watch Arrival (2016)" };
  request.mockImplementation(async (url: string, init?: RequestInit) => {
    expect(url).not.toContain("the-token");
    if (init?.method === "POST") { sent.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ message_id: "m" }); }
    return Response.json(url.includes("fields=username") && !url.includes("permalink") ? { username: "ann" } : media);
  });
  await db.doc("socialAccounts/instagram").set({
    platform: "instagram", accountId: "acct", username: "watchmarks.app", sealedToken: sealToken("the-token", config.tokenKey, "instagram:acct"),
    tokenExpiresAt: Timestamp.fromMillis(Date.now() + 5 * 24 * 3_600_000), updatedAt: Timestamp.now(),
  });
});
const deps = { config, request: request as unknown as typeof fetch };
const event = (extra: Partial<SocialEvent> = {}): SocialEvent => {
  const id = randomUUID();
  return { platform: "instagram", accountId: "acct", kind: "dm", eventId: `dm:${id}`, senderId: "ann-id", senderName: null, text: "", attachments: [], mediaId: null, commentId: null, permalink: null, ...extra };
};
const link = async (senderId: string) => {
  const { message } = await createLinkCode(uid, "instagram");
  return handleSocialEvent(event({ text: message, senderId }), deps);
};
const captures = async () => (await db.collection(`users/${uid}/captures`).get()).docs;

describe("social saves against Firestore", () => {
  it("links with a one-time code, saves a shared link once, and reports the connection", async () => {
    const senderId = randomUUID();
    const { message } = await createLinkCode(uid, "instagram");
    expect(await handleSocialEvent(event({ text: message, senderId }), deps)).toBe("linked");
    expect(await handleSocialEvent(event({ text: message, senderId: randomUUID() }), deps)).toBe("bad_code");
    const save = event({ text: "https://www.tiktok.com/@a/video/123", senderId });
    expect(await storeEvents([save])).toBe(1);
    expect(await storeEvents([save])).toBe(0);
    const ref = db.doc(`socialEvents/${requestIdFor(save)}`);
    expect(await processStoredEvent(ref, deps)).toBe("queued");
    expect(await processStoredEvent(ref, deps)).toBeNull();
    expect((await ref.get()).get("event")).toBeUndefined();
    const [capture, ...others] = await captures();
    expect(others).toHaveLength(0);
    expect(capture.get("surface")).toBe("instagram_dm");
    const job = (await db.collection("captureJobs").where("uid", "==", uid).get()).docs[0];
    expect(job.get("origin")).toMatchObject({ platform: "instagram", senderId });
    expect((await db.doc(`users/${uid}/socialLinks/instagram`).get()).get("username")).toBe("ann");
    expect((await socialStatus(uid)).connections[0]).toMatchObject({ platform: "instagram", available: true, accountUsername: "watchmarks.app", linked: true });
  });

  it("rejects an expired code", async () => {
    const { code } = await createLinkCode(uid, "instagram");
    const codes = await db.collection("socialLinkCodes").where("uid", "==", uid).get();
    await codes.docs[0].ref.update({ expiresAt: Timestamp.fromMillis(1) });
    expect(await handleSocialEvent(event({ text: `LINK ${code}` }), deps)).toBe("bad_code");
  });

  it("saves the post behind a command comment, and ignores chatter and strangers", async () => {
    const senderId = randomUUID();
    await link(senderId);
    sent = [];
    const comment = { kind: "comment" as const, senderId, mediaId: "m1", commentId: "c1" };
    expect(await handleSocialEvent(event({ ...comment, text: "love it" }), deps)).toBe("ignored");
    expect(await handleSocialEvent(event({ ...comment, text: "SAVE", senderId: randomUUID() }), deps)).toBe("not_linked");
    // The stranger asked for a save, so they are told how to connect. The chatter got nothing.
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ recipient: { comment_id: "c1" }, message: { text: expect.stringContaining("Connect your Watchmarks account") } });
    expect(await handleSocialEvent(event({ ...comment, text: "SAVE" }), deps)).toBe("queued");
    expect((await captures())[0].get("raw")).toMatchObject({ url: "https://www.instagram.com/reel/XYZ/", sharedText: "Watch Arrival (2016)", surface: "instagram_comment" });
  });

  it("saves nothing for a mention when Meta does not say who wrote it", async () => {
    const senderId = randomUUID();
    await link(senderId);
    const mention = { kind: "mention" as const, senderId: null, mediaId: "m2", commentId: "c9" };
    expect(await handleSocialEvent(event(mention), deps)).toBe("no_sender");
    media = { ...media, from: { id: senderId } };
    expect(await handleSocialEvent(event(mention), deps)).toBe("queued");
    expect(await captures()).toHaveLength(1);
  });

  it("asks for the link when Meta does not say which post it was", async () => {
    const senderId = randomUUID();
    await link(senderId);
    sent = [];
    media = {};
    expect(await handleSocialEvent(event({ kind: "mention", text: "@watchmarks.app", senderId, mediaId: "m2", commentId: "c9" }), deps)).toBe("no_content");
    expect(sent[0].body.recipient).toEqual({ comment_id: "c9" });
    expect(await captures()).toHaveLength(0);
  });

  it("saves a shared Reel without a caption by looking at it, and forgets its address", async () => {
    const senderId = randomUUID();
    await link(senderId);
    media = {};
    const save = event({ senderId, attachments: [{ type: "ig_post", url: "https://lookaside.example/reel", title: null, mediaId: "p1" }] });
    expect(await handleSocialEvent(save, deps)).toBe("queued");
    const job = (await db.collection("captureJobs").where("uid", "==", uid).get()).docs[0];
    expect(job.get("origin.media")).toEqual({ key: "p1", url: "https://lookaside.example/reel" });
    const extract = vi.fn(async (input: ExtractionInput) => {
      expect(input.loadImage).toBeTypeOf("function");
      return { source: { platform: "generic", kind: "social_post", url: "", canonicalUrl: null, externalId: null, title: null, author: null, description: null, thumbnailUrl: null, durationSeconds: null, publishedAt: null }, status: "unresolved", candidates: [], confidence: 0, incomplete: false } as Extraction;
    });
    expect((await runCaptureJob(job.ref, extract))?.status).toBe("unresolved");
    expect((await job.ref.get()).get("origin.media")).toBeUndefined();
    expect((await job.ref.get()).get("origin.senderId")).toBe(senderId);
    // Meta gives the link of some posts, and then that is what is saved.
    media = { permalink: "https://www.instagram.com/p/ABC/" };
    await handleSocialEvent(event({ senderId, attachments: save.attachments }), deps);
    expect((await captures()).map((item) => item.get("raw.url"))).toContain("https://www.instagram.com/p/ABC/");
  });

  it("disconnects from the chat and stops saving", async () => {
    const senderId = randomUUID();
    await link(senderId);
    expect(await handleSocialEvent(event({ text: "UNLINK", senderId }), deps)).toBe("unlinked");
    expect(await handleSocialEvent(event({ text: "https://example.com/x", senderId }), deps)).toBe("not_linked");
  });
});

describe("connecting the Watchmarks account", () => {
  it("accepts a sign-in once and encrypts the token", async () => {
    const calls: string[] = [];
    let accounts = [{ id: "77", username: "wm" }];
    const meta = (async (url: string) => {
      calls.push(url);
      if (url.includes("/oauth/access_token")) return Response.json({ access_token: "long", expires_in: 5_184_000 });
      if (url.includes("/me/assigned_instagram_accounts")) return Response.json({ data: accounts });
      return Response.json({ success: true });
    }) as unknown as typeof fetch;
    const begin = async () => new URL(await startConnection("admin", "instagram", config)).searchParams;
    const params = await begin();
    expect(params.get("config_id")).toBe("conf");
    const state = params.get("state")!;
    expect(await finishConnection("forged", "code", config, meta)).toBeNull();
    expect(await finishConnection(state, "code", config, meta)).toBe("instagram");
    expect(await finishConnection(state, "code", config, meta)).toBeNull();
    const saved = await db.doc("socialAccounts/instagram").get();
    expect(JSON.stringify(saved.data())).not.toContain("\"long");
    expect(openToken(saved.get("sealedToken"), config.tokenKey, "instagram:77")).toBe("long");
    expect(calls.at(-1)).toContain("/77/subscribed_apps?subscribed_fields=messages,comments,mentions");
    // Two accounts would leave it open which one receives posts.
    accounts = [...accounts, { id: "78", username: "other" }];
    await expect(finishConnection((await begin()).get("state")!, "code", config, meta)).rejects.toThrow("exactly one");
    // Once the sign-in has ended, the operator is offered to set it up again.
    await saved.ref.update({ tokenExpiresAt: Timestamp.fromMillis(1) });
    expect((await socialStatus(uid)).connections[0].available).toBe(false);
  });
});

describe("TikTok", () => {
  it("connects, registers for messages, links a person, saves a video, answers there and renews its sign-in", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; token: string | null }> = [];
    let refused = false;
    const tiktok = (async (url: string, init?: RequestInit) => {
      expect(url).not.toContain("tt-token");
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {}, token: new Headers(init?.headers).get("access-token") });
      if (refused) return Response.json({ code: 40105, message: "no" });
      const token = { access_token: "tt-token", refresh_token: "tt-refresh", expires_in: 86_400, refresh_token_expires_in: 9e6 };
      if (url.includes("/oauth2/token/")) return Response.json({ code: 0, data: { ...token, open_id: "biz", scope: "message.list.read,message.list.send" } });
      if (url.includes("/oauth2/refresh_token/")) return Response.json({ code: 0, data: { ...token, access_token: "tt-token-2" } });
      return Response.json({ code: 0, data: { username: "watchmarks" } });
    }) as unknown as typeof fetch;
    const tt = { config, request: tiktok };
    const state = new URL(await startConnection("admin", "tiktok", config)).searchParams.get("state")!;
    expect(await finishConnection(state, "code", config, tiktok)).toBe("tiktok");
    expect(calls.find((item) => item.url.includes("webhook/update"))?.body).toMatchObject({ event_type: "DIRECT_MESSAGE", callback_url: "https://cb.example/tiktokWebhook" });
    expect(JSON.stringify((await db.doc("socialAccounts/tiktok").get()).data())).not.toMatch(/tt-(token|refresh)/);

    const code = `ABCD${randomUUID().replace(/[^a-f]/g, "").toUpperCase().padEnd(4, "Z").slice(0, 4)}`;
    await db.doc(`socialLinkCodes/${createHash("sha256").update(`tiktok:${code}`).digest("hex")}`).set({ uid, platform: "tiktok", expiresAt: Timestamp.fromMillis(Date.now() + 60_000) });
    const message = (content: object) => parseTikTokEvent({ event: "im_receive_msg", user_openid: "biz", content: JSON.stringify({ message_id: randomUUID(), conversation_id: "conv", from: "ann", from_user: { id: uid }, ...content }) })!;
    expect(await handleSocialEvent(message({ type: "text", text: { body: `LINK ${code}` } }), tt)).toBe("linked");
    expect(calls.at(-1)).toMatchObject({ token: "tt-token", body: { business_id: "biz", recipient: "conv", recipient_type: "CONVERSATION", message_type: "TEXT" } });
    expect(await handleSocialEvent(message({ type: "share_post", share_post: { embed_url: "https://www.tiktok.com/player/v1/7300000000000000001" } }), tt)).toBe("queued");
    expect((await captures())[0].get("raw")).toMatchObject({ url: "https://www.tiktok.com/@_/video/7300000000000000001", surface: "tiktok_dm" });

    const account = async () => (await db.doc("socialAccounts/tiktok").get()).data() as SocialAccount;
    await db.doc("socialAccounts/tiktok").update({ tokenExpiresAt: Timestamp.fromMillis(1) });
    const old = await account();
    expect(await tiktokToken(old, tt)).toBe("tt-token-2");
    refused = true;
    // Another message renewed it first, so the refused renewal does not matter.
    expect(await tiktokToken(old, tt)).toBe("tt-token-2");
  });
});

describe("digest and collections against Firestore", () => {
  it("sends one digest a day at the chosen hour and only to people who asked", async () => {
    const now = new Date("2026-12-29T07:05:00.000Z");
    const person = async (id: string, digest: Record<string, unknown> | null) => {
      await db.doc(`users/${id}/profile/private`).set({ digest, push_enabled: true, fcm_token: `token-${id}`, mobile_fcm_token: `phone-${id}` });
      await db.doc(`users/${id}/bookmarks/b`).set({ title: "Arrival", type: "movie", provider: "generic", status: "backlog", tags: [], mood_tags: [], metadata: { resolution_status: "matched" }, user_id: id, created_at: "2026-12-29T06:00:00.000Z", updated_at: "2026-12-29T06:00:00.000Z" });
    };
    const base = { enabled: true, hour: 9, time_zone: "Africa/Gaborone", push: true, email: false };
    await person(uid, base);
    await person(`${uid}-later`, { ...base, hour: 10 });
    await person(`${uid}-off`, { ...base, enabled: false });
    const push = vi.fn(async () => undefined);
    const email = vi.fn(async () => undefined);
    await runDigest(now, { push, email }, "https://app.example");
    await runDigest(new Date(now.getTime() + 60_000), { push, email }, "https://app.example");
    const mine = push.mock.calls.filter((call) => String((call as unknown[])[0]).includes(uid));
    expect(mine.map((call) => (call as unknown[])[0])).toEqual([`token-${uid}`, `phone-${uid}`]);
    expect(email).not.toHaveBeenCalled();
    expect((await db.doc(`users/${uid}/notifications/digest-2026-12-29`).get()).get("title")).toBe("1 new save today");
  });

  it("takes a deleted collection off its items", async () => {
    await db.doc(`users/${uid}/bookmarks/a`).set({ schemaVersion: 2, library: { collectionIds: ["x", "y"] } });
    await db.doc(`users/${uid}/bookmarks/b`).set({ collection_ids: ["x"] });
    expect(await removeCollectionFromBookmarks(uid, "x")).toBe(2);
    expect((await db.doc(`users/${uid}/bookmarks/a`).get()).get("library.collectionIds")).toEqual(["y"]);
  });
});
