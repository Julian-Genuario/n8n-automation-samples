# Telegram booking bot: Postgres slot locking + stateful conversation + HubSpot sync (n8n)

A booking and lead-intake flow driven by Telegram (or any webhook), with the backend logic in n8n.
It covers three things that usually break in booking bots:

1. **Double bookings are impossible at the database level.** A Postgres exclusion constraint
   (`EXCLUDE USING gist (resource WITH =, slot WITH &&) WHERE (status = 'confirmed')`) rejects
   overlapping bookings even when two people confirm the same slot in the same millisecond.
   Cancelled rows fall outside the `WHERE`, so they never block availability.
2. **State continuity.** The conversation state lives in Postgres (`booking.sessions`). When a slot
   is taken, the user stays in `awaiting_slot` and immediately gets the three closest open slots.
   Nobody has to start over.
3. **Clean CRM sync.** HubSpot has no reliable upsert by email, so the flow searches by email, then
   updates or creates. If a parallel submission created the contact in between, the `409 Contact
   already exists. Existing ID: N` response is parsed and the contact is updated. If HubSpot is down
   after 3 retries, the sync goes to `booking.crm_outbox` and the booking is still confirmed.

Telegram re-delivers webhooks that are not answered quickly; each `update_id` is claimed once in
`booking.processed_updates`, so repeats are ignored.

## Files

| Path | What |
|---|---|
| `workflows/01_booking_bot.json` | The main workflow (27 nodes incl. a sticky note) |
| `workflows/99_ops_error_alert.json` | Error Trigger workflow: posts any failure to Slack |
| `schema.sql` | Tables + exclusion constraint (Postgres 13+, needs `btree_gist`) |
| `test-data/run-tests.mjs` | End-to-end test against the live webhook (18 checks) |
| `evidence/test-run.log` | Output of the last test run (18 passed, 0 failed) |
| [demo video](https://drive.google.com/file/d/1NEPfi1N_9XO9CFMTsqTpLivMnbHoLyQ2/view) | 2-min silent screen recording with captions |
| `evidence/*.png` | Screenshots of the editor, node config, chat test and execution |

## Flow

```
Telegram webhook -> Config -> Parse update -> Claim update_id + load session -> First delivery?
  -> Decide next step (state machine) -> Route by action
       reply       -> Save state + reply text -> Telegram: sendMessage
       list_slots  -> Find open slots -> Format slot menu -> (save + reply)
       book        -> Insert booking (DB blocks overlaps) -> Slot locked?
                         yes -> HubSpot: search by email -> exists? update : create (409 -> update)
                                (any HubSpot failure -> outbox) -> Build confirmation -> (save + reply)
                         no  -> Find nearest open slots -> Offer alternatives (keep state) -> (save + reply)
       cancel      -> Cancel latest booking -> Cancellation reply -> (save + reply)
```

Conversation: `/start` -> email -> slot menu -> reply with a time (`10:00`) -> confirmation. `/cancel` cancels the latest booking.

## Setup

1. Run `schema.sql` on your Postgres.
2. Import both JSON files in n8n (Workflows -> Import from file), or `n8n import:workflow --input=...`.
3. Create the credentials below and select them in the Postgres and HubSpot nodes.
4. In the **Config** node set:
   - `telegramApi` = `https://api.telegram.org/bot<YOUR_BOT_TOKEN>`
   - `hubspotApi` = `https://api.hubapi.com`
   - `resource` (room / chair / staff member) and the `bookingDate` rule.
5. Point the bot to the webhook: `https://api.telegram.org/bot<TOKEN>/setWebhook?url=<n8n>/webhook/tg-booking`.
6. Publish (activate) both workflows. Set "Ops: error alert" as the error workflow (already set in the JSON).

Opening hours (09:00-16:00, 1-hour slots) are in the SQL of the three slot nodes; change them there
or move them to Config if each resource has its own hours.

### Credentials (the demo ones are fake)

| Credential | n8n type | Demo value |
|---|---|---|
| Postgres (local demo) | Postgres | `127.0.0.1:54329`, db `samples` |
| HubSpot private app token (mock) | Header Auth | `Authorization: Bearer pat-na1-...` (scope `crm.objects.contacts.read/write`) |
| Telegram bot token | in Config URL | `TEST-TOKEN` |

## How it was tested

Everything ran on a local n8n 2.49.9 with a local Postgres 17. Telegram's Bot API and HubSpot's
CRM v3 contacts API were replaced by a local mock (`../00-shared/mock-services.mjs`) that
copies the real request/response shapes, including the 409 body. Failures are injected on demand.

`node test-data/run-tests.mjs` checks: email validation, the 10:00 race (exactly one winner, the
other gets alternatives and books 11:00 in the same chat), duplicate `update_id`, one HubSpot
contact per email across repeat bookings, the 409 path (stale search), HubSpot outage -> outbox,
out-of-hours request, and cancel -> slot open again.
