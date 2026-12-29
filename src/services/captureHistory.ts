import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { parseCaptureRecord, type CaptureRecord } from "@watchmarks/shared/capture";

export async function getCaptureHistory(count = 100): Promise<CaptureRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Not authenticated");
  const snapshot = await getDocs(query(collection(db, "users", uid, "captures"), orderBy("createdAt", "desc"), limit(count)));
  return snapshot.docs.flatMap((item) => parseCaptureRecord(item.id, item.data()) ?? []);
}
