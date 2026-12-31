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
echo "== Do the live functions answer (sent without signing in, so nothing runs)"
for F in enrich tmdbProxy captureBookmark retryExtraction; do
  echo "$F: $(curl -s -m 30 -o /tmp/answer.txt -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"data":{}}' "https://us-central1-$P.cloudfunctions.net/$F") $(tr -d '\n' < /tmp/answer.txt | sed 's/<[^>]*>/ /g' | cut -c1-160)"
done
echo "Billing: $(get "https://cloudbilling.googleapis.com/v1/projects/$P/billingInfo" | jq -r 'if .error then "unknown (\(.error.status))" else "enabled=\(.billingEnabled)" end')"

echo "== Does Google run paid services for this project (says why when it does not)"
get "https://run.googleapis.com/v2/projects/$P/locations/us-central1/services/enrich" | jq -r 'if .error then "Cloud Run: \(.error.status) \(.error.message|.[0:160])" else "Cloud Run enrich: \(.terminalCondition.state) \(.terminalCondition.reason // "") \(.terminalCondition.message // "" | .[0:200])" end'
for B in $(jq -r '[(.functions // [])[] | .buildConfig.source.storageSource.bucket // empty] | unique | .[]' /tmp/functions.json); do
  get "https://storage.googleapis.com/storage/v1/b/$B/o?maxResults=1" | jq -r 'if .error then "Function source storage: \(.error.code) \(.error.errors[0].reason) \(.error.message|.[0:160])" else "Function source storage: readable" end' | sed 's/[0-9]\{9,\}/<number>/g'
done

hide() { sed -E 's/[0-9]{9,}/<number>/g' | cut -c1-260; }
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' "https://cloudfunctions.googleapis.com/v2/projects/$P/locations/us-central1/functions:generateUploadUrl" | jq -r 'if .error then "New function upload: \(.error.status) \(.error.message)" else "New function upload: allowed" end' | hide
get "https://run.googleapis.com/v2/projects/$P/locations/us-central1/services/enrich/revisions?pageSize=1" | jq -r 'if .error then "Newest enrich revision: \(.error.status)" else .revisions[0] | "Newest enrich revision \(.createTime[0:10]):", (.conditions[] | "  \(.type) \(.state) \(.reason // .revisionReason // "") \(.message // "")") end' | hide
SINCE=$(date -u -d '-24 hours' +%FT%TZ); NOW=$(date -u +%FT%TZ)
curl -s -G -H "Authorization: Bearer $TOKEN" "https://monitoring.googleapis.com/v3/projects/$P/timeSeries" --data-urlencode 'filter=metric.type="run.googleapis.com/request_count"' --data-urlencode "interval.startTime=$SINCE" --data-urlencode "interval.endTime=$NOW" --data-urlencode 'aggregation.alignmentPeriod=3600s' --data-urlencode 'aggregation.perSeriesAligner=ALIGN_SUM' | jq -r 'if .error then "Requests in the last day: \(.error.status)" else "Requests in the last day:", ((.timeSeries // [])[] | . as $t | .points[] | "  \(.interval.endTime[0:16]) \($t.resource.labels.service_name) \($t.metric.labels.response_code) x\(.value.int64Value)") end' | sort | hide
for _ in 1 2 3; do sleep 30; echo "enrich again: $(curl -s -m 60 -o /tmp/answer.txt -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"data":{}}' "https://us-central1-$P.cloudfunctions.net/enrich") $(tr -d '\n' < /tmp/answer.txt | sed 's/<[^>]*>/ /g' | cut -c1-200)"; done

echo "== Web address the live functions use"
jq -r '[(.functions // [])[] | .serviceConfig.environmentVariables.APP_URL // empty] | unique | .[]' /tmp/functions.json

echo "== Runtime accounts and secrets the live functions use"
jq -r '[(.functions // [])[] | .serviceConfig.serviceAccountEmail] | unique | .[] | sub("^[0-9]+-"; "<number>-")' /tmp/functions.json
jq -r '[(.functions // [])[] | .serviceConfig.secretEnvironmentVariables // [] | .[].secret] | group_by(.) | .[] | "\(.[0]) used by \(length)"' /tmp/functions.json
jq -r '(.functions // [])[] | select(.state != "ACTIVE") | "\(.name|split("/")|last): \(.stateMessages // [] | map(.type) | join(","))"' /tmp/functions.json

echo "== Secrets"
for S in TMDB_API_KEY YOUTUBE_API_KEY GEMINI_API_KEY RESEND_API_KEY; do
  echo "$S: $(get "https://secretmanager.googleapis.com/v1/projects/$P/secrets/$S/versions?filter=state:ENABLED" | jq -r 'if .error then "error \(.error.status)" else "\((.versions // []) | length) enabled version(s)" end')"
done

