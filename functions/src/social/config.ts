import { defineSecret } from "firebase-functions/params";
import type { SocialPlatform } from "@watchmarks/shared";

/**
 * The Meta integration is optional. Until META_INTEGRATION_ENABLED=true is set in
 * the functions environment, none of its secrets are declared, so a missing Meta
 * app can never stop the rest of Watchmarks from deploying.
 */
export const metaEnabled = process.env.META_INTEGRATION_ENABLED === "true";

const secret = (name: string) => (metaEnabled ? defineSecret(name) : null);

const facebookAppSecret = secret("META_APP_SECRET");
const instagramAppSecret = secret("INSTAGRAM_APP_SECRET");
const verifyToken = secret("META_WEBHOOK_VERIFY_TOKEN");
const tokenKey = secret("SOCIAL_TOKEN_KEY");

export const socialSecrets = [facebookAppSecret, instagramAppSecret, verifyToken, tokenKey]
  .filter((value): value is NonNullable<typeof value> => value !== null);

export interface SocialConfig {
  version: string;
  appId: Record<SocialPlatform, string>;
  appSecret: Record<SocialPlatform, string>;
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
    appId: { instagram: process.env.INSTAGRAM_APP_ID ?? "", facebook: process.env.META_APP_ID ?? "" },
    appSecret: { instagram: instagramAppSecret?.value() ?? "", facebook: facebookAppSecret?.value() ?? "" },
    verifyToken: verifyToken?.value() ?? "",
    tokenKey: tokenKey?.value() ?? "",
    redirectUri: process.env.SOCIAL_OAUTH_REDIRECT_URI ?? "",
    commands: parseCommands(process.env.SOCIAL_SAVE_COMMANDS),
  };
}
