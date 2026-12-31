import { describe, expect, it, vi } from "vitest";
import type { CaptureBookmarkRequest, CaptureBookmarkResponse } from "@watchmarks/shared/capture";
import { CaptureInbox, type InboxEntry, type InboxShare } from "./captureInbox";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const share = (n: number, extra: Partial<InboxShare> = {}): InboxShare => ({ id: id(n), text: `https://youtu.be/${n}`, title: null, receivedAt: 1_800_000_000_000, ...extra });
const failure = (code: string) => Object.assign(new Error(code), { code: `functions/${code}` });

function setup(shares: InboxShare[] = []) {
  const disk = new Map<string, string>();
  const images = new Map<string, string>();
  const state = { uid: "ann" as string | null, now: 1_000, shares };
  const send = vi.fn(async (request: CaptureBookmarkRequest): Promise<CaptureBookmarkResponse> => ({ status: "processing", captureId: request.requestId }));
  const accepted: string[] = [];
  let entries: InboxEntry[] = [];
  const make = () => new CaptureInbox({
    storage: { getItem: async (key) => disk.get(key) ?? null, setItem: async (key, value) => { disk.set(key, value); } },
    source: { pending: () => [...state.shares], remove: (ids) => { state.shares = state.shares.filter((item) => !ids.includes(item.id)); }, image: async (key) => images.get(key) ?? null, removeImage: async (key) => { images.delete(key); } },
    currentUid: () => state.uid, now: () => state.now, send,
    onEntries: (_uid, next) => { entries = next; },
    onAccepted: (_uid, entry) => { accepted.push(entry.id); },
  });
  return { inbox: make(), make, state, send, accepted, entries: () => entries, disk, images };
}

describe("capture inbox", () => {
  it("sends back-to-back shares once each, with their titles", async () => {
    const test = setup([share(1, { title: "First" }), share(2), share(3, { text: "Arrival (2016)" })]);
    await Promise.all([test.inbox.collect(), test.inbox.collect()]);
    await Promise.all([test.inbox.flush(), test.inbox.flush()]);
    expect(test.accepted).toEqual([id(1), id(2), id(3)]);
    expect(test.send).toHaveBeenCalledTimes(3);
    expect(test.send.mock.calls[0][0]).toMatchObject({ requestId: id(1), url: "https://youtu.be/1", sharedTitle: "First", surface: "android_share", expectedOwnerId: "ann" });
    expect(test.send.mock.calls[2][0]).toMatchObject({ sharedText: "Arrival (2016)" });
    expect(test.state.shares).toEqual([]);
    expect(test.entries()).toEqual([]);
  });

  it("sends a screenshot with its picture, and deletes it from the phone once the server has it", async () => {
    const test = setup([share(1, { text: null, image: true })]);
    test.images.set(id(1), "/9j/AAAA");
    test.send.mockRejectedValueOnce(failure("unavailable"));
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.images.size).toBe(1);
    expect([...test.disk.values()].join()).not.toContain("/9j/");
    await test.inbox.flush(true);
    expect(test.send.mock.calls[1][0]).toMatchObject({ requestId: id(1), surface: "android_share", image: { mimeType: "image/jpeg", data: "/9j/AAAA" } });
    expect(test.accepted).toEqual([id(1)]);
    expect(test.images.size).toBe(0);
  });

  it("holds shares while signed out and saves them after sign-in", async () => {
    const test = setup([share(1)]);
    test.state.uid = null;
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.send).not.toHaveBeenCalled();
    expect(test.state.shares).toHaveLength(1);
    test.state.uid = "ann";
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.accepted).toEqual([id(1)]);
  });

  it("retries with the same id after a network failure, even after a restart", async () => {
    const test = setup([share(1), share(2)]);
    test.send.mockRejectedValueOnce(failure("unavailable"));
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.send).toHaveBeenCalledTimes(1);
    expect(test.entries()).toHaveLength(2);
    const restarted = test.make();
    test.state.now = 2_000;
    await restarted.flush();
    expect(test.accepted).toEqual([id(2)]);
    expect(await restarted.nextAttemptAt()).toBe(4_000);
    test.state.now = 4_000;
    await restarted.flush();
    expect(test.accepted).toEqual([id(2), id(1)]);
    expect(test.send.mock.calls.filter(([request]) => request.requestId === id(1))).toHaveLength(2);
  });

  it("never sends one account's captures from another", async () => {
    const test = setup([share(1), share(2)]);
    test.send.mockImplementationOnce(async (request) => { test.state.uid = "bob"; return { status: "processing", captureId: request.requestId }; });
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.send).toHaveBeenCalledTimes(1);
    await test.inbox.flush(true);
    expect(test.send).toHaveBeenCalledTimes(1);
    test.state.uid = "ann";
    await test.inbox.flush(true);
    expect(test.accepted).toEqual([id(1), id(2)]);
  });

  it("explains an empty share and a refused one, and does not block the rest", async () => {
    const test = setup([share(1, { text: "  " }), share(2), share(3)]);
    test.send.mockRejectedValueOnce(failure("invalid-argument"));
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.accepted).toEqual([id(3)]);
    expect(test.entries().map((entry) => [entry.id, entry.state])).toEqual([[id(1), "rejected"], [id(2), "rejected"]]);
    expect(await test.inbox.nextAttemptAt()).toBeNull();
    await test.inbox.dismiss(id(1));
    expect(test.entries()).toHaveLength(1);
  });

  it("sends a share that arrives while another is on its way", async () => {
    const test = setup([share(1)]);
    test.send.mockImplementationOnce(async (request) => {
      test.state.shares.push(share(2));
      await test.inbox.collect();
      void test.inbox.flush();
      return { status: "processing", captureId: request.requestId };
    });
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.accepted).toEqual([id(1), id(2)]);
  });

  it("keeps a capture while saving is not live and sends it once it is", async () => {
    const test = setup([share(1), share(2)]);
    test.send.mockRejectedValueOnce(failure("not-found"));
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.entries().map((entry) => entry.state)).toEqual(["waiting", "waiting"]);
    expect(test.entries()[0].message).toContain("isn't switched on yet");
    await test.inbox.flush(true);
    expect(test.accepted).toEqual([id(1), id(2)]);
  });

  it("brings back captures an earlier version gave up on, but not empty or truly refused ones", async () => {
    const test = setup([share(1, { text: " " }), share(2), share(3)]);
    test.send.mockRejectedValueOnce(failure("invalid-argument")).mockRejectedValueOnce(failure("invalid-argument"));
    await test.inbox.collect();
    await test.inbox.flush();
    const [key, stored] = [...test.disk][0];
    // The earlier version stored no reason.
    test.disk.set(key, JSON.stringify((JSON.parse(stored) as InboxEntry[]).map((entry) => entry.id === id(2) ? { ...entry, refusal: undefined } : entry)));
    const updated = test.make();
    await updated.flush();
    expect(test.accepted).toEqual([id(2)]);
    expect(test.entries().map((entry) => [entry.id, entry.state])).toEqual([[id(1), "rejected"], [id(3), "rejected"]]);
  });

  it("keeps a capture when the hourly limit is reached", async () => {
    const test = setup([share(1)]);
    test.send.mockRejectedValueOnce(failure("resource-exhausted"));
    await test.inbox.collect();
    await test.inbox.flush();
    expect(test.entries()[0]).toMatchObject({ state: "waiting", nextAttemptAt: 901_000 });
  });
});
