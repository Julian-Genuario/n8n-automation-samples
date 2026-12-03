# 05 · Order sync that survives partial failures

A Shopify `orders/create` webhook fans out to two systems: a 3PL (create the shipment) and an accounting
system (create the invoice). Either one can rate-limit, time out or be down for an hour. The build makes sure that
every order ends up with exactly one shipment and one invoice, or a clear alert saying which step is stuck.

Video (1:52, screen only, captions instead of voice): https://drive.google.com/file/d/1i5yyR0rJvsZd2y65YfToASNnBHbWh0xi/view

![Steps sub-workflow](evidence/02_editor_steps.png)

## What it handles

| Situation | Behaviour |
|---|---|
| Forged or tampered webhook | HMAC-SHA256 of the raw body checked in constant time -> 401, nothing stored |
| Shopify re-delivers the same order | Order id claimed in Postgres -> 200 "duplicate", nothing runs twice |
| Shopify's 5 s timeout | Answered in ~100 ms, the steps run after the ack |
| 3PL returns 429 | 3 tries, 1.5 s apart |
| 3PL creates the shipment but answers after our timeout | Retry sends the same `Idempotency-Key` (`order-<id>-shipment`), the 3PL replays the first result: one shipment |
| Accounting down | Shipment still goes out, invoice step parked, `#ops` told it will auto-retry |
| Accounting back | Replay job (every 10 min) re-runs **only the missing step**; the 3PL is not called again |
| Still failing after 5 attempts | Status `needs_human`, `:sos:` alert, no more automatic retries |
| Bad data (no shipping address) | Stops at the mapping node with a clear message -> Error Trigger workflow -> `#ops-alerts` |

## Workflows

| File | Name | Role |
|---|---|---|
| `01_order_webhook.json` | Orders: Shopify webhook -> verify, dedupe, ack fast -> run steps | Entry point |
| `02_order_steps.json` | Orders: steps (3PL shipment + invoice), resumable | Sub-workflow; used by the webhook and by the replay |
| `03_retry_parked_orders.json` | Orders: retry parked orders (every 10 min) | Schedule + manual webhook for ops |
| `99_ops_error_alert.json` | Ops: error alert (Error Trigger -> Slack) | Anything unexpected, with workflow, node and execution id |

`schema.sql` has one table, `orders.sync`: one row per order with `shipment_id`, `invoice_id`, `status`
(`received` / `synced` / `parked` / `needs_human`), `attempts` and `last_error`. Each step writes its id as soon as it
succeeds, which is what makes re-runs safe.

## Naming convention

`<system>: <action> (<retry policy>)` for anything that calls out (`3PL: create shipment (3 tries)`,
`Accounting: create invoice (3 tries)`), a question for every IF (`Shipment missing?`, `Still pending?`) and a verb
for every DB write (`Save shipment id`, `Record 3PL error`, `Finalize status`). The execution list reads as a log.

## Run it

See [00-shared/README.md](../00-shared/README.md). This sample also needs:

```bash
psql -f schema.sql
export NODE_FUNCTION_ALLOW_BUILTIN=crypto   # the HMAC check uses node:crypto in a Code node
node test-data/run-tests.mjs                # 17 passed, 0 failed
```

The 3PL and accounting mocks (`00-shared/mock-services.mjs`) require `Authorization: Bearer` and an
`Idempotency-Key`, and can be switched to `flaky` (429 twice), `down` (503) or `commit-then-timeout`
(create, then answer after 6 s) with `/admin/mode?svc=3pl|accounting&mode=...`. Live view: `http://127.0.0.1:5680/ui/orders.html`.

For a real store: replace the secret in `Config` with your app's webhook secret (or an n8n variable), point
`tplApi` / `accountingApi` at the real APIs and attach their credentials. If an API has no idempotency keys, the
saved `shipment_id` still prevents duplicates from replays; only the "timeout after commit" case then needs a lookup
by order reference before retrying.
