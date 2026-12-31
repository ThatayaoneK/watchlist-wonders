#!/usr/bin/env bash
# Runs the compiled Functions with the Firebase emulators and a fake title database.
# Nothing here can reach the live project: "demo-" projects never use real services.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run -s stage:functions
npm install --prefix .firebase/functions-stage --omit=dev --ignore-scripts --no-audit --no-fund
printf 'RESEND_API_KEY=\nTMDB_API_KEY=test\nYOUTUBE_API_KEY=test\nGEMINI_API_KEY=\n' > .firebase/functions-stage/.secret.local
echo 'APP_URL=http://127.0.0.1:4173' > .firebase/functions-stage/.env.demo-watchmarks
export NODE_OPTIONS="--require $PWD/tests/stack/fake-tmdb.cjs"
exec node node_modules/.bin/firebase emulators:start --only auth,firestore,functions --project demo-watchmarks
