# Android app

## How a share is saved

1. `modules/share-inbox` receives the share in Kotlin and writes it to disk before JavaScript runs. This covers a closed app, an open app and several shares in a row.
2. `lib/captureInbox.ts` moves it to the signed-in account's queue. Signed out, it waits and the sign-in screen says so.
3. The queue sends it to `captureBookmark` with one fixed request id, so a retry can't create a second item. Network failures are retried, and again whenever the app is opened.
4. The app follows the capture and shows Saved, Already saved, Choose a title or Saved as a link.

## Without a connection

- A new bookmark waits in the capture inbox (`lib/captureInbox.ts`). The app says "Your bookmark will be saved when you're online", lists it under the library, save history and Settings > Offline saving, and sends it as soon as the phone is connected and the app is open.
- While the app is closed, `lib/background.ts` sends what waits: saves, shares and unsent changes. Android starts it once there is a connection, 15 minutes after the app asked at the earliest. It is only asked while something waits. A force-stopped app, or one that the phone put into deep sleep, sends when it is opened again.
- The library itself is kept in files on the phone (`lib/sync.ts`), with its covers in the picture cache. Settings > Offline saving turns this off and deletes the files. Changes that were not sent yet are always kept.

## Settings

- Name and picture belong to the account and are the same on the website. The name is the website's display name, which is public.
- The usual reminder time, country and library order are kept on the phone only.
- Download a copy writes the whole library as a CSV file to a place the person chooses, with the same columns as the website (`packages/shared/src/libraryFile.ts`).

The daily digest is not in the app's settings, because its server part needs Google billing.

## Settings needed for a build

| Variable | Needed for |
| --- | --- |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` | Every build. The `VITE_` names used by the web app also work. |
| `GOOGLE_SERVICES_JSON` | Push notifications only. Path to `google-services.json` for the Android app `com.watchmarks.app` in Firebase. |
| `GOOGLE_WEB_CLIENT_ID` | Google sign-in with another Firebase project. The default is the web client of `watch-wonders`. |

These identify the Firebase project and are not secret. Never add a TMDB, YouTube or Meta key here.

## Build an APK

**With EAS (preferred).** Add the six Firebase variables to the project's `preview` environment on expo.dev, then:

```bash
npm ci
cd apps/mobile
npx eas-cli login
npx eas-cli build --platform android --profile preview
```

EAS prints a link and a QR code for the APK.

**With GitHub Actions.** The Android workflow builds `watchmarks-test.apk`, a plain file under Artifacts, when the `VITE_FIREBASE_*` repository secrets are set. It is signed with the public Android debug key, so use it only for testing. Android refuses to update an app with one signed differently: uninstall this one before installing an EAS build.

## Turn on Google sign-in

Google only answers apps it knows, by package name and signing key. This is done once for each key, in the Firebase console, and needs no new build:

1. Open Project settings > General > Your apps and add an Android app with the package name `com.watchmarks.app`. Skip the steps about `google-services.json` and code.
2. Under that app, choose Add fingerprint and paste the SHA-1 of the key that signed the APK.

| APK from | SHA-1 |
| --- | --- |
| GitHub Actions | Shown in the job "Installable APK", step "Show the signing fingerprint that Google sign-in needs". |
| EAS | Run `npx eas-cli credentials --platform android` in `apps/mobile`. |

The GitHub key is the public Android debug key, which anyone can sign with. Remove its fingerprint once you use EAS builds. Until a key is registered, the button says that Google sign-in isn't set up and email sign-in keeps working.

`modules/google-sign-in` asks Android's Credential Manager for a Google ID token, and Firebase opens the same account as on the web. The emulator has no Google Play services, so the automatic test covers only the failure message.

## Install on the Galaxy A34

1. Open the APK link on the phone and download the file.
2. Open it. If Samsung blocks it, allow your browser under Settings > Security and privacy > Install unknown apps. Auto Blocker must also be off while you install.
3. Open Watchmarks and sign in the way you do on the web: with Google, or with email and password.

## Check it on the phone

- Share a post from Instagram, TikTok and YouTube, once with Watchmarks closed and once with it open.
- Share three things quickly, one after another.
- Turn on flight mode, share, close Watchmarks, turn flight mode off and open it again.
- Share the same link twice. The second must say Already saved.
- Sign out, share, sign in.

`tests/stack/android-share.mjs` runs the same checks on an emulator for each pull request, against a local test backend.
