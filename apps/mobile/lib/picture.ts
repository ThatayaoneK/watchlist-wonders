import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { launchImageLibraryAsync } from "expo-image-picker";
import { accountFact } from "./accountFact";
import { getProfilePicture, setProfilePicture } from "./functions";

const SIZE = 256;
const picture = accountFact("profile-picture", getProfilePicture);

/** The signed-in person's picture, the same one as on the website. */
export const usePicture = picture.use;
export const forgetPicture = picture.forget;
export const removePicture = (): Promise<void> => picture.change(() => setProfilePicture(null));

/** Lets the person choose a picture, and saves its middle as a small square. Nothing changes when they chose none. */
export async function choosePicture(): Promise<void> {
  const picked = await launchImageLibraryAsync({ mediaTypes: ["images"] });
  if (picked.canceled) return;
  const whole = await ImageManipulator.manipulate(picked.assets[0].uri).renderAsync();
  const side = Math.min(whole.width, whole.height);
  const square = { originX: Math.floor((whole.width - side) / 2), originY: Math.floor((whole.height - side) / 2), width: side, height: side };
  const small = await ImageManipulator.manipulate(whole).crop(square).resize({ width: SIZE, height: SIZE }).renderAsync();
  const { base64 } = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  if (!base64) throw new Error("This picture can't be used.");
  await picture.change(() => setProfilePicture(`data:image/jpeg;base64,${base64}`));
}
