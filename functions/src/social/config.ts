import { defineSecret } from "firebase-functions/params";
import type { SocialPlatform } from "@watchmarks/shared";

/**
 * The social integrations are optional. Until META_INTEGRATION_ENABLED=true or
 * TIKTOK_INTEGRATION_ENABLED=true is set in the functions environment, none of their
 * secrets are declared, so a missing app can never stop the rest from deploying.
 */
export const metaEnabled = process.env.META_INTEGRATION_ENABLED === "true";
export const tiktokEnabled = process.env.TIKTOK_INTEGRATION_ENABLED === "true";
export const socialEnabled = metaEnabled || tiktokEnabled;
/** Instagram works without a Facebook Page, so a Page is only offered when one is named. */
const facebookEnabled = metaEnabled && Boolean(process.env.META_PAGE_ID);
export const platformEnabled = (platform: SocialPlatform): boolean => ({ instagram: metaEnabled, facebook: facebookEnabled, tiktok: tiktokEnabled })[platform];

const secret = (name: string, enabled = metaEnabled) => (enabled ? defineSecret(name) : null);

const metaAppSecret = secret("META_APP_SECRET");
const verifyToken = secret("META_WEBHOOK_VERIFY_TOKEN");
const tiktokAppSecret = secret("TIKTOK_APP_SECRET", tiktokEnabled);
const tokenKey = secret("SOCIAL_TOKEN_KEY", socialEnabled);

export const socialSecrets = [metaAppSecret, verifyToken, tiktokAppSecret, tokenKey]
  .filter((value): value is NonNullable<typeof value> => value !== null);

export interface SocialConfig {
  version: string;
  appId: Record<SocialPlatform, string>;
  appSecret: Record<SocialPlatform, string>;
  /** The "Facebook Login for Business" configuration that asks for the Instagram permissions. */
  instagramConfigId: string;
  verifyToken: string;
  /** 32 random bytes, base64. Encrypts stored access tokens. */
  tokenKey: string;
  redirectUri: string;
  /** Words that turn a comment or message into a save. */
  commands: string[];
}

export function parseCommands(value: string | undefined): string[] {
  const commands = (value ?? "").split(",").map((word) => word.trim().toUpperCase()).filter((word) => /^[\p{L}\p{N}_-]{2,30}$/u.test(word));
  return commands.length ? [...new Set(commands)] : ["SAVE", "WATCHMARKS"];
}

export function socialConfig(): SocialConfig {
  return {
    version: process.env.META_GRAPH_VERSION || "v26.0",
    appId: { instagram: process.env.META_APP_ID ?? "", facebook: process.env.META_APP_ID ?? "", tiktok: process.env.TIKTOK_APP_ID ?? "" },
    appSecret: { instagram: metaAppSecret?.value() ?? "", facebook: metaAppSecret?.value() ?? "", tiktok: tiktokAppSecret?.value() ?? "" },
    instagramConfigId: process.env.META_INSTAGRAM_CONFIG_ID ?? "",
    verifyToken: verifyToken?.value() ?? "",
    tokenKey: tokenKey?.value() ?? "",
    redirectUri: process.env.SOCIAL_OAUTH_REDIRECT_URI ?? "",
    commands: parseCommands(process.env.SOCIAL_SAVE_COMMANDS),
  };
}
