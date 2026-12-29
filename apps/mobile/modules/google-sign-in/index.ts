import { requireOptionalNativeModule } from "expo";

/** The `code` of a rejected `getIdToken`. */
export type GoogleSignInFailure = "google/cancelled" | "google/unavailable" | "google/not-set-up" | "google/failed";

interface GoogleSignInModule {
  /** Shows Google's account chooser and resolves with an ID token for Firebase. */
  getIdToken(webClientId: string): Promise<string>;
  /** Makes Google forget which account was used here. */
  clear(): Promise<void>;
}

/** Null where the native part does not exist, such as iOS and the web. */
export default requireOptionalNativeModule<GoogleSignInModule>("GoogleSignIn");
