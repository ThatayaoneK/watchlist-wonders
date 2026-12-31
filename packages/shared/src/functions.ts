import { z } from "zod";

export const RequestContextSchema = z.object({
  requestId: z.string().uuid(),
}).strict();
export type RequestContext = z.infer<typeof RequestContextSchema>;

/**
 * Where the website and the app call the backend. Empty means the Firebase project itself.
 * It must also be listed under connect-src in firebase.json.
 */
export const BACKEND_URL: string = "https://watchmarks-backend.vercel.app";
