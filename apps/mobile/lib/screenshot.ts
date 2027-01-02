import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { launchImageLibraryAsync } from "expo-image-picker";
import { MAX_CAPTURE_IMAGE_LENGTH, type CaptureImage } from "@watchmarks/shared/capture";

/** Enough to read the words on a phone's screen, as for pictures that are shared into the app. */
const LONGEST_SIDE = 1280;

/** Lets the person choose a screenshot and makes it small enough to send. Null when they chose none. */
export async function chooseScreenshot(): Promise<CaptureImage | null> {
  const picked = await launchImageLibraryAsync({ mediaTypes: ["images"] });
  if (picked.canceled) return null;
  const [{ uri, width, height }] = picked.assets;
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > LONGEST_SIDE) context.resize(height >= width ? { height: LONGEST_SIDE } : { width: LONGEST_SIDE });
  const small = await context.renderAsync();
  for (const compress of [0.8, 0.6, 0.4]) {
    const { base64 } = await small.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    const data = base64?.replace(/\s/g, "");
    if (data && data.length <= MAX_CAPTURE_IMAGE_LENGTH) return { mimeType: "image/jpeg", data };
  }
  throw new Error("This picture can't be used. Try another one.");
}
