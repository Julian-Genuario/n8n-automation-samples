# Lead intake with retries, fallbacks and a dead-letter queue (n8n)

A website or ad-form lead goes into a CRM, and failures are handled on every external call, not just
on the happy path.

| Situation | What happens | Caller gets |
|---|---|---|
| Valid new lead | validate -> dedupe -> enrich -> score -> CRM upsert -> (#sales ping if score >= 70) | `201 {crm_id, score}` |
| Enrichment API flaky (429) | node retries 3 times, 1.5 s apart | 201 |
| Enrichment API down | error output -> **domain-only fallback**, lead continues | 201 |
| Same email again the same day | dedupe table hit, CRM not called | `200 duplicate` |
| Bad payload | reasons listed, nothing downstream runs | `422 {errors}` |
| CRM down after 3 tries | error output -> **dead-letter table** + #ops warning | `202 {dead_letter_id}` |
| Dead letters waiting | replay workflow every 10 min; gives up after 5 attempts and escalates | - |
| Anything unexpected (DB gone, bug) | Error Trigger workflow posts workflow, node, message, execution id to #ops-alerts | 500 |

## Naming convention

`<system>: <action> (<policy>)`, for example `Enrich: company lookup (3 tries)`,
`CRM: upsert contact (3 tries)`, `Dead-letter: park lead for replay`, `202: accepted, queued`.
Respond nodes are named after the status code they return. You can read what an execution did from
the node list alone.

## Files

| Path | What |
|---|---|
| `workflows/01_lead_intake.json` | Webhook -> CRM with retries, fallback, dead-letter (18 nodes) |
| `workflows/02_replay_dead_letters.json` | Schedule (every 10 min) + manual webhook, replays the queue |
| `workflows/99_ops_error_alert.json` | Error Trigger -> Slack |
| `schema.sql` | `leads.seen` (idempotency) and `leads.dead_letter` |
| `test-data/leads.json` | Sample payloads (hot, regular, free-mail, unknown domain, invalid, parked) |
| `test-data/run-tests.mjs` | End-to-end test (20 checks) |
| `evidence/test-run.log` | Last run: 20 passed, 0 failed |
| [demo video](https://drive.google.com/file/d/1WwRrkVnVm_IgXc5GcfWgHOWOT3rFnEZe/view) | 2-min silent walkthrough: editor, naming, retry settings, failure handling |

## Setup

1. Run `schema.sql` on Postgres (any 13+).
2. Import the three JSON files. Set the error workflow of the first two to "Ops: error alert" (already in the JSON).
3. Credentials:

| Credential | n8n type | Notes |
|---|---|---|
| Postgres (local demo) | Postgres | any database with the schema |
| CRM API key (mock) | Header Auth | `x-api-key`; swap the HTTP node for the native HubSpot/Pipedrive/Close node if preferred |

4. Replace the mock URLs (`http://127.0.0.1:5680/...`) with the real enrichment API, CRM endpoint and Slack incoming-webhook URL.
5. Publish. Form endpoint: `POST <n8n>/webhook/lead-intake` with JSON `{name, email, phone, company, message, source, utm_campaign}`.

## How it was tested

Local n8n 2.49.9 + Postgres 17. Enrichment, CRM and Slack are a local mock
(`../00-shared/mock-services.mjs`) that can be switched to `flaky` (2 x 429 then OK), `down` (503)
or `slow`. `node test-data/run-tests.mjs` exercises every row of the table above, including the
replay while the CRM is still down (attempts bumped), the replay after recovery (queue drained), the
give-up-after-5 escalation and a real unexpected error (table renamed mid-run) caught by the error workflow.
