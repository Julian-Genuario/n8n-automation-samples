# Shared tooling for the samples

- `mock-services.mjs`: local stand-ins for Telegram Bot API, HubSpot CRM v3, an enrichment API, a generic CRM, a field-service CRM, Twilio SMS, Slack webhooks, Google Sheets API v4 (values get/append), a 3PL and an accounting API (both with Idempotency-Key), plus the demo screens under `/ui/`. Failures are injected with `/admin/mode?svc=<name>&mode=ok|flaky|down|slow|stale`.
- `build-workflows.mjs`: generates every workflow JSON and `credentials.demo.json` (fake values).
- `deploy.sh`: regenerates, imports into a local n8n and publishes all workflows.
- `testkit.mjs`: helpers used by each sample's `test-data/run-tests.mjs`.
- `video/record.cjs`: records the silent captioned demo video of each sample (Playwright, throwaway browser profile).

## Reproduce locally

```bash
# 1. Postgres (any 13+); the demo used embedded Postgres 17 on port 54329, db "samples"
psql -f ../01-telegram-booking-bot/schema.sql -f ../02-lead-intake-retries-dlq/schema.sql -f ../05-order-sync-partial-failure-recovery/schema.sql
# 2. n8n (tested on 2.49.9) on :5678 and the mocks on :5680
NODE_FUNCTION_ALLOW_BUILTIN=crypto npx n8n start &   # crypto: HMAC check in sample 05
node mock-services.mjs &
# 3. import + publish, then run the tests
bash deploy.sh
node ../01-telegram-booking-bot/test-data/run-tests.mjs
```
