import { randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runDigest } from "../../src/digest";
import { removeCollectionFromBookmarks } from "../../src/library/collections";
import { finishConnection, refreshInstagramToken, startConnection } from "../../src/social/connect";
import type { SocialConfig } from "../../src/social/config";
import type { SocialEvent } from "../../src/social/events";
import { createLinkCode, socialStatus } from "../../src/social/link";
import { handleSocialEvent, processStoredEvent, requestIdFor, storeEvents } from "../../src/social/process";
import { openToken, sealToken } from "../../src/social/tokens";

if (!getApps().length) initializeApp({ projectId: "demo-watchmarks" });
process.env.APP_URL = "https://app.example";
const db = getFirestore();
const config: SocialConfig = {
  version: "v26.0", appId: { instagram: "ig-app", facebook: "fb-app" }, appSecret: { instagram: "igs", facebook: "fbs" },
  verifyToken: "v", tokenKey: Buffer.alloc(32, 1).toString("base64"), redirectUri: "https://cb.example/x", commands: ["SAVE", "WATCHMARKS"],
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
    expect((await socialStatus(uid)).connections[0]).toMatchObject({ platform: "instagram", available: false });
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
    expect(sent).toHaveLength(0);
    expect(await handleSocialEvent(event({ ...comment, text: "SAVE" }), deps)).toBe("queued");
    expect((await captures())[0].get("raw")).toMatchObject({ url: "https://www.instagram.com/reel/XYZ/", sharedText: "Watch Arrival (2016)", surface: "instagram_comment" });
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

  it("disconnects from the chat and stops saving", async () => {
    const senderId = randomUUID();
    await link(senderId);
    expect(await handleSocialEvent(event({ text: "UNLINK", senderId }), deps)).toBe("unlinked");
    expect(await handleSocialEvent(event({ text: "https://example.com/x", senderId }), deps)).toBe("not_linked");
  });
});

describe("connecting the Watchmarks account", () => {
  it("accepts a sign-in once, encrypts the token and renews it", async () => {
    const calls: string[] = [];
    const meta = (async (url: string) => {
      calls.push(url);
      if (url.includes("api.instagram.com")) return Response.json({ data: [{ access_token: "short", user_id: "77" }] });
      if (url.includes("ig_exchange_token")) return Response.json({ access_token: "long", expires_in: 100 });
      if (url.includes("ig_refresh_token")) return Response.json({ access_token: "longer", expires_in: 5_184_000 });
      if (url.includes("/me?")) return Response.json({ user_id: "77", username: "wm" });
      return Response.json({ success: true });
    }) as unknown as typeof fetch;
    const state = new URL(await startConnection("admin", "instagram", config)).searchParams.get("state")!;
    expect(await finishConnection("forged", "code", config, meta)).toBeNull();
    expect(await finishConnection(state, "code", config, meta)).toBe("instagram");
    expect(await finishConnection(state, "code", config, meta)).toBeNull();
    const saved = await db.doc("socialAccounts/instagram").get();
    expect(JSON.stringify(saved.data())).not.toContain("\"long");
    expect(openToken(saved.get("sealedToken"), config.tokenKey, "instagram:77")).toBe("long");
    expect(calls.some((url) => url.includes("/77/subscribed_apps"))).toBe(true);
    expect(await refreshInstagramToken(config, meta)).toBe(true);
    expect(await refreshInstagramToken(config, meta)).toBe(false);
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
