import { createHash, randomInt } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { SocialPlatformSchema, type SocialLinkCodeResponse, type SocialPlatform, type SocialStatusResponse } from "@watchmarks/shared";
import { parseCommands, platformEnabled } from "./config";
import { readUsableAccount } from "./graph";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LIFETIME_MS = 15 * 60_000;
const platforms = SocialPlatformSchema.options;

const codeRef = (platform: SocialPlatform, code: string) =>
  getFirestore().doc(`socialLinkCodes/${createHash("sha256").update(`${platform}:${code}`).digest("hex")}`);
export const senderRef = (platform: SocialPlatform, senderId: string) =>
  getFirestore().doc(`socialSenders/${createHash("sha256").update(`${platform}:${senderId}`).digest("hex")}`);
const userLinkRef = (uid: string, platform: SocialPlatform) => getFirestore().doc(`users/${uid}/socialLinks/${platform}`);

export function chatUrl(platform: SocialPlatform, username: string | null): string | null {
  if (!username) return null;
  // TikTok has no address that opens a chat, so this is the profile, which has the Message button.
  if (platform === "tiktok") return `https://www.tiktok.com/@${encodeURIComponent(username)}`;
  return `https://${platform === "instagram" ? "ig.me" : "m.me"}/m/${encodeURIComponent(username)}`.replace("m.me/m/", "m.me/");
}

/**
 * The person sends this one-time code from their own social account. That proves
 * they control both accounts, without giving Watchmarks a password or a login.
 */
export async function createLinkCode(uid: string, platform: SocialPlatform): Promise<SocialLinkCodeResponse> {
  const account = platformEnabled(platform) ? await readUsableAccount(platform) : null;
  if (!account) throw new HttpsError("failed-precondition", "This connection is not available yet. You can still share posts straight to Watchmarks.");
  const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const expiresAt = new Date(Date.now() + CODE_LIFETIME_MS);
  await codeRef(platform, code).set({ uid, platform, expiresAt: Timestamp.fromDate(expiresAt) });
  return { code, message: `LINK ${code}`, chatUrl: chatUrl(platform, account.username), expiresAt: expiresAt.toISOString() };
}

export async function redeemLinkCode(platform: SocialPlatform, code: string, senderId: string, username: string | null): Promise<string | null> {
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    const ref = codeRef(platform, code);
    const sender = senderRef(platform, senderId);
    const [found, current] = await tx.getAll(ref, sender);
    const uid = found.get("uid") as string | undefined;
    if (!uid || (found.get("expiresAt") as Timestamp).toMillis() < Date.now()) return null;
    const previous = await tx.get(userLinkRef(uid, platform));
    const oldSender = previous.get("senderKey") as string | undefined;
    const oldUid = current.get("uid") as string | undefined;
    // One social account belongs to one Watchmarks user, and the other way round.
    if (oldUid && oldUid !== uid) tx.delete(userLinkRef(oldUid, platform));
    if (oldSender && oldSender !== sender.id) tx.delete(db.doc(`socialSenders/${oldSender}`));
    const now = Timestamp.now();
    tx.set(sender, { uid, platform, linkedAt: now });
    tx.set(userLinkRef(uid, platform), { platform, username, senderKey: sender.id, linkedAt: now });
    tx.delete(ref);
    return uid;
  });
}

export async function findLinkedUser(platform: SocialPlatform, senderId: string): Promise<string | null> {
  return ((await senderRef(platform, senderId).get()).get("uid") as string | undefined) ?? null;
}

export async function unlinkUser(uid: string, platform: SocialPlatform): Promise<void> {
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const link = await tx.get(userLinkRef(uid, platform));
    const senderKey = link.get("senderKey") as string | undefined;
    if (senderKey) tx.delete(db.doc(`socialSenders/${senderKey}`));
    tx.delete(link.ref);
  });
}

export async function socialStatus(uid: string): Promise<SocialStatusResponse> {
  const connections = await Promise.all(platforms.map(async (platform) => {
    const [account, link] = platformEnabled(platform) ? await Promise.all([readUsableAccount(platform), userLinkRef(uid, platform).get()]) : [null, null];
    return {
      platform, available: account !== null, accountUsername: account?.username ?? null,
      linked: link?.exists ?? false, linkedUsername: (link?.get("username") as string | undefined) ?? null,
    };
  }));
  return { connections, commands: parseCommands(process.env.SOCIAL_SAVE_COMMANDS) };
}
