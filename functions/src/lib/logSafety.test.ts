import { describe, expect, it } from "vitest";
import { redactError, redactSecretsInText, redactUrlForLog } from "./logSafety";

describe("log safety", () => {
  it("removes API keys and bearer tokens but keeps the surrounding text", () => {
    expect(redactSecretsInText("GET https://api.themoviedb.org/3/x?api_key=abc123&page=1"))
      .toBe("GET https://api.themoviedb.org/3/x?api_key=[redacted]&page=1");
    expect(redactError(new Error("Authorization: Bearer abc.def-ghi failed"))).toBe("Error: Authorization: Bearer [redacted] failed");
  });
  it("drops query strings from logged URLs", () => {
    expect(redactUrlForLog("https://example.com/a?email=me@example.com")).toBe("https://example.com/a?[redacted]");
    expect(redactUrlForLog("nope")).toBe("[invalid-url]");
  });
});
