import { doc, getDoc, setDoc } from "firebase/firestore";
import { accountFact } from "./accountFact";
import { db } from "./firebase";
import { uid } from "./sync";

/** As long as the database rules allow. */
export const NAME_LENGTH = 80;
const ANSWER_MS = 15_000;
// The website calls it the display name. People see it on what this person shares.
const profile = () => doc(db, "users", uid(), "profile", "public");
const name = accountFact("display-name", async () => {
  const stored: unknown = (await getDoc(profile())).get("display_name");
  return typeof stored === "string" && stored.trim() ? stored.trim() : null;
});

export const useName = name.use;
export const forgetName = name.forget;
export const saveName = (text: string): Promise<void> => name.change(async () => {
  const chosen = text.trim().slice(0, NAME_LENGTH) || null;
  // Without a connection Firestore waits instead of failing.
  await Promise.race([setDoc(profile(), { display_name: chosen }, { merge: true }), new Promise((_, reject) => setTimeout(() => reject(new Error("Your name could not be saved. Check your connection and try again.")), ANSWER_MS))]);
  return chosen;
});
