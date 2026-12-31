import * as logger from "firebase-functions/logger";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { SocialPlatformSchema, type SocialPlatform } from "@watchmarks/shared";
import { requireAdmin } from "../admin/auth";
import { resolveAppUrl } from "../config";
import { metaEnabled, platformEnabled, socialConfig, socialEnabled, socialSecrets, tiktokEnabled } from "./config";
import { finishConnection, refreshConnections, startConnection } from "./connect";
import { parseMetaEvents } from "./events";
import { createLinkCode, socialStatus, unlinkUser } from "./link";
import { processStoredEvent, storeEvents } from "./process";
import { parseTikTokEvent, verifyTikTokSignature } from "./tiktok";
import { safeEqual, verifySignature } from "./tokens";

function platformFrom(request: CallableRequest<unknown>): SocialPlatform {
  const parsed = SocialPlatformSchema.safeParse((request.data as { platform?: unknown } | null)?.platform);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Choose Instagram, Facebook or TikTok.");
  return parsed.data;
}
const userOf = (request: CallableRequest<unknown>): string => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
  return request.auth.uid;
};

export const getSocialStatus = onCall({ cors: true }, (request) => socialStatus(userOf(request)));
export const createSocialLinkCode = onCall({ cors: true }, (request) => createLinkCode(userOf(request), platformFrom(request)));
export const disconnectSocialAccount = onCall({ cors: true }, async (request) => {
  await unlinkUser(userOf(request), platformFrom(request));
  return { ok: true };
});

/** Everything below exists only when the operator has switched an integration on. */
export const metaWebhook = metaEnabled ? onRequest({ secrets: socialSecrets, timeoutSeconds: 30 }, async (request, response) => {
  const config = socialConfig();
  if (request.method === "GET") {
    const valid = request.query["hub.mode"] === "subscribe" && safeEqual(String(request.query["hub.verify_token"] ?? ""), config.verifyToken);
    if (valid) response.type("text/plain").status(200).send(String(request.query["hub.challenge"] ?? "").replace(/[^\w.-]/g, ""));
    else response.sendStatus(403);
    return;
  }
  if (request.method !== "POST") { response.sendStatus(405); return; }
  if (!request.rawBody || !verifySignature(request.rawBody, request.get("x-hub-signature-256"), [config.appSecret.instagram])) {
    response.sendStatus(401);
    return;
  }
  // If storing fails, the error makes Meta deliver the event again.
  await storeEvents(parseMetaEvents(request.body));
  response.status(200).send("EVENT_RECEIVED");
}) : undefined;

export const tiktokWebhook = tiktokEnabled ? onRequest({ secrets: socialSecrets, timeoutSeconds: 30 }, async (request, response) => {
  if (request.method !== "POST") { response.sendStatus(405); return; }
  if (!request.rawBody || !verifyTikTokSignature(request.rawBody, request.get("tiktok-signature"), socialConfig().appSecret.tiktok)) {
    response.sendStatus(401);
    return;
  }
  const event = parseTikTokEvent(request.body);
  if (event) await storeEvents([event]);
  response.status(200).send("EVENT_RECEIVED");
}) : undefined;

export const onSocialEvent = socialEnabled ? onDocumentCreated(
  { document: "socialEvents/{eventId}", retry: true, secrets: socialSecrets, timeoutSeconds: 60 },
  async (event) => {
    // Give up on an event that keeps failing, instead of retrying it for days.
    if (!event.data || Date.now() - Date.parse(event.time) > 3_600_000) return;
    const outcome = await processStoredEvent(event.data.ref);
    logger.info("[social] event handled", { outcome });
  },
) : undefined;

export const startSocialConnection = socialEnabled ? onCall({ cors: true, secrets: socialSecrets }, async (request) => {
  const admin = requireAdmin(request);
  const platform = platformFrom(request);
  const config = socialConfig();
  if (!platformEnabled(platform) || !config.appId[platform] || (platform === "instagram" && !config.instagramConfigId)) throw new HttpsError("failed-precondition", "The app keys for this platform have not been added yet.");
  return { url: await startConnection(admin, platform, config) };
}) : undefined;

export const socialOAuthCallback = socialEnabled ? onRequest({ secrets: socialSecrets }, async (request, response) => {
  let result = "failed";
  try {
    const { state, code } = request.query;
    if (typeof state === "string" && typeof code === "string" && await finishConnection(state, code, socialConfig())) result = "connected";
  } catch (error) {
    // These errors can echo a token, so only the type is logged.
    logger.error("[social] connection failed", { error: error instanceof Error ? error.name : "unknown" });
  }
  response.redirect(303, `${resolveAppUrl()}/settings?social=${result}`);
}) : undefined;

export const refreshSocialTokens = socialEnabled ? onSchedule({ schedule: "every day 04:00", secrets: socialSecrets }, async () => {
  await refreshConnections(socialConfig());
}) : undefined;
