#!/usr/bin/env bash
# Reads the live Firebase project before a deploy. Changes nothing.
# Needs gcloud signed in with the deploy account. The log can be public, so it prints names and yes/no only.
set -uo pipefail
P=${1:?project id}
TOKEN=$(gcloud auth print-access-token) || exit 1
echo "::add-mask::$TOKEN"
get() { curl -s -H "Authorization: Bearer $TOKEN" "$1"; }

echo "== Functions that are live"
get "https://cloudfunctions.googleapis.com/v2/projects/$P/locations/-/functions?pageSize=200" > /tmp/functions.json
jq -r 'if .error then "error: \(.error.status)" else (.functions // [])[] | [(.name|split("/")|.[3]+"/"+.[5]), .environment, .state, .buildConfig.runtime, .updateTime[0:10]] | @tsv end' /tmp/functions.json
echo "== Web address the live functions use"
jq -r '[(.functions // [])[] | .serviceConfig.environmentVariables.APP_URL // empty] | unique | .[]' /tmp/functions.json

echo "== Secrets"
for S in TMDB_API_KEY YOUTUBE_API_KEY RESEND_API_KEY; do
  echo "$S: $(get "https://secretmanager.googleapis.com/v1/projects/$P/secrets/$S/versions?filter=state:ENABLED" | jq -r 'if .error then "error \(.error.status)" else "\((.versions // []) | length) enabled version(s)" end')"
done

echo "== Hosting"
get "https://firebasehosting.googleapis.com/v1beta1/sites/$P/channels/live" | jq -r 'if .error then "error: \(.error.status)" else "last release \(.release.releaseTime) \(.release.type)" end'
get "https://firebasehosting.googleapis.com/v1beta1/sites/$P/domains" | jq -r 'if .error then "domains error: \(.error.status)" else (.domains // [])[] | "domain \(.domainName) \(.status)" end'

echo "== Rules"
get "https://firebaserules.googleapis.com/v1/projects/$P/releases" > /tmp/releases.json
for R in cloud.firestore firebase.storage; do
  F=$([ "$R" = cloud.firestore ] && echo firestore.rules || echo storage.rules)
  git show origin/main:"$F" > /tmp/main.rules
  jq -r --arg r "$R" 'if .error then "error:\(.error.status)\t-" else (.releases // [])[] | select(.name|contains($r)) | [.rulesetName,.updateTime] | @tsv end' /tmp/releases.json | while IFS=$'\t' read -r SET UPDATED; do
    case $SET in projects/*) ;; *) echo "$R $SET"; continue;; esac
    get "https://firebaserules.googleapis.com/v1/$SET" | jq -r '.source.files[0].content' > /tmp/live.rules
    echo "$R ruleset ${SET##*/} updated $UPDATED: $(diff -wB /tmp/live.rules /tmp/main.rules | grep -c '^<') live line(s) not in main, $(diff -wB /tmp/live.rules "$F" | grep -c '^[<>]') line(s) differ from this branch"
  done
done

echo "== Firestore"
get "https://firestore.googleapis.com/v1/projects/$P/databases/(default)" | jq -r 'if .error then "error: \(.error.status)" else "\(.locationId) recovery=\(.pointInTimeRecoveryEnablement) window=\(.versionRetentionPeriod)" end'
get "https://firestore.googleapis.com/v1/projects/$P/databases/(default)/backupSchedules" | jq -r 'if .error then "backups error: \(.error.status)" else "\((.backupSchedules // []) | length) backup schedule(s)" end'

echo "== What the deploy account may do"
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' "https://cloudresourcemanager.googleapis.com/v1/projects/$P:testIamPermissions" \
  -d '{"permissions":["cloudfunctions.functions.create","cloudfunctions.functions.update","cloudfunctions.functions.setIamPolicy","run.services.setIamPolicy","iam.serviceAccounts.actAs","firebaserules.releases.update","datastore.indexes.create","datastore.databases.export","firebasehosting.sites.update","secretmanager.versions.get","secretmanager.secrets.setIamPolicy","cloudscheduler.jobs.create","eventarc.triggers.create","serviceusage.services.enable","resourcemanager.projects.setIamPolicy"]}' \
  | jq -r 'if .error then "error: \(.error.status)" else (.permissions // [])[] end'
