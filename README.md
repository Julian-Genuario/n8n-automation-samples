# n8n automation samples

Five working n8n builds, each with the workflow JSON, a database schema where needed, an end-to-end
test script and screenshots of a real run. External services (Telegram, HubSpot, Twilio, a CRM,
Slack, Google Sheets, a 3PL, an accounting API) are replaced by local mocks that use the same request and response shapes, so everything
here runs on a laptop and no real credentials are involved.

| Sample | What it shows | Tests |
|---|---|---|
| [01 - Telegram booking bot](01-telegram-booking-bot/) | Postgres slot locking (no double bookings, even on a race), conversation state kept in the DB, HubSpot sync without duplicates (409 handling + outbox if HubSpot is down), Telegram re-delivery ignored | 18 passed |
| [02 - Lead intake with retries and a dead-letter queue](02-lead-intake-retries-dlq/) | Validation, dedupe, enrichment with retries and a fallback, CRM upsert with retries, dead-letter table + #ops alert when the CRM is down, replay workflow, Error Trigger workflow | 20 passed |
| [03 - After-hours missed call follow-up](03-after-hours-missed-call-followup/) | Missed call -> text-back in seconds -> CRM lead -> reply triage (emergency / booking / STOP) -> one follow-up -> morning digest for the owner | 16 passed |
| [04 - Comprobantes de pago en PDF -> Google Sheets](04-pdf-pagos-a-google-sheets/) (en español) | Reads the payment table from a PDF, matches each row against a "Referencias" sheet (values computed by its formulas), appends matches to "Pagos" in one batch and everything else to "Revisión" with the reason; duplicates ignored by tracking key; scanned PDFs flagged for OCR; production variant with the Google Sheets OAuth2 credential | 20 passed |
| [05 - Order sync that survives partial failures](05-order-sync-partial-failure-recovery/) | Shopify webhook with HMAC check and fast ack -> 3PL shipment + accounting invoice as resumable steps; idempotency keys on retries (timeout after commit = still one shipment), parked steps replayed every 10 min without redoing finished ones, needs-a-human after 5 attempts | 17 passed |

Demo videos (about 2 minutes each, screen only, captions instead of voice):

- 01 booking bot: https://drive.google.com/file/d/1NEPfi1N_9XO9CFMTsqTpLivMnbHoLyQ2/view
- 02 lead intake: https://drive.google.com/file/d/1WwRrkVnVm_IgXc5GcfWgHOWOT3rFnEZe/view
- 03 missed calls: https://drive.google.com/file/d/1qWljj_X7I34eoKuGELEl_rsOR8iw2tsZ/view
- 04 PDF de pagos -> Google Sheets: https://drive.google.com/file/d/1-bm7gDpQGjZq-hjGzgHg21nEkNQqo9xr/view
- 05 order sync: https://drive.google.com/file/d/1i5yyR0rJvsZd2y65YfToASNnBHbWh0xi/view

## Layout

```
00-shared/        mocks, workflow generator, deploy script, test helpers, video recorder
0N-<sample>/
  workflows/      n8n workflow JSON (import with "Import from file" or `n8n import:workflow`)
  schema.sql      Postgres tables (samples 01, 02 and 05)
  test-data/      run-tests.mjs: end-to-end checks against the live webhooks
  evidence/       test-run.log + screenshots from the last run
```

See [00-shared/README.md](00-shared/README.md) to run everything locally. Tested on n8n 2.49.9 and
Postgres 17. All credentials in `00-shared/credentials.demo.json` are fake values for the local mocks.

Author: Julián Genuario (Buenos Aires, GMT-3).
