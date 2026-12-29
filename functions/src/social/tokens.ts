import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function key(value: string): Buffer {
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32) throw new Error("SOCIAL_TOKEN_KEY must be 32 bytes of base64.");
  return bytes;
}

/** Encrypts an access token. `context` ties the result to one account, so it can't be moved to another. */
export function sealToken(token: string, secret: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv).setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

export function openToken(sealed: string, secret: string, context: string): string {
  const [iv, tag, data] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key(secret), iv, { authTagLength: 16 }).setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

const escapeUnicode = (value: string): string =>
  value.replace(/[\u0080-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Meta signs the escaped-unicode form of the body, so that form is accepted as well as the raw bytes. */
export function verifySignature(rawBody: Buffer, header: string | undefined, secrets: string[]): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const bodies = [rawBody, Buffer.from(escapeUnicode(rawBody.toString("utf8")))];
  return secrets.filter(Boolean).some((secret) => bodies.some((body) =>
    safeEqual(createHmac("sha256", secret).update(body).digest("hex"), header.slice(7))));
}
