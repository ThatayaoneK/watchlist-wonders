import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import * as logger from "firebase-functions/logger";
import { defineSecret } from "firebase-functions/params";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { Resend } from "resend";
import { isUnresolvedBookmark, normalizeBookmark, type Bookmark, type DigestPreferences } from "@watchmarks/shared";
import { resolveAppUrl } from "./config";

const resendApiKey = defineSecret("RESEND_API_KEY");
const DAY_MS = 24 * 3_600_000;

export interface Digest { title: string; body: string; lines: string[] }

/** The person's own date and hour. An unknown time zone falls back to UTC. */
export function localClock(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  let found: Intl.DateTimeFormatPart[];
  try { found = parts(timeZone); } catch { found = parts("UTC"); }
  const get = (type: string) => found.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export function isDigestPreferences(value: unknown): value is DigestPreferences {
  const data = value as DigestPreferences | null;
  return Boolean(data) && data!.enabled === true && Number.isInteger(data!.hour) && typeof data!.time_zone === "string";
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** Sums up the last day. Returns nothing when there is nothing worth a message. Hidden items never appear. */
export function buildDigest(bookmarks: Bookmark[], now: Date): Digest | null {
  const visible = bookmarks.filter((item) => !item.is_vaulted);
  const recent = visible.filter((item) => now.getTime() - Date.parse(item.created_at) < DAY_MS);
  const waiting = visible.filter(isUnresolvedBookmark);
  const next = visible.filter((item) => item.status === "backlog" && !isUnresolvedBookmark(item) && !recent.includes(item))
    .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0) || Date.parse(left.created_at) - Date.parse(right.created_at))[0];
  if (!recent.length && !waiting.length) return null;
  const names = recent.slice(0, 3).map((item) => item.title).join(", ");
  const lines = [
    recent.length ? `Saved in the last day: ${names}${recent.length > 3 ? ` and ${recent.length - 3} more` : ""}.` : "",
    waiting.length ? `${plural(waiting.length, "item needs", "items need")} a title from you.` : "",
    next ? `Still on your list: ${next.title}.` : "",
  ].filter(Boolean);
  return { title: recent.length ? `${plural(recent.length, "new save")} today` : "Your library needs a quick look", body: lines.slice(0, 2).join(" "), lines };
}

const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Claims the day first, so a repeated run can never send the same digest twice. */
async function claimDay(uid: string, date: string): Promise<boolean> {
  const db = getFirestore();
  const ref = db.doc(`digestRuns/${uid}`);
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("date") === date) return false;
    tx.set(ref, { date, claimedAt: Timestamp.now() });
    return true;
  });
}

export interface DigestSenders {
  push(token: string, digest: Digest, url: string): Promise<unknown>;
  email(uid: string, digest: Digest, url: string): Promise<unknown>;
}

export async function runDigest(now: Date, senders: DigestSenders, appUrl: string): Promise<number> {
  const db = getFirestore();
  const people = await db.collectionGroup("profile").where("digest.enabled", "==", true).get();
  let sent = 0;
  for (const profile of people.docs) {
    const uid = profile.ref.parent.parent?.id;
    const preferences = profile.get("digest");
    if (!uid || profile.id !== "private" || !isDigestPreferences(preferences)) continue;
    const clock = localClock(now, preferences.time_zone);
    if (clock.hour !== preferences.hour || !(await claimDay(uid, clock.date))) continue;
    try {
      const col = db.collection(`users/${uid}/bookmarks`);
      const pages = await Promise.all([
        col.orderBy("createdAt", "desc").limit(300).get(),
        col.orderBy("created_at", "desc").limit(300).get(),
      ]);
      const digest = buildDigest(pages.flatMap((page) => page.docs.map((item) => normalizeBookmark(item.id, item.data()))), now);
      if (!digest) continue;
      const url = `${appUrl}/library`;
      await db.doc(`users/${uid}/notifications/digest-${clock.date}`).set({
        user_id: uid, bookmark_id: null, schedule_id: null, title: digest.title, body: digest.lines.join(" "), read_at: null, created_at: now.toISOString(),
      });
      const browser = preferences.push && profile.get("push_enabled") ? profile.get("fcm_token") : null;
      const phone = preferences.push ? profile.get("mobile_fcm_token") : null;
      const deliveries = await Promise.allSettled([
        ...[browser, phone].map((token) => typeof token === "string" && token ? senders.push(token, digest, url) : null),
        preferences.email ? senders.email(uid, digest, url) : null,
      ]);
      for (const delivery of deliveries) if (delivery.status === "rejected") logger.warn("[digest] delivery failed", { uid });
      sent += 1;
    } catch (error) {
      logger.warn("[digest] skipped one person", { uid, error: error instanceof Error ? error.name : "unknown" });
    }
  }
  return sent;
}

export const sendDailyDigest = onSchedule(
  { schedule: "every 60 minutes", timeZone: "UTC", memory: "512MiB", timeoutSeconds: 540, secrets: [resendApiKey] },
  async () => {
    const key = resendApiKey.value();
    const resend = key ? new Resend(key) : null;
    const sent = await runDigest(new Date(), {
      push: (token, digest, url) => getMessaging().send({
        token, notification: { title: digest.title, body: digest.body },
        webpush: { notification: { title: digest.title, body: digest.body, icon: "/icons/icon-192x192.png" }, fcmOptions: { link: url } },
      }),
      email: async (uid, digest, url) => {
        const address = (await getAuth().getUser(uid)).email;
        if (!resend || !address) return;
        const result = await resend.emails.send({
          from: "WatchMarks <noreply@watchlist-wonders.app>", to: address, subject: digest.title,
          text: `${digest.lines.join("\n")}\n\n${url}`,
          html: `<h2>${escapeHtml(digest.title)}</h2>${digest.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<p><a href="${escapeHtml(url)}">Open your library</a></p><p>You can change or stop this digest in <a href="${escapeHtml(url.replace(/library$/, "settings"))}">Settings</a>.</p>`,
        });
        if (result.error) throw new Error("Email was not accepted");
      },
    }, resolveAppUrl());
    logger.info("[digest] run complete", { sent });
  },
);
