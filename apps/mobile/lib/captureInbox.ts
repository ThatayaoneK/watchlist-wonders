import {
  buildShareRequest,
  extractSharedUrl,
  type CaptureBookmarkRequest,
  type CaptureBookmarkResponse,
} from "@watchmarks/shared/capture";

export interface InboxShare { id: string; text: string | null; title: string | null; receivedAt: number; image?: boolean }

export interface InboxEntry {
  id: string;
  label: string;
  /** Null when the other app shared nothing that can be saved. */
  request: CaptureBookmarkRequest | null;
  /** The picture stays in the phone's own storage and is added when this is sent. */
  image?: boolean;
  state: "waiting" | "rejected";
  attempts: number;
  nextAttemptAt: number;
  message?: string;
  /** Why the server refused it. Missing on refusals stored by versions that also gave up when saving was not live. */
  refusal?: string;
}

export interface InboxDeps {
  storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
  source: { pending(): InboxShare[]; remove(ids: string[]): void; image(id: string): Promise<string | null>; removeImage(id: string): Promise<void> } | null;
  currentUid(): string | null;
  send(request: CaptureBookmarkRequest): Promise<CaptureBookmarkResponse>;
  now(): number;
  onEntries(uid: string, entries: InboxEntry[]): void;
  onAccepted(uid: string, entry: InboxEntry, response: CaptureBookmarkResponse): void;
}

/**
 * The only answer `captureBookmark` gives that sending again cannot change. "not-found" is not one: it means
 * the function itself is not live, so the capture has to wait for it.
 */
const FINAL_CODE = "invalid-argument";
const RETRY_DELAYS = [3_000, 10_000, 30_000, 60_000, 300_000];

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? "").replace("functions/", "");
const storageKey = (uid: string) => `captureInbox:v1:${uid}`;

/**
 * Holds captures on the device until the server confirms it has them. Each entry
 * belongs to one account and keeps one request id, so sending again is harmless.
 */
export class CaptureInbox {
  private lock: Promise<unknown> = Promise.resolve();
  private sending: Promise<void> | null = null;
  private again = false;

  constructor(private readonly deps: InboxDeps) {}

  /** Moves shares Android delivered to the signed-in account. Signed out, they stay where they are. */
  async collect(): Promise<void> {
    const uid = this.deps.currentUid();
    const shares = this.deps.source?.pending() ?? [];
    if (!uid) return;
    await this.change(uid, (entries) => {
      const known = new Set(entries.map((entry) => entry.id));
      return [...entries, ...shares.filter((share) => !known.has(share.id)).map((share) => this.fromShare(share, uid))];
    });
    // Removed only after they are stored, so a crash in between repeats the step instead of losing a share.
    if (shares.length) this.deps.source?.remove(shares.map((share) => share.id));
  }

  async add(request: CaptureBookmarkRequest): Promise<void> {
    const uid = this.deps.currentUid();
    if (!uid) throw new Error("Sign in to save this.");
    await this.change(uid, (entries) => [...entries, this.entry({ ...request, expectedOwnerId: uid })]);
  }

  async dismiss(id: string): Promise<void> {
    const uid = this.deps.currentUid();
    if (uid) await this.change(uid, (entries) => entries.filter((entry) => entry.id !== id));
    await this.dropImage(id);
  }

  /** Sends everything that is due. Calls made while it runs are folded into one more pass. */
  flush(force = false): Promise<void> {
    if (this.sending) {
      this.again = true;
      return this.sending;
    }
    this.sending = (async () => {
      try {
        do {
          this.again = false;
          await this.sendDue(force);
        } while (this.again);
      } finally {
        this.sending = null;
      }
    })();
    return this.sending;
  }

  /** When the next try is due, or null when nothing is waiting. */
  async nextAttemptAt(): Promise<number | null> {
    const uid = this.deps.currentUid();
    if (!uid) return null;
    const waiting = (await this.read(uid)).filter((entry) => entry.state === "waiting");
    return waiting.length ? Math.min(...waiting.map((entry) => entry.nextAttemptAt)) : null;
  }

