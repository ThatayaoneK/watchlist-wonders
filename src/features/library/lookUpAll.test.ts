import { describe, expect, it, vi } from "vitest";
import { normalizeBookmark } from "@watchmarks/shared/bookmarkNormalizer";
import { canLookUp, lookUpAll, lookupSummary } from "@watchmarks/shared/library";

const failure = (code: string, message = code) => Object.assign(new Error(message), { code: `functions/${code}` });

describe("lookUpAll", () => {
  it("counts results and skips an item that fails on its own", async () => {
    const answers: Record<string, unknown> = {
      a: { status: "matched", candidates: [] }, b: { status: "needs_selection", candidates: [{}] },
      c: failure("not-found", "Bookmark not found."), d: { status: "unresolved", candidates: [] },
    };
    const onProgress = vi.fn();
    const result = await lookUpAll(Object.keys(answers), async (id) => {
      if (answers[id] instanceof Error) throw answers[id];
      return answers[id] as { status: string; candidates: unknown[] };
    }, onProgress);
    expect(result).toEqual({ done: 4, total: 4, found: 1, toChoose: 1 });
    expect(onProgress).toHaveBeenCalledTimes(4);
    expect(lookupSummary(result)).toBe("Checked 4. Filled in 1. 1 needs you to choose the title.");
  });

  it("stops at once when the lookup is not live", async () => {
    for (const code of ["not-found", "internal", "unavailable"]) {
      const lookUp = vi.fn(async () => { throw failure(code); });
      await expect(lookUpAll(["a", "b", "c", "d", "e"], lookUp, () => undefined)).rejects.toMatchObject({ code: `functions/${code}` });
      expect(lookUp.mock.calls.length).toBeLessThanOrEqual(2);
    }
  });
});

describe("canLookUp", () => {
  const item = (metadata: Record<string, unknown>) => normalizeBookmark("a", { title: "Dune", metadata: { tmdb_id: 438631, ...metadata } });
  it("offers a matched older item that lacks genres or a description", () => {
    expect(canLookUp(item({ genres: ["Drama"] }))).toBe(true);
    expect(canLookUp(item({ overview: "A planet." }))).toBe(true);
    expect(canLookUp(item({ genres: ["Drama"], overview: "A planet." }))).toBe(false);
    expect(canLookUp(item({ genres: ["Drama"], resolution_version: 2 }))).toBe(false);
  });
});
