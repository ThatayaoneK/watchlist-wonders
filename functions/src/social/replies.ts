import * as logger from "firebase-functions/logger";
import type { CaptureOutcome } from "@watchmarks/shared";
import type { CaptureJob, CaptureOrigin } from "../capture/enqueue";
import { resolveAppUrl } from "../config";
import { socialEnabled, type SocialConfig } from "./config";
import { asAccount, readAccount, type GraphFetch } from "./graph";
import { sendTikTokMessage } from "./tiktok";

/**
 * Sends one message through the channel the person used. Comments get Meta's
 * "private reply", which is limited to one message within seven days.
 */
export async function sendSocialReply(origin: CaptureOrigin, text: string, request?: GraphFetch, config?: SocialConfig): Promise<boolean> {
  const account = await readAccount(origin.platform);
  if (!account || account.accountId !== origin.accountId) return false;
  try {
    if (origin.platform === "tiktok") {
      if (!origin.conversationId) return false;
      await sendTikTokMessage(account, origin.conversationId, text, { request, config });
      return true;
    }
    await asAccount(account, `${account.accountId}/messages`, {
      method: "POST",
      body: {
        recipient: origin.commentId ? { comment_id: origin.commentId } : { id: origin.senderId },
        message: { text: text.slice(0, 900) },
        ...(origin.platform === "facebook" && !origin.commentId ? { messaging_type: "RESPONSE" } : {}),
      },
    }, { request, config });
    return true;
  } catch (error) {
    // A blocked or late reply never affects the saved item.
    logger.warn("[social] reply not sent", { platform: origin.platform, error: error instanceof Error ? error.message : "unknown" });
    return false;
  }
}

export function confirmationText(response: CaptureOutcome, appUrl: string): string {
  const link = "bookmarkId" in response ? ` ${appUrl}/b/${encodeURIComponent(response.bookmarkId)}` : "";
  switch (response.status) {
    case "saved": return `Saved to Watchmarks.${link}`;
    case "duplicate": return `This is already in your Watchmarks library.${link}`;
    case "needs_review": {
      const post = `${appUrl}/post/${encodeURIComponent(response.postId)}`;
      return response.titleCount ? `This post names ${response.titleCount === 1 ? "a title" : `${response.titleCount} titles`} you have not saved yet. Choose what to save: ${post}` : `Everything in this post is in your Watchmarks library. ${post}`;
    }
    case "needs_selection": return `Saved. Watchmarks found more than one possible title, so please pick the right one.${link}`;
    case "unresolved": return `Saved, but Watchmarks could not tell which title it is about. Open it to add the title.${link}`;
    case "processing": return "Watchmarks is saving this.";
  }
}

export async function confirmSocialCapture(job: CaptureJob, response: CaptureOutcome): Promise<void> {
  if (!socialEnabled || !job.origin) return;
  await sendSocialReply(job.origin, confirmationText(response, resolveAppUrl()));
}
