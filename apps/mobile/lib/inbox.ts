import AsyncStorage from "@react-native-async-storage/async-storage";
import ShareInbox from "../modules/share-inbox";
import { CaptureInbox, type InboxDeps, type InboxEntry } from "./captureInbox";
import { auth } from "./firebase";
import { captureBookmark } from "./functions";

interface Watcher { onEntries?: InboxDeps["onEntries"]; onAccepted?: (owner: string, entry: InboxEntry) => void }
const watchers = new Set<Watcher>();

/** One for the whole app, so that the screens and the background never send the same thing twice at once. */
export const inbox = new CaptureInbox({
  storage: AsyncStorage, source: ShareInbox, currentUid: () => auth.currentUser?.uid ?? null, now: Date.now, send: captureBookmark,
  onEntries: (owner, entries) => watchers.forEach((watcher) => watcher.onEntries?.(owner, entries)),
  onAccepted: (owner, entry) => watchers.forEach((watcher) => watcher.onAccepted?.(owner, entry)),
});
export function watchInbox(watcher: Watcher): () => void {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}
