import type { CaptureOrigin } from "../capture/enqueue";
import { loadPost, type Picture } from "../extraction/recognise";
import { readAccount } from "./graph";
import { loadTikTokPicture } from "./tiktok";

/** Fetches the picture or video of a message, only when its words don't settle the title. Never fails. */
export async function loadSocialMedia(origin: CaptureOrigin): Promise<Picture | null> {
  const { media, conversationId } = origin;
  if (!media) return null;
  if (media.url) return loadPost(media.url);
  if (origin.platform !== "tiktok" || !media.id || !media.messageId || !conversationId) return null;
  try {
    const account = await readAccount("tiktok");
    return account?.accountId === origin.accountId ? await loadTikTokPicture(account, { id: media.id, messageId: media.messageId, conversationId }) : null;
  } catch {
    return null;
  }
}
