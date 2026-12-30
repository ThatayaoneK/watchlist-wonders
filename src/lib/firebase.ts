import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, enableIndexedDbPersistence, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { BACKEND_URL } from '@watchmarks/shared/functions';
import { getAnalytics, isSupported as isAnalyticsSupported, type Analytics } from 'firebase/analytics';

const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

const normalizeEnvValue = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const unquoted = trimmed.slice(1, -1).trim();
    return unquoted || undefined;
  }

  return trimmed;
};

const env = {
  VITE_FIREBASE_API_KEY: normalizeEnvValue(import.meta.env.VITE_FIREBASE_API_KEY),
  VITE_FIREBASE_AUTH_DOMAIN: normalizeEnvValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  VITE_FIREBASE_PROJECT_ID: normalizeEnvValue(import.meta.env.VITE_FIREBASE_PROJECT_ID),
  VITE_FIREBASE_STORAGE_BUCKET: normalizeEnvValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
  VITE_FIREBASE_MESSAGING_SENDER_ID: normalizeEnvValue(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  VITE_FIREBASE_APP_ID: normalizeEnvValue(import.meta.env.VITE_FIREBASE_APP_ID),
  VITE_FIREBASE_MEASUREMENT_ID: normalizeEnvValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID),
  VITE_FIREBASE_AUTH_EMULATOR_HOST: normalizeEnvValue(import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST),
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: normalizeEnvValue(import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST),
  VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST: normalizeEnvValue(import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST),
};

const missingRequiredFirebaseEnv = REQUIRED_FIREBASE_ENV_KEYS.filter((key) => !env[key]);

if (missingRequiredFirebaseEnv.length > 0) {
  throw new Error(
    `[Firebase] Missing required environment variables: ${missingRequiredFirebaseEnv.join(', ')}. ` +
      'Update your .env file in the project root and restart the Vite dev server.',
  );
}

const firebaseConfig: FirebaseOptions = {
  apiKey: env.VITE_FIREBASE_API_KEY!,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN!,
  projectId: env.VITE_FIREBASE_PROJECT_ID!,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET!,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID!,
  appId: env.VITE_FIREBASE_APP_ID!,
  ...(env.VITE_FIREBASE_MEASUREMENT_ID ? { measurementId: env.VITE_FIREBASE_MEASUREMENT_ID } : {}),
};

const app = initializeApp(firebaseConfig);

export const auth = (() => {
  try {
    return getAuth(app);
  } catch (error) {
    const firebaseAuthError = error as { code?: string; message?: string };
    if (firebaseAuthError?.code === 'auth/invalid-api-key') {
      throw new Error(
        '[Firebase] auth/invalid-api-key: VITE_FIREBASE_API_KEY is invalid for this Firebase project or origin. ' +
          'Copy apiKey from Firebase Console > Project settings > Your apps (Web app), ensure API key restrictions allow this domain (for local dev: localhost/127.0.0.1), then restart Vite.',
      );
    }
    throw error;
  }
})();
export const db = getFirestore(app);
export const storage = getStorage(app);
export const fbFunctions = getFunctions(app, BACKEND_URL || undefined);

if (import.meta.env.DEV) {
  if (env.VITE_FIREBASE_AUTH_EMULATOR_HOST) {
    const [authHost, authPort] = env.VITE_FIREBASE_AUTH_EMULATOR_HOST.split(":");
    connectAuthEmulator(auth, `http://${authHost}:${authPort}`, { disableWarnings: true });
  }

  if (env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST) {
    const [firestoreHost, firestorePort] = env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST.split(":");
    connectFirestoreEmulator(db, firestoreHost, Number(firestorePort));
  }

  if (env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST) {
    const [functionsHost, functionsPort] = env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST.split(":");
    connectFunctionsEmulator(fbFunctions, functionsHost, Number(functionsPort));
  }
}

// Initialise Firebase Analytics in production when a measurement ID is set.
// Skipped in dev to avoid sending local-noise events to the production stream.
export let analytics: Analytics | null = null;
if (!import.meta.env.DEV && env.VITE_FIREBASE_MEASUREMENT_ID) {
  void isAnalyticsSupported().then((supported) => {
    if (supported) {
      try {
        analytics = getAnalytics(app);
      } catch (err) {
        console.warn('[Firebase] Analytics init failed:', err);
      }
    }
  });
}

// Enable offline persistence (IndexedDB) - non-fatal if already enabled or in a second tab
enableIndexedDbPersistence(db).catch((err) => {
  if (err.code === 'failed-precondition') {
    // Multiple tabs open - persistence only works in one tab at a time
    console.warn('[Firebase] Offline persistence unavailable: multiple tabs open');
  } else if (err.code === 'unimplemented') {
    // Browser doesn't support IndexedDB
    console.warn('[Firebase] Offline persistence not supported in this browser');
  } else {
    console.error('[Firebase] Unexpected error enabling offline persistence:', err);
  }
});
