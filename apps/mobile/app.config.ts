import type { ExpoConfig } from "expo/config";

// CI already has these values under the web app's names.
const setting = (name: string) => process.env[name] || process.env[`VITE_${name}`];
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
const isTestBuild = Boolean(process.env.FIREBASE_EMULATOR_HOST);

const config: ExpoConfig = {
  name: "Watchmarks",
  slug: "watchmarks",
  version: "1.0.0",
  scheme: "watchmarks",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  icon: "./assets/icon.png",
  splash: { resizeMode: "contain", backgroundColor: "#141414" },
  ios: {
    supportsTablet: false,
    bundleIdentifier: "com.watchmarks.app",
    infoPlist: { NSPhotoLibraryUsageDescription: "Used for profile pictures" },
  },
  android: {
    adaptiveIcon: { backgroundColor: "#141414" },
    package: "com.watchmarks.app",
    versionCode: Number(process.env.ANDROID_VERSION_CODE) || 1,
    // Received by modules/share-inbox, which stores each share before the app reads it.
    intentFilters: [{ action: "SEND", data: [{ mimeType: "text/plain" }, { mimeType: "image/*" }], category: ["DEFAULT"] }],
    // A watch reminder should go off at the minute the person chose. Google Play asks why an app uses this.
    permissions: ["android.permission.SCHEDULE_EXACT_ALARM", "android.permission.USE_EXACT_ALARM"],
    // The project template and the picture picker ask for these, but nothing in the app uses them.
    blockedPermissions: ["READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW", "CAMERA", "RECORD_AUDIO"].map((name) => `android.permission.${name}`),
    // Only needed for push notifications. Everything else works without it.
    ...(googleServicesFile ? { googleServicesFile } : {}),
  },
  plugins: [
    "expo-router",
    "expo-notifications",
    // The Firebase emulators speak plain HTTP. Real builds keep Android's HTTPS-only default.
    ...(isTestBuild ? [["expo-build-properties", { android: { usesCleartextTraffic: true } }] as [string, unknown]] : []),
  ],
  experiments: { typedRoutes: true },
  extra: {
    ...Object.fromEntries([
      "FIREBASE_API_KEY", "FIREBASE_AUTH_DOMAIN", "FIREBASE_PROJECT_ID", "FIREBASE_STORAGE_BUCKET", "FIREBASE_MESSAGING_SENDER_ID", "FIREBASE_APP_ID",
    ].map((name) => [name, setting(name)])),
    // Public, like the values above. It is the web client of the watch-wonders project, as Firebase requires on Android too.
    GOOGLE_WEB_CLIENT_ID: setting("GOOGLE_WEB_CLIENT_ID") || "550153214990-6gfovmspcte7j0d85i72n8k9tbigqnfj.apps.googleusercontent.com",
    FIREBASE_EMULATOR_HOST: process.env.FIREBASE_EMULATOR_HOST,
    eas: { projectId: "66eecb19-193f-4658-96bc-7eeb5b39af22" },
  },
};

export default config;
