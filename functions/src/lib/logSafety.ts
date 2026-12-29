/** Helpers that keep credentials and private URL data out of logs. */

const SECRET_PARAMETER = /([?&](?:api_?key|key|access_?token|token|secret|client_secret|password|code|signature|sig)=)[^&\s"'<>]+/gi;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi;
const LONG_TOKEN = /\b(?:EAA|IGQ|IGA|AIza)[A-Za-z0-9_-]{16,}/g;

export function redactSecretsInText(value: string): string {
  return value
    .replace(SECRET_PARAMETER, "$1[redacted]")
    .replace(BEARER, "$1[redacted]")
    .replace(LONG_TOKEN, "[redacted]");
}

/** Keeps the origin and path only: query strings can hold tokens or personal data. */
export function redactUrlForLog(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}${url.search ? "?[redacted]" : ""}`;
  } catch {
    return "[invalid-url]";
  }
}

export function redactError(error: unknown): string {
  if (error instanceof Error) return redactSecretsInText(`${error.name}: ${error.message}`);
  return redactSecretsInText(String(error));
}
