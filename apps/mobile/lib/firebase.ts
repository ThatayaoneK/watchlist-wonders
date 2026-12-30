import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { getApps, initializeApp } from "firebase/app";
import * as firebaseAuth from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";
import { BACKEND_URL } from "@watchmarks/shared/functions";

const { connectAuthEmulator, getAuth, initializeAuth } = firebaseAuth;
// Metro loads the React Native build, which has this function; the published types describe only the browser build.
const { getReactNativePersistence } = firebaseAuth as unknown as { getReactNativePersistence: (storage: typeof AsyncStorage) => firebaseAuth.Persistence };

const cfg = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

const requiredKeys = [
  "FIREBASE_API_KEY",
  "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_STORAGE_BUCKET",
  "FIREBASE_MESSAGING_SENDER_ID",
  "FIREBASE_APP_ID",
] as const;

const missingKeys = requiredKeys.filter((key) => !cfg[key]);
if (missingKeys.length > 0) {
  throw new Error(`Missing Firebase settings: ${missingKeys.join(", ")}. Set them before building the app; see docs/android.md.`);
}

const existing = getApps()[0];
const app = existing ?? initializeApp({
  apiKey: cfg.FIREBASE_API_KEY,
  authDomain: cfg.FIREBASE_AUTH_DOMAIN,
  projectId: cfg.FIREBASE_PROJECT_ID,
  storageBucket: cfg.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: cfg.FIREBASE_MESSAGING_SENDER_ID,
  appId: cfg.FIREBASE_APP_ID,
});

// Without this, every restart of the app would sign the person out.
export const auth = existing ? getAuth(app) : initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
export const db = getFirestore(app);
export const functions = getFunctions(app, BACKEND_URL || undefined);

// Only set for test builds, which must never touch the live project.
const emulatorHost = cfg.FIREBASE_EMULATOR_HOST;
if (emulatorHost && !existing) {
  connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, emulatorHost, 8080);
  connectFunctionsEmulator(functions, emulatorHost, 5001);
}
