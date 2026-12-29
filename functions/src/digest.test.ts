import { describe, expect, it } from "vitest";
import type { Bookmark } from "@watchmarks/shared";
import { buildDigest, localClock } from "./digest";

const now = new Date("2026-12-29T07:30:00.000Z");
const item = (id: string, extra: Partial<Bookmark> = {}): Bookmark => ({
  id, title: id, created_at: "2026-12-29T01:00:00.000Z", status: "backlog", mood_tags: [], tags: [], priority: 100, is_vaulted: false,
  metadata: { resolution_status: "matched" }, ...extra,
}) as Bookmark;

describe("daily digest", () => {
  it("uses the person's own hour and date", () => {
    expect(localClock(now, "Africa/Gaborone")).toEqual({ date: "2026-12-29", hour: 9 });
    expect(localClock(now, "America/Los_Angeles")).toEqual({ date: "2026-12-28", hour: 23 });
    expect(localClock(new Date("2026-12-29T00:10:00Z"), "UTC").hour).toBe(0);
    expect(localClock(now, "Not/AZone").hour).toBe(7);
  });
  it("sums up new saves and what needs attention, and never shows hidden items", () => {
    const digest = buildDigest([
      item("Arrival"), item("Secret", { is_vaulted: true }),
      item("Unknown reel", { created_at: "2026-12-01T00:00:00.000Z", metadata: { resolution_status: "unresolved" } }),
      item("Dune", { created_at: "2026-12-02T00:00:00.000Z" }),
    ], now)!;
    expect(digest.title).toBe("1 new save today");
    expect(digest.lines).toEqual(["Saved in the last day: Arrival.", "1 item needs a title from you.", "Still on your list: Dune."]);
  });
  it("stays quiet when nothing happened", () => {
    expect(buildDigest([item("Old", { created_at: "2026-12-02T00:00:00.000Z" })], now)).toBeNull();
    expect(buildDigest([], now)).toBeNull();
  });
});