  private async sendDue(force: boolean): Promise<void> {
    const uid = this.deps.currentUid();
    if (!uid) return;
    for (const entry of await this.read(uid)) {
      if (entry.state !== "waiting" || !entry.request || (!force && entry.nextAttemptAt > this.deps.now())) continue;
      // The account can change while an earlier entry is being sent.
      if (this.deps.currentUid() !== uid) return;
      try {
        const data = entry.image ? await this.deps.source?.image(entry.id) : null;
        const response = await this.deps.send(data ? { ...entry.request, image: { mimeType: "image/jpeg", data } } : entry.request);
        await this.change(uid, (entries) => entries.filter((item) => item.id !== entry.id));
        if (entry.image) await this.dropImage(entry.id);
        this.deps.onAccepted(uid, entry, response);
      } catch (error) {
        const code = codeOf(error);
        const final = code === FINAL_CODE;
        await this.change(uid, (entries) => entries.map((item) => item.id !== entry.id ? item : {
          ...item,
          attempts: item.attempts + 1,
          state: final ? "rejected" : "waiting",
          nextAttemptAt: this.deps.now() + (code === "resource-exhausted" ? 15 * 60_000 : RETRY_DELAYS[Math.min(item.attempts, RETRY_DELAYS.length - 1)]),
          refusal: final ? code : undefined,
          message: final ? "Watchmarks could not accept this one."
            : code === "resource-exhausted" ? "You saved a lot this hour. This one will be sent later."
            : code === "not-found" ? "Saving isn't switched on yet. This will be sent once it is."
            : "Waiting for a connection.",
        }));
        // Without a connection the rest would fail the same way.
        if (!final) return;
      }
    }
  }

  /** A picture that can't be deleted now only takes up a little room. */
  private async dropImage(id: string): Promise<void> {
    await this.deps.source?.removeImage(id).catch(() => undefined);
  }

  private fromShare(share: InboxShare, uid: string): InboxEntry {
    const capturedAt = new Date(share.receivedAt).toISOString();
    if (share.image) {
      const text = share.text?.trim();
      const url = extractSharedUrl(null, text);
      const request: CaptureBookmarkRequest = {
        requestId: share.id, surface: "android_share", clientCapturedAt: capturedAt, expectedOwnerId: uid, ...(url ? { url } : {}), ...(text ? { sharedText: text } : {}),
      };
      return { ...this.entry(request), image: true, label: (text || "Screenshot").slice(0, 100) };
    }
    const built = buildShareRequest({ requestId: share.id, text: share.text, title: share.title, surface: "android_share", capturedAt });
    if (built.ok) return this.entry({ ...built.request, expectedOwnerId: uid });
    return {
      id: share.id, label: share.title?.slice(0, 100) || "Shared item", request: null, state: "rejected", attempts: 0, nextAttemptAt: 0,
      message: "That app didn't share a link, a readable picture or any text, so there is nothing to save.",
    };
  }

  private entry(request: CaptureBookmarkRequest): InboxEntry {
    const label = request.titleOverride ?? request.sharedTitle ?? request.url ?? request.sharedText ?? "Shared item";
    return { id: request.requestId, label: label.slice(0, 100), request, state: "waiting", attempts: 0, nextAttemptAt: 0 };
  }

  private async read(uid: string): Promise<InboxEntry[]> {
    try {
      const stored: unknown = JSON.parse((await this.deps.storage.getItem(storageKey(uid))) ?? "[]");
      if (!Array.isArray(stored)) return [];
      return (stored as InboxEntry[]).map((entry) => entry.state === "rejected" && entry.request && !entry.refusal
        ? { ...entry, state: "waiting", nextAttemptAt: 0 } : entry);
    } catch {
      return [];
    }
  }

  private change(uid: string, update: (entries: InboxEntry[]) => InboxEntry[]): Promise<void> {
    const run = this.lock.then(async () => {
      const next = update(await this.read(uid));
      await this.deps.storage.setItem(storageKey(uid), JSON.stringify(next));
      this.deps.onEntries(uid, next);
    });
    this.lock = run.catch(() => undefined);
    return run;
  }
}
