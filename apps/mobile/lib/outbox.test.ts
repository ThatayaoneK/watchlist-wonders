import { describe, expect, it, vi } from "vitest";
import { applyEdits, Outbox, pack, unpack, type Edit } from "./outbox";

const edit = (id: string, kind: Edit["kind"], data = {}): Edit => ({ collection: "bookmarks", id, kind, data });
function phone(text?: string) {
  const kept = new Map<string, string>(text ? [["key", text]] : []);
  return { kept, getItem: async (key: string) => kept.get(key) ?? null, setItem: async (key: string, value: string) => { kept.set(key, value); } };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("the copy kept on the phone", () => {
  it("keeps times, lists and empty values", () => {
    const at = new Date("2027-01-01T08:00:00Z");
    const stored = { createdAt: { toDate: () => at }, library: { watchedAt: at, tags: ["a"], notes: null } };
    expect(unpack(JSON.parse(JSON.stringify(pack(stored))))).toEqual({ createdAt: at, library: { watchedAt: at, tags: ["a"], notes: null } });
  });

  it("applies changes the way Firestore does", () => {
    const docs = new Map([["a", { library: { state: "saved", tags: ["x"] }, title: "A" }], ["b", { title: "B" }]]);
    const next = applyEdits(docs, [edit("a", "update", { "library.state": "watched", "metadata.total": 3 }), edit("b", "delete"), edit("c", "set", { title: "C" }), edit("gone", "update", { title: "?" })]);
    expect([...next]).toEqual([["a", { library: { state: "watched", tags: ["x"] }, title: "A", metadata: { total: 3 } }], ["c", { title: "C" }]]);
    expect(docs.get("a")?.library?.state).toBe("saved");
  });
});

describe("Outbox", () => {
  it("keeps a change until the server confirms it", async () => {
    const storage = phone();
    let confirm = () => {};
    const box = new Outbox("key", storage, () => new Promise<void>((resolve) => { confirm = resolve; }));
    const sent = box.add(edit("a", "delete"));
    await settle();
    expect(JSON.parse(storage.kept.get("key")!)).toHaveLength(1);
    confirm(); await sent; await settle();
    expect(box.pending("bookmarks")).toEqual([]);
    expect(storage.kept.get("key")).toBe("[]");
  });

  it("sends what an earlier run left once, in order, and keeps newer changes after it", async () => {
    const left = [edit("a", "update", { title: "1" }), edit("a", "update", { title: "2" })];
    const storage = phone(JSON.stringify(pack(left)));
    const write = vi.fn(() => new Promise<void>(() => {}));
    const box = new Outbox("key", storage, write);
    void box.add(edit("b", "delete"));
    await Promise.all([box.open(), box.open()]); await settle();
    expect(write).toHaveBeenCalledTimes(3);
    expect(box.pending("bookmarks").map((item) => item.data.title ?? item.id)).toEqual(["1", "2", "b"]);
    expect(JSON.parse(storage.kept.get("key")!)).toHaveLength(3);
  });

  it("drops a change the server refuses and says so", async () => {
    const box = new Outbox("key", phone(), async () => { throw new Error("No"); });
    await expect(box.add(edit("a", "delete"))).rejects.toThrow("No");
    expect(box.pending("bookmarks")).toEqual([]);
  });

  it("says when everything was answered, and how much still waits", async () => {
    const answers: Array<() => void> = [];
    const counts: number[] = [];
    const storage = phone(JSON.stringify(pack([edit("a", "delete")])));
    const box = new Outbox("key", storage, () => new Promise<void>((resolve) => { answers.push(resolve); }), (count) => counts.push(count));
    let done = false;
    const settled = box.settled().then(() => { done = true; });
    await settle();
    void box.add(edit("b", "delete"));
    answers[0](); await settle();
    expect([done, counts.at(-1)]).toEqual([false, 1]);
    answers[1](); await settled;
    expect([counts[0], counts.at(-1), storage.kept.get("key")]).toEqual([1, 0, "[]"]);
  });

  it("starts empty when the kept text can't be read", async () => {
    const box = new Outbox("key", phone("{broken"), async () => {});
    await box.open();
    expect(box.pending("bookmarks")).toEqual([]);
  });
});
