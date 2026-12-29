import Constants from "expo-constants";
import { GoogleAuthProvider, signInWithCredential } from "firebase/auth";
import GoogleSignIn, { type GoogleSignInFailure } from "../modules/google-sign-in";
import { auth } from "./firebase";

const webClientId = Constants.expoConfig?.extra?.GOOGLE_WEB_CLIENT_ID as string | undefined;

export const canUseGoogle = Boolean(GoogleSignIn && webClientId);

/** Signs in to the same Firebase account that "Continue with Google" opens on the web. */
export async function signInWithGoogle() {
  if (!GoogleSignIn || !webClientId) throw Object.assign(new Error("Google sign-in is missing from this build"), { code: "google/unavailable" });
  const idToken = await GoogleSignIn.getIdToken(webClientId);
  await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
}

export const forgetGoogleAccount = async () => { await GoogleSignIn?.clear(); };

export const GOOGLE_MESSAGES: Record<GoogleSignInFailure | "auth/invalid-credential" | "auth/account-exists-with-different-credential", string> = {
  "google/cancelled": "Google sign-in was closed before it finished.",
  "google/unavailable": "Google sign-in isn't available on this phone. It needs Google Play services and a Google account.",
  "google/not-set-up": "Google sign-in isn't set up for this version of the app yet. Use your email and password for now.",
  "google/failed": "Google sign-in didn't work. Please try again.",
  "auth/invalid-credential": "Google sign-in was not accepted. Please try again.",
  "auth/account-exists-with-different-credential": "This email already has an account with a password. Sign in with that instead.",
};
