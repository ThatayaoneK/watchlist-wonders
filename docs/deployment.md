# Deploying to Firebase

`watch-wonders` is the live project and no staging project is set up. Try the change against the local emulators or a separate project first.

## Branches

Work goes into `Dev` through pull requests and is tested there. `Dev` is merged into `main` when it is ready. Merging does not deploy anything.

People with write access can deploy a pull request from GitHub with a label: `deploy-check` reads the live project and changes nothing, `deploy-live` deploys. `deploy-live` stops unless a Firestore backup exists and the deploy account has its roles.

## Before the first deploy

- `functions/.env.watch-wonders` must contain `APP_URL=https://<your web address>`. The functions will not load without it.
- Secrets: `TMDB_API_KEY`, `YOUTUBE_API_KEY`, `GEMINI_API_KEY`, `RESEND_API_KEY` (`firebase functions:secrets:set NAME`).
- The Blaze plan, for functions, scheduled jobs and Secret Manager.
- Export Firestore, so there is a way back: `gcloud firestore export gs://<bucket>`.

## Order

The new clients need the new functions and rules, and the old clients keep working with them.

```bash
npm ci
firebase deploy --only firestore:indexes      # wait until they are built
firebase deploy --only functions
firebase deploy --only firestore:rules,storage
firebase deploy --only hosting
```

Then install the new Android app.

## Check afterwards

1. Save a link on the web and see it get a title.
2. Edit that item, put it in a collection and correct its title.
3. Share something from the phone.
4. Turn on the daily digest for the next full hour.

## Going back

Redeploy hosting, functions and rules from the previous commit. The new fields on saved items are optional, so nothing needs converting.

## Running the backend without Firebase billing

Google runs no functions for a project without a billing account. Until there is one, the same code can run on Vercel's free plan (personal use only). Sign-in, the library and the website stay on Firebase.

1. Add the repository secrets `VERCEL_TOKEN` and `TMDB_API_KEY` (and `YOUTUBE_API_KEY` and `GEMINI_API_KEY` if you have them). The Firebase key that is already a secret is copied to Vercel; none of them reach the website or the app.
2. Label a pull request `check-links` to read real links, or `deploy-backend` to also put the backend live and try it.
3. Put the printed address in `BACKEND_URL` in `packages/shared/src/functions.ts` and under `connect-src` in `firebase.json`.
4. Label the pull request `deploy-website`, and build a new app.

Saving through the Instagram and TikTok accounts works there too, see [social-accounts.md](social-accounts.md). Public sharing, the daily digest, reminders by email or web push, clean-up after deleting and the admin pages need Firebase functions and do not run there. To move back, deploy as described above, empty `BACKEND_URL`, and deploy the website and app again.
