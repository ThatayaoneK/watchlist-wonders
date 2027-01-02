import { MAX_CAPTURE_IMAGE_LENGTH, type CaptureImage } from "@watchmarks/shared/capture";

/** Enough to read the words on a phone's screen. */
const LONGEST_SIDE = 1280;

/** Its message is written for the person. */
export class ScreenshotError extends Error {}

/** Makes a screenshot small enough to send. */
export async function readScreenshot(file: File): Promise<CaptureImage> {
  const picture = await createImageBitmap(file).catch(() => { throw new ScreenshotError("This picture can't be used. Try another one."); });
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new ScreenshotError("This browser can't make the picture smaller.");
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  for (const quality of [0.8, 0.6, 0.4]) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1];
    if (data.length <= MAX_CAPTURE_IMAGE_LENGTH) return { mimeType: "image/jpeg", data };
  }
  throw new ScreenshotError("This picture can't be used. Try another one.");
}