echo "== Hosting"
get "https://firebasehosting.googleapis.com/v1beta1/sites/$P/channels/live" | jq -r 'if .error then "error: \(.error.status)" else "last release \(.release.releaseTime) \(.release.type)" end'
get "https://firebasehosting.googleapis.com/v1beta1/sites/$P/domains" | jq -r 'if .error then "domains error: \(.error.status)" else (.domains // [])[] | "domain \(.domainName) \(.status)" end'

echo "== Google sign-in"
# The provider also holds a client secret, so only the public client id and the on/off state are read out.
get "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/defaultSupportedIdpConfigs/google.com" | jq -r 'if .error then "error: \(.error.status)" else "enabled=\(.enabled // false) web client id \(.clientId)" end'
get "https://firebase.googleapis.com/v1beta1/projects/$P/androidApps" > /tmp/android.json
jq -r 'if .error then "error: \(.error.status)" elif .apps then .apps[] | "Android app \(.packageName) \(.appId)" else "no Android app registered" end' /tmp/android.json
jq -r '.apps[]?.name' /tmp/android.json | while read -r APP; do get "https://firebase.googleapis.com/v1beta1/$APP/sha" | jq -r '(.certificates // [])[] | "  \(.certType) \(.shaHash)"'; done

echo "== Rules"
get "https://firebaserules.googleapis.com/v1/projects/$P/releases" > /tmp/releases.json
for R in cloud.firestore firebase.storage; do
  F=$([ "$R" = cloud.firestore ] && echo firestore.rules || echo storage.rules)
  git show origin/main:"$F" > /tmp/main.rules
  jq -r --arg r "$R" 'if .error then "error:\(.error.status)\t-" else (.releases // [])[] | select(.name|contains($r)) | [.rulesetName,.updateTime] | @tsv end' /tmp/releases.json | while IFS=$'\t' read -r SET UPDATED; do
    case $SET in projects/*) ;; *) echo "$R $SET"; continue;; esac
    get "https://firebaserules.googleapis.com/v1/$SET" | jq -r '.source.files[0].content' > /tmp/live.rules
    echo "$R ruleset ${SET##*/} updated $UPDATED: $(diff -wB /tmp/live.rules /tmp/main.rules | grep -c '^<') live line(s) not in main, $(diff -wB /tmp/live.rules "$F" | grep -c '^[<>]') line(s) differ from this branch"
    MATCH=$(git log --all --format=%h -- "$F" | while read -r C; do git show "$C:$F" 2>/dev/null | diff -qwB /tmp/live.rules - >/dev/null && echo "$C" && break; done)
    echo "  same as commit: ${MATCH:-none in the history}"
  done
done

echo "== Firestore"
get "https://firestore.googleapis.com/v1/projects/$P/databases/(default)" | jq -r 'if .error then "error: \(.error.status)" else "\(.locationId) recovery=\(.pointInTimeRecoveryEnablement) window=\(.versionRetentionPeriod)" end'
get "https://firestore.googleapis.com/v1/projects/$P/databases/(default)/backupSchedules" | jq -r 'if .error then "backups error: \(.error.status)" else "\((.backupSchedules // []) | length) backup schedule(s)" end'

echo "== What the deploy account may not do"
gcloud config get-value account 2>/dev/null
ASK='{"permissions": ["cloudfunctions.functions.create", "cloudfunctions.functions.update", "cloudfunctions.functions.delete", "cloudfunctions.functions.setIamPolicy", "cloudfunctions.functions.sourceCodeSet", "cloudfunctions.operations.get", "run.services.get", "run.services.update", "run.services.setIamPolicy", "iam.serviceAccounts.actAs", "firebaserules.rulesets.create", "firebaserules.releases.update", "firebaserules.releases.create", "datastore.indexes.create", "datastore.indexes.list", "datastore.databases.get", "datastore.databases.export", "firebasehosting.sites.update", "secretmanager.secrets.get", "secretmanager.versions.get", "secretmanager.secrets.getIamPolicy", "secretmanager.secrets.setIamPolicy", "cloudscheduler.jobs.get", "cloudscheduler.jobs.create", "cloudscheduler.jobs.update", "eventarc.triggers.create", "eventarc.triggers.get", "serviceusage.services.get", "serviceusage.services.list", "serviceusage.services.enable", "serviceusage.services.use", "artifactregistry.repositories.get", "artifactregistry.repositories.update", "cloudbuild.builds.get", "pubsub.topics.create", "firebase.projects.get", "resourcemanager.projects.get", "resourcemanager.projects.getIamPolicy", "resourcemanager.projects.setIamPolicy", "firebaseextensions.instances.list", "runtimeconfig.configs.list", "logging.logEntries.list", "storage.buckets.get"]}'
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' "https://cloudresourcemanager.googleapis.com/v1/projects/$P:testIamPermissions" -d "$ASK" > /tmp/may.json
jq -r --argjson ask "$ASK" 'if .error then "error: \(.error.message)" else ($ask.permissions - (.permissions // []))[] end' /tmp/may.json
