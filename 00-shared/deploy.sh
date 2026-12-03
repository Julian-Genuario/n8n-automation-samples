#!/usr/bin/env bash
# Regenerate the workflow JSON, import it into the local n8n and (re)activate everything.
# Usage: bash deploy.sh            (n8n must be running on :5678, owner demo@local.test)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -n "${N8N_ENV_FILE:-}" ] && source "$N8N_ENV_FILE"  # optional env for the n8n CLI
node "$HERE/build-workflows.mjs"
IMP="${TMPDIR:-/tmp}/n8n-import"; rm -rf "$IMP"; mkdir -p "$IMP"
cp "$HERE"/../0[12345]-*/workflows/0*.json "$IMP"/; rm -f "$IMP"/*PRODUCCION*
cp "$HERE"/../01-telegram-booking-bot/workflows/99_ops_error_alert.json "$IMP"/
n8n import:credentials --input="$HERE/credentials.demo.json" 2>&1 | grep -i "imported" || true
n8n import:workflow --separate --input="$IMP" 2>&1 | grep -i "imported\|error" || true
J="${TMPDIR:-/tmp}/n8n-cookies.txt"
curl -s -c $J -X POST http://127.0.0.1:5678/rest/login -H "content-type: application/json" \
  -d '{"emailOrLdapLoginId":"demo@local.test","password":"DemoN8n2026!"}' > /dev/null
for id in OpsErrorAlert001 BookingBot000001 LeadIntake000001 DlqReplay0000001 MissedCall000001 SmsReply00000001 MorningDigest001 PagosPdfSheets01 OrderSteps000001 OrderWebhook0001 OrderReplay00001; do
  curl -s -b $J -X POST http://127.0.0.1:5678/rest/workflows/$id/deactivate -H 'content-type: application/json' -d '{}' > /dev/null || true
  v=$(curl -s -b $J http://127.0.0.1:5678/rest/workflows/$id | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).data.versionId))")
  a=$(curl -s -b $J -X POST http://127.0.0.1:5678/rest/workflows/$id/activate -H 'content-type: application/json' -d "{\"versionId\":\"$v\"}" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log(j.data?j.data.active:s.slice(0,200))}catch{console.log(s.slice(0,200))}})")
  echo "$id active=$a"
done
