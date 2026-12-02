# After-hours missed call -> instant text-back -> triage -> follow-up (n8n)

For a business that says "we miss calls after 5 pm and on weekends" (plumbing, HVAC, dental,
any home-services or appointment business). Example data: a plumbing company in Austin, TX.

1. **Missed call -> text-back** (`01_missed_call_text_back.json`). The phone system (Twilio,
   RingCentral, Aircall...) posts the missed call. The flow checks business hours in the business
   time zone, looks the caller up in the CRM, texts back within seconds (wording depends on
   open/closed and known/new caller), and creates or merges a CRM lead. Repeat calls merge into the
   same open lead and are not texted twice. If nobody replies, it sends **one** follow-up after a wait
   (25 s in the demo, 15 min in production) and stops.
2. **Reply triage** (`02_sms_reply_triage.json`). Inbound SMS -> classified as emergency / booking /
   opt-out / other with keyword rules (free and predictable; an LLM node can replace that one node).
   Emergency: on-call tech paged by SMS, #dispatch alert, caller told help is coming, lead ->
   dispatching. Booking: booking link. `STOP`: unsubscribed and lead closed. Other: office calls after 8 am.
3. **Morning digest** (`03_morning_digest.json`). Weekdays 07:45: overnight missed calls, what each
   caller wanted and what was already handled, posted to Slack.
4. `99_ops_error_alert.json`: any failure -> Slack.

Every HTTP call retries 3 times. Answered calls and numbers that are not valid US mobiles are ignored.

## Files

| Path | What |
|---|---|
| `workflows/*.json` | The 4 workflows |
| `test-data/run-tests.mjs` | End-to-end test (16 checks) |
| `evidence/test-run.log` | Last run: 16 passed, 0 failed |
| [demo video](https://drive.google.com/file/d/1qWljj_X7I34eoKuGELEl_rsOR8iw2tsZ/view) | 2-min silent walkthrough with captions |
| `evidence/*.png` | Screenshots |

## Setup

1. Import the 4 JSON files.
2. Edit the **Config** node (same fields in each workflow): `timezone`, `openHour`, `closeHour`,
   `businessName`, `businessPhone`, `onCallPhone`, `bookingLink`, `twilioApi`
   (`https://api.twilio.com/2010-04-01/Accounts/<SID>`), `fsmApi` (CRM base URL), `slackWebhook`.
3. Credentials:

| Credential | n8n type | Notes |
|---|---|---|
| Twilio account SID + token (mock) | Basic Auth | SID as user, auth token as password |
| CRM | none in the demo | add Header Auth / OAuth for the real CRM (ServiceTitan, Jobber, HubSpot...) and map the 4 CRM calls: find customer by phone, create/merge lead, read lead, update lead |

4. In Twilio, set the number's status callback for missed calls to `<n8n>/webhook/missed-call`
   and the messaging webhook to `<n8n>/webhook/sms-inbound`.
5. Change the Wait node to 15 min and publish.

## How it was tested

Local n8n 2.49.9. Twilio, the CRM and Slack are a local mock (`../00-shared/mock-services.mjs`)
that follows the real request shapes (Twilio form-encoded `Messages.json` with Basic auth).
`node test-data/run-tests.mjs` covers: Tuesday 21:40 new caller (closed wording, lead created),
Saturday known customer greeted by name + emergency reply, daytime call + booking reply, STOP,
answered call / invalid number ignored, repeat call merged without a second text, one follow-up only
for the caller who did not reply, and the morning digest.
