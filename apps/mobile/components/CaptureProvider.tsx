import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { uuid } from "expo-modules-core";
import { doc, onSnapshot } from "firebase/firestore";
import {
  extractSharedUrl, readCaptureOutcome, type CaptureBookmarkRequest, type CaptureRecordStatus,
} from "@watchmarks/shared/capture";
import ShareInbox from "../modules/share-inbox";
import type { InboxEntry } from "../lib/captureInbox";
import { db } from "../lib/firebase";
import { inbox, watchInbox } from "../lib/inbox";
import { useOnline } from "../lib/online";

export interface TrackedCapture { id: string; label: string; status: CaptureRecordStatus; bookmarkId: string | null; /** Set when the post names several titles to choose from. */ postId?: string }

interface Captures {
  waiting: InboxEntry[];
  recent: TrackedCapture[];
  /** Resolves with the id this save has on the server. */
  save: (input: string, collectionId?: string, options?: { /** What to call it until it is saved. */ label?: string; /** Keeps a title as it was typed, without looking it up. */ asTyped?: boolean }) => Promise<string>;
  resend: (request: CaptureBookmarkRequest) => Promise<void>;
  retryNow: () => void;
  dismiss: (id: string) => void;
  /** The newest waiting save the person was told about. Shared by all screens, so that none says it again. */
  told: string | null;
  setTold: (id: string | null) => void;
}
const CaptureContext = createContext<Captures | null>(null);

export function CaptureProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const [waiting, setWaiting] = useState<InboxEntry[]>([]);
  const [recent, setRecent] = useState<TrackedCapture[]>([]);
  const [told, setTold] = useState<string | null>(null);
  const watchers = useRef(new Map<string, () => void>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const track = useCallback((id: string, label: string) => {
    setRecent((items) => [{ id, label, status: "processing" as const, bookmarkId: null }, ...items.filter((item) => item.id !== id)].slice(0, 20));
    watchers.current.get(id)?.();
    watchers.current.set(id, onSnapshot(doc(db, "users", uid, "captures", id), (snapshot) => {
      const outcome = readCaptureOutcome(id, snapshot.data());
      if (!outcome) return;
      setRecent((items) => items.map((item) => item.id === id
        ? { ...item, status: outcome.status, bookmarkId: "bookmarkId" in outcome ? outcome.bookmarkId : null, ...(outcome.status === "needs_review" ? { postId: outcome.postId } : {}) } : item));
      watchers.current.get(id)?.();
      watchers.current.delete(id);
    }, () => { watchers.current.delete(id); }));
  }, [uid]);

  // Before the first run below, so that it hears what that finds.
  useEffect(() => watchInbox({
    onEntries: (owner, entries) => { if (owner === uid) setWaiting(entries); },
    onAccepted: (owner, entry) => { if (owner === uid) track(entry.id, entry.label); },
  }), [uid, track]);

  const run = useCallback(async (force = false) => {
    clearTimeout(timer.current);
    try {
      await inbox.collect();
      await inbox.flush(force);
      const next = await inbox.nextAttemptAt();
      clearTimeout(timer.current);
      if (next !== null) timer.current = setTimeout(() => void run(), Math.max(1_000, next - Date.now()));
    } catch {
      // The device storage is unavailable. Shares stay with Android and are tried again.
      timer.current = setTimeout(() => void run(), 30_000);
    }
  }, []);

  useEffect(() => {
    const active = watchers.current;
    void run();
    const share = ShareInbox?.addListener("onShare", () => void run());
    // Opening the app is a good moment to try everything again.
    const state = AppState.addEventListener("change", (next) => { if (next === "active") void run(true); });
    return () => {
      share?.remove();
      state.remove();
      clearTimeout(timer.current);
      for (const stop of active.values()) stop();
      active.clear();
    };
  }, [run]);

  // The moment the connection is back, and not only when the next try is due.
  const online = useOnline();
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void run(true);
    wasOnline.current = online;
  }, [online, run]);

  const value = useMemo<Captures>(() => {
    const add = async (request: CaptureBookmarkRequest) => { await inbox.add(request); void run(); };
    return {
      waiting, recent, told, setTold,
      save: async (input, collectionId, { label, asTyped } = {}) => {
        const text = input.trim();
        const url = extractSharedUrl(null, text) ?? undefined;
        const title = text.replace(/https?:\/\/\S+/g, "").trim().slice(0, 300);
        if (!url && !title) throw new Error("Paste a link or type a title.");
        // A whole caption is the words of a post, and can name several titles. A short text is the title itself.
        const isCaption = title.length > 80 || /\n/.test(text);
        const requestId = uuid.v4();
        await add({
          requestId, surface: "manual", clientCapturedAt: new Date().toISOString(), ...(url ? { url } : {}), ...(!url || isCaption ? { sharedText: text.slice(0, 10_000) } : {}),
          ...(title && !isCaption ? { titleOverride: title } : {}), ...(label ? { sharedTitle: label.slice(0, 500) } : {}), ...(asTyped ? { asTyped } : {}), ...(collectionId ? { collectionIds: [collectionId] } : {}),
        });
        return requestId;
      },
      resend: add,
      retryNow: () => void run(true),
      dismiss: (id) => {
        void inbox.dismiss(id);
        setRecent((items) => items.filter((item) => item.id !== id));
      },
    };
  }, [waiting, recent, told, run]);

  return <CaptureContext.Provider value={value}>{children}</CaptureContext.Provider>;
}

export function useCaptures(): Captures {
  const captures = useContext(CaptureContext);
  if (!captures) throw new Error("CaptureProvider is missing");
  return captures;
}
