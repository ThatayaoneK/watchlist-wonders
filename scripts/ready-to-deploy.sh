#!/usr/bin/env bash
# Stops a live deploy unless billing is on, a finished Firestore backup exists and the deploy account has its roles.
set -uo pipefail
P=${1:?project id}
TOKEN=$(gcloud auth print-access-token) || exit 1
echo "::add-mask::$TOKEN"
get() { curl -s -H "Authorization: Bearer $TOKEN" "$1"; }
READY=0
say() { echo "$1: $2"; [ "$2" = yes ] || READY=1; }

say "Billing is on" "$(get "https://cloudbilling.googleapis.com/v1/projects/$P/billingInfo" | jq -r 'if .error then "unknown (\(.error.status))" elif .billingEnabled then "yes" else "no" end')"
# Firestore writes this file last, so it only exists once the export has finished.
say "Firestore is backed up" "$(get "https://storage.googleapis.com/storage/v1/b/$P-firestore-backup/o?prefix=before-deploy&maxResults=1000" | jq -r 'if .error then "no (\(.error.code))" elif any(.items[]?; .name | endswith(".overall_export_metadata")) then "yes" else "no" end')"
ASK='{"permissions":["iam.serviceAccounts.actAs","secretmanager.secrets.get","secretmanager.versions.get","cloudscheduler.jobs.create","datastore.indexes.create","serviceusage.services.enable"]}'
MISSING=$(curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' "https://cloudresourcemanager.googleapis.com/v1/projects/$P:testIamPermissions" -d "$ASK" | jq -r --argjson ask "$ASK" 'if .error then .error.status else ($ask.permissions - (.permissions // [])) | join(" ") end')
say "The deploy account has its roles" "$([ -z "$MISSING" ] && echo yes || echo "no, missing $MISSING")"
exit $READY
