import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { z } from "zod";

// The app makes the picture small before sending it: 256 by 256 is about 20 KB.
const RequestSchema = z.object({ image: z.string().max(150_000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/).nullable().optional() }).strict();

/**
 * Someone's own profile picture, kept in the database because file storage needs billing.
 * Without `image` it is read, with null it is removed. It lies in the person's folder, so it goes with the account.
 */
export const profilePicture = onCall({ cors: true }, async (request): Promise<{ image: string | null }> => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
  const parsed = RequestSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "This picture can't be used.");
  const { image } = parsed.data;
  const ref = getFirestore().doc(`users/${request.auth.uid}/pictures/profile`);
  if (image === undefined) return { image: ((await ref.get()).get("image") as string | undefined) ?? null };
  if (image === null) await ref.delete();
  else await ref.set({ image, updatedAt: new Date().toISOString() });
  return { image };
});
