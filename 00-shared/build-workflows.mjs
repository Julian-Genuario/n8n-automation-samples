// Generates the n8n workflow JSON files for the three samples.
// node build-workflows.mjs  ->  writes NN-*/workflows/*.json and 00-shared/credentials.demo.json
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = 'http://127.0.0.1:5680';

const CRED = {
  pg: { id: 'PgLocalDemo00001', name: 'Postgres (local demo)' },
  hubspot: { id: 'HubspotMock00001', name: 'HubSpot private app token (mock)' },
  crm: { id: 'CrmApiKeyMock001', name: 'CRM API key (mock)' },
  twilio: { id: 'TwilioMock000001', name: 'Twilio account SID + token (mock)' },
  sheets: { id: 'GSheetsBearer001', name: 'Google Sheets bearer (mock)' },
  gsheets: { id: 'GSheetsOAuth2001', name: 'Google Sheets account' },
  tpl: { id: 'TplApiKeyMock001', name: '3PL API key (mock)' },
  acct: { id: 'AcctApiKeyMock01', name: 'Accounting API key (mock)' },
};
const ERROR_WF = 'OpsErrorAlert001';

// ---------------------------------------------------------------- helpers
function W(id, name, tags = []) {
  const nodes = [], connections = {};
  const api = {
    nodes, connections,
    add(name, type, typeVersion, parameters, position, extra = {}) {
      nodes.push({ id: crypto.randomUUID(), name, type, typeVersion, position, parameters, ...extra });
      return name;
    },
    // link(from, to, outputIndex=0)
    link(from, to, out = 0) {
      connections[from] ??= { main: [] };
      while (connections[from].main.length <= out) connections[from].main.push([]);
      connections[from].main[out].push({ node: to, type: 'main', index: 0 });
    },
    json(extraSettings = {}) {
      return { id, name, active: false, nodes, connections, pinData: {},
        settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all', saveDataErrorExecution: 'all', saveManualExecutions: true, errorWorkflow: ERROR_WF, ...extraSettings },
        meta: { templateCredsSetupCompleted: true } };
    },
  };
  return api;
}
const pg = (query, params, extra = {}) => ({
  type: 'n8n-nodes-base.postgres', v: 2.6,
  p: { operation: 'executeQuery', query, options: params ? { queryReplacement: params } : {} },
  extra: { credentials: { postgres: CRED.pg }, ...extra },
});
const code = (js) => ({ type: 'n8n-nodes-base.code', v: 2, p: { jsCode: js.trim() } });
const ifBool = (expr) => ({ type: 'n8n-nodes-base.if', v: 2.2, p: {
  conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
    conditions: [{ id: crypto.randomUUID(), leftValue: expr, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' },
  looseTypeValidation: true, options: {} } });
const retry = (n = 3, wait = 1000) => ({ retryOnFail: true, maxTries: n, waitBetweenTries: wait });
function http({ method = 'POST', url, auth, json, form, query, headers, timeout = 5000 }) {
  const p = { method, url, options: { timeout } };
  if (['hubspot', 'crm', 'sheets', 'tpl', 'acct'].includes(auth)) { p.authentication = 'genericCredentialType'; p.genericAuthType = 'httpHeaderAuth'; }
  if (auth === 'gsheets') { p.authentication = 'predefinedCredentialType'; p.nodeCredentialType = 'googleSheetsOAuth2Api'; }
  if (headers) { p.sendHeaders = true; p.headerParameters = { parameters: Object.entries(headers).map(([name, value]) => ({ name, value })) }; }
  if (auth === 'twilio') { p.authentication = 'genericCredentialType'; p.genericAuthType = 'httpBasicAuth'; }
  if (json) { p.sendBody = true; p.specifyBody = 'json'; p.jsonBody = json; }
  if (form) { p.sendBody = true; p.contentType = 'form-urlencoded'; p.bodyParameters = { parameters: Object.entries(form).map(([name, value]) => ({ name, value })) }; }
  if (query) { p.sendQuery = true; p.queryParameters = { parameters: Object.entries(query).map(([name, value]) => ({ name, value })) }; }
  const credentials = ['sheets', 'tpl', 'acct'].includes(auth) ? { httpHeaderAuth: CRED[auth] } : auth === 'gsheets' ? { googleSheetsOAuth2Api: CRED.gsheets } :
    auth === 'hubspot' ? { httpHeaderAuth: CRED.hubspot } : auth === 'crm' ? { httpHeaderAuth: CRED.crm } : auth === 'twilio' ? { httpBasicAuth: CRED.twilio } : undefined;
  return { type: 'n8n-nodes-base.httpRequest', v: 4.2, p, extra: credentials ? { credentials } : {} };
}
function put(w, name, spec, pos, extra = {}) { return w.add(name, spec.type, spec.v, spec.p, pos, { ...(spec.extra || {}), ...extra }); }
const webhook = (pathName, responseMode = 'onReceived') => ({ type: 'n8n-nodes-base.webhook', v: 2,
  p: { httpMethod: 'POST', path: pathName, responseMode, options: {} }, extra: { webhookId: crypto.randomUUID() } });
const respond = (code, bodyExpr) => ({ type: 'n8n-nodes-base.respondToWebhook', v: 1.1,
  p: { respondWith: 'json', responseBody: bodyExpr, options: { responseCode: code } } });
const sticky = (w, text, pos, width = 340, height = 220, color = 7) =>
  w.add('Note ' + crypto.randomUUID().slice(0, 4), 'n8n-nodes-base.stickyNote', 1, { content: text, width, height, color }, pos);
function setFields(fields) {
  return { type: 'n8n-nodes-base.set', v: 3.4, p: { mode: 'manual', includeOtherFields: true, include: 'all',
    assignments: { assignments: Object.entries(fields).map(([name, value]) => ({ id: crypto.randomUUID(), name, value, type: typeof value === 'number' ? 'number' : 'string' })) }, options: {} } };
}
function write(dir, file, obj) {
  const f = path.join(ROOT, dir, 'workflows', file);
  fs.writeFileSync(f, JSON.stringify(obj, null, 2));
  console.log('wrote', path.relative(ROOT, f), obj.nodes.length, 'nodes');
}

// ======================================================================
// Shared: error workflow (copied into each sample folder)
// ======================================================================
function errorWorkflow() {
  const w = W(ERROR_WF, 'Ops: error alert (Error Trigger -> Slack)', ['ops']);
  put(w, 'On any workflow error', { type: 'n8n-nodes-base.errorTrigger', v: 1, p: {} }, [0, 0]);
  put(w, 'Slack: post to #ops-alerts', { ...http({ url: `${MOCK}/slack/webhook`,
    json: `={{ JSON.stringify({ text: ':rotating_light: Workflow "' + $json.workflow.name + '" failed at node "' + ($json.execution.lastNodeExecuted || '?') + '": ' + ($json.execution.error?.message || 'unknown error') + ' | execution ' + $json.execution.id }) }}` }) },
    [260, 0], retry(3, 2000));
  w.link('On any workflow error', 'Slack: post to #ops-alerts');
  const j = w.json(); delete j.settings.errorWorkflow; return j;
}

// ======================================================================
// 01  Telegram booking bot: Postgres slot locking + state + HubSpot sync
// ======================================================================
function booking() {
  const w = W('BookingBot000001', 'Booking bot: Telegram -> Postgres (slot lock) -> HubSpot', ['sample', 'booking']);
  const Y = 0;
  put(w, 'Telegram webhook', webhook('tg-booking'), [0, Y]);
  put(w, 'Config', setFields({
    telegramApi: `${MOCK}/telegram/botTEST-TOKEN`,
    hubspotApi: `${MOCK}/hubspot`,
    resource: 'room-1',
    bookingDate: "={{ $now.setZone('America/New_York').plus({ days: 1 }).toFormat('yyyy-MM-dd') }}",
  }), [200, Y]);
  put(w, 'Parse Telegram update', code(`
// One Telegram update in, one clean item out. Non-message updates are ignored.
const cfg = $input.first().json;
const u = cfg.body || {};
const msg = u.message || u.edited_message;
if (!msg || !msg.chat) return [];
return [{ json: {
  update_id: u.update_id,
  chat_id: msg.chat.id,
  name: (msg.from && msg.from.first_name) || 'there',
  text: String(msg.text || '').trim(),
  telegramApi: cfg.telegramApi, hubspotApi: cfg.hubspotApi,
  resource: cfg.resource, bookingDate: cfg.bookingDate,
} }];`), [400, Y]);
  put(w, 'Claim update_id + load session', pg(`-- Idempotency + state in one round trip.
-- Telegram re-sends an update if it does not get a fast 200: the second copy is ignored.
WITH claim AS (
  INSERT INTO booking.processed_updates (update_id) VALUES ($1)
  ON CONFLICT DO NOTHING RETURNING update_id
), sess AS (
  INSERT INTO booking.sessions (chat_id, name) VALUES ($2, $3)
  ON CONFLICT (chat_id) DO UPDATE SET name = EXCLUDED.name
  RETURNING state, email
)
SELECT EXISTS (SELECT 1 FROM claim) AS first_delivery, sess.state, sess.email FROM sess;`,
    '={{ [$json.update_id, $json.chat_id, $json.name] }}'), [600, Y]);
  put(w, 'First delivery?', ifBool('={{ $json.first_delivery }}'), [800, Y]);
  put(w, 'Ignore Telegram re-delivery', { type: 'n8n-nodes-base.noOp', v: 1, p: {} }, [1000, Y + 180]);
  put(w, 'Decide next step (state machine)', code(`
// Conversation state lives in Postgres, so a conflict never forces the user to start over.
const u = $('Parse Telegram update').first().json;
const s = $input.first().json;
const text = u.text, lower = text.toLowerCase();
const emailRe = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/;
const out = { action: 'reply', reply: null, nextState: s.state, email: s.email, requestedStart: null };

if (lower === '/cancel') {
  out.action = 'cancel';
} else if (lower === '/start' || s.state === 'new') {
  if (s.email) { out.action = 'list_slots'; out.nextState = 'awaiting_slot'; }
  else { out.reply = 'Hi ' + u.name + '! I can book you a slot for ' + u.bookingDate + '.\\nWhat is your email?'; out.nextState = 'awaiting_email'; }
} else if (s.state === 'awaiting_email') {
  if (emailRe.test(text)) { out.email = lower; out.action = 'list_slots'; out.nextState = 'awaiting_slot'; }
  else out.reply = 'That does not look like an email. Try again, e.g. ana@example.com';
} else if (s.state === 'awaiting_slot') {
  const m = text.match(/^(\\d{1,2})(?::(\\d{2}))?$/);
  if (m && +m[1] < 24) { out.action = 'book'; out.requestedStart = u.bookingDate + ' ' + m[1].padStart(2, '0') + ':' + (m[2] || '00'); }
  else out.action = 'list_slots';
} else {
  out.reply = 'You already have a booking. Send /start to book another slot or /cancel to cancel it.';
}
return [{ json: { ...u, ...out } }];`), [1000, Y - 20]);
  put(w, 'Route by action', { type: 'n8n-nodes-base.switch', v: 3.2, p: {
    rules: { values: ['reply', 'list_slots', 'book', 'cancel'].map(a => ({
      conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{ id: crypto.randomUUID(), leftValue: '={{ $json.action }}', rightValue: a, operator: { type: 'string', operation: 'equals' } }], combinator: 'and' },
      renameOutput: true, outputKey: a })) }, options: {} } }, [1220, Y - 20]);

  // list slots
  put(w, 'Find open slots', pg(`SELECT to_char(s, 'HH24:MI') AS label
FROM generate_series($1::date + time '09:00', $1::date + time '16:00', interval '1 hour') AS s
WHERE NOT EXISTS (
  SELECT 1 FROM booking.bookings b
  WHERE b.resource = $2 AND b.status = 'confirmed'
    AND b.slot && tsrange(s, s + interval '1 hour'))
ORDER BY s;`, '={{ [$json.bookingDate, $json.resource] }}', { alwaysOutputData: true }), [1480, Y - 140]);
  put(w, 'Format slot menu', code(`
const d = $('Decide next step (state machine)').first().json;
const labels = $input.all().map(i => i.json.label).filter(Boolean);
const reply = labels.length
  ? 'Open slots on ' + d.bookingDate + ':\\n' + labels.join('  ') + '\\nReply with a time, e.g. ' + labels[0]
  : 'Sorry, ' + d.bookingDate + ' is fully booked. Send /start tomorrow to see new slots.';
return [{ json: { ...d, reply, nextState: 'awaiting_slot' } }];`), [1700, Y - 140]);

  // book
  put(w, 'Insert booking (DB blocks overlaps)', pg(`-- The exclusion constraint no_double_booking does the locking.
-- Two people confirming 10:00 at the same instant: one row wins, the other gets NULL.
WITH req AS (SELECT $4::timestamp AS t),
ok AS (SELECT t, (t::time BETWEEN time '09:00' AND time '16:00' AND date_trunc('hour', t) = t) AS within_hours FROM req),
ins AS (
  INSERT INTO booking.bookings (chat_id, email, resource, slot)
  SELECT $1, $2, $3, tsrange(t, t + interval '1 hour') FROM ok WHERE within_hours
  ON CONFLICT ON CONSTRAINT no_double_booking DO NOTHING
  RETURNING id
)
SELECT (SELECT id FROM ins) AS booking_id, (SELECT within_hours FROM ok) AS within_hours;`,
    '={{ [$json.chat_id, $json.email, $json.resource, $json.requestedStart] }}'), [1480, Y + 40]);
  put(w, 'Slot locked for this user?', ifBool('={{ !!$json.booking_id }}'), [1700, Y + 40]);
  put(w, 'Find nearest open slots', pg(`SELECT to_char(s, 'HH24:MI') AS label
FROM generate_series($1::date + time '09:00', $1::date + time '16:00', interval '1 hour') AS s
WHERE NOT EXISTS (
  SELECT 1 FROM booking.bookings b
  WHERE b.resource = $2 AND b.status = 'confirmed' AND b.slot && tsrange(s, s + interval '1 hour'))
ORDER BY abs(extract(epoch FROM s - $3::timestamp)), s
LIMIT 3;`, "={{ [$('Decide next step (state machine)').first().json.bookingDate, $('Decide next step (state machine)').first().json.resource, $('Decide next step (state machine)').first().json.requestedStart] }}", { alwaysOutputData: true }), [1920, Y + 200]);
  put(w, 'Offer alternatives (keep state)', code(`
// Same conversation, same state: the user just picks another time.
const d = $('Decide next step (state machine)').first().json;
const b = $('Insert booking (DB blocks overlaps)').first().json;
const labels = $input.all().map(i => i.json.label).filter(Boolean);
const time = d.requestedStart.slice(11);
const why = b.within_hours ? 'Sorry, ' + time + ' was just taken.' : time + ' is outside our hours (on the hour, 09:00 to 16:00).';
const reply = labels.length ? why + '\\nClosest open slots: ' + labels.join(', ') + '\\nReply with one of them.' : why + ' The day is now fully booked.';
return [{ json: { ...d, reply, nextState: 'awaiting_slot' } }];`), [2140, Y + 200]);

  // HubSpot upsert by email
  const hsBody = `={{ JSON.stringify({ properties: { email: $('Decide next step (state machine)').first().json.email, firstname: $('Decide next step (state machine)').first().json.name, last_booking: $('Decide next step (state machine)').first().json.requestedStart, lifecyclestage: 'lead' } }) }}`;
  put(w, 'HubSpot: search contact by email', http({ url: `={{ $('Decide next step (state machine)').first().json.hubspotApi }}/crm/v3/objects/contacts/search`, auth: 'hubspot',
    json: `={{ JSON.stringify({ filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: $('Decide next step (state machine)').first().json.email }] }], properties: ['email', 'firstname'], limit: 1 }) }}` }),
    [1920, Y - 20], { ...retry(3, 1000), onError: 'continueErrorOutput' });
  put(w, 'Contact exists?', ifBool('={{ $json.total > 0 }}'), [2140, Y - 20]);
  put(w, 'HubSpot: create contact', http({ url: `={{ $('Decide next step (state machine)').first().json.hubspotApi }}/crm/v3/objects/contacts`, auth: 'hubspot', json: hsBody }),
    [2360, Y + 60], { ...retry(3, 1000), onError: 'continueErrorOutput' });
  put(w, 'Resolve contact id (search hit or 409)', code(`
// HubSpot has no reliable upsert by email: search first, and if a parallel
// submission created the contact in between, the 409 body carries the existing id.
const out = [];
for (const i of $input.all()) {
  const j = i.json;
  const fromSearch = j.results && j.results[0] && j.results[0].id;
  const m = JSON.stringify(j).match(/Existing ID: (\\d+)/);
  const id = fromSearch || (m && m[1]);
  if (id) out.push({ json: { contact_id: id } });
  else out.push({ json: { contact_id: null, crm_error: JSON.stringify(j.error || j).slice(0, 300) } });
}
return out;`), [2580, Y - 40]);
  put(w, 'Have a contact id?', ifBool('={{ !!$json.contact_id }}'), [2800, Y - 40]);
  put(w, 'HubSpot: update contact', http({ method: 'PATCH', url: `={{ $('Decide next step (state machine)').first().json.hubspotApi }}/crm/v3/objects/contacts/{{ $json.contact_id }}`, auth: 'hubspot', json: hsBody }),
    [3020, Y - 60], { ...retry(3, 1000), onError: 'continueErrorOutput' });
  put(w, 'Park CRM sync in outbox', pg(`INSERT INTO booking.crm_outbox (email, payload, last_error)
VALUES ($1, $2::jsonb, $3) RETURNING id;`,
    "={{ [$('Decide next step (state machine)').first().json.email, JSON.stringify({ email: $('Decide next step (state machine)').first().json.email, last_booking: $('Decide next step (state machine)').first().json.requestedStart }), String($json.crm_error || ($json.error && $json.error.message) || 'HubSpot unavailable').slice(0, 300)] }}"),
    [3020, Y + 160], { executeOnce: true });
  put(w, 'Build confirmation', code(`
const d = $('Decide next step (state machine)').first().json;
const b = $('Insert booking (DB blocks overlaps)').first().json;
const reply = 'Booked! ' + d.requestedStart.slice(11) + ' on ' + d.bookingDate + ' (booking #' + b.booking_id + ').\\nSend /cancel if your plans change.';
return [{ json: { ...d, reply, nextState: 'booked' } }];`), [3240, Y + 40]);

  // cancel
  put(w, 'Cancel latest booking', pg(`-- Cancelled rows fall outside the constraint's WHERE, so the slot frees up immediately.
UPDATE booking.bookings SET status = 'cancelled', cancelled_at = now()
WHERE id = (SELECT id FROM booking.bookings WHERE chat_id = $1 AND status = 'confirmed' ORDER BY created_at DESC LIMIT 1)
RETURNING id, to_char(lower(slot), 'HH24:MI') AS label;`, '={{ [$json.chat_id] }}', { alwaysOutputData: true }), [1480, Y + 380]);
  put(w, 'Cancellation reply', code(`
const d = $('Decide next step (state machine)').first().json;
const c = $input.first().json;
const reply = c.id ? 'Cancelled booking #' + c.id + ' (' + c.label + '). That slot is open again. Send /start to book a new one.' : 'You have no active booking. Send /start to book.';
return [{ json: { ...d, reply, nextState: 'new' } }];`), [1700, Y + 380]);

  // common tail
  put(w, 'Save state + reply text', pg(`UPDATE booking.sessions
SET state = $2, email = COALESCE($3, email), updated_at = now()
WHERE chat_id = $1
RETURNING chat_id, state, $4::text AS reply, $5::text AS telegram_api;`,
    '={{ [$json.chat_id, $json.nextState, $json.email, $json.reply, $json.telegramApi] }}'), [3460, Y + 200]);
  put(w, 'Telegram: sendMessage', http({ url: '={{ $json.telegram_api }}/sendMessage', json: '={{ JSON.stringify({ chat_id: $json.chat_id, text: $json.reply }) }}' }),
    [3680, Y + 200], retry(3, 1000));

  sticky(w, '## Booking bot\nTelegram (or any webhook) -> n8n -> Postgres -> HubSpot.\n\n1. **Idempotent**: `update_id` claimed once, re-deliveries ignored.\n2. **No double bookings**: Postgres exclusion constraint, cancelled rows never block.\n3. **State continuity**: on a conflict the user stays in `awaiting_slot` and gets the closest open slots.\n4. **Clean CRM sync**: search by email -> update, else create; a 409 race reuses the existing id. HubSpot down -> outbox, booking still confirmed.', [-40, -420], 560, 300, 4);

  const L = (a, b, o) => w.link(a, b, o);
  L('Telegram webhook', 'Config'); L('Config', 'Parse Telegram update'); L('Parse Telegram update', 'Claim update_id + load session');
  L('Claim update_id + load session', 'First delivery?'); L('First delivery?', 'Decide next step (state machine)', 0); L('First delivery?', 'Ignore Telegram re-delivery', 1);
  L('Decide next step (state machine)', 'Route by action');
  L('Route by action', 'Save state + reply text', 0); L('Route by action', 'Find open slots', 1); L('Route by action', 'Insert booking (DB blocks overlaps)', 2); L('Route by action', 'Cancel latest booking', 3);
  L('Find open slots', 'Format slot menu'); L('Format slot menu', 'Save state + reply text');
  L('Insert booking (DB blocks overlaps)', 'Slot locked for this user?');
  L('Slot locked for this user?', 'HubSpot: search contact by email', 0); L('Slot locked for this user?', 'Find nearest open slots', 1);
  L('Find nearest open slots', 'Offer alternatives (keep state)'); L('Offer alternatives (keep state)', 'Save state + reply text');
  L('HubSpot: search contact by email', 'Contact exists?', 0); L('HubSpot: search contact by email', 'Park CRM sync in outbox', 1);
  L('Contact exists?', 'Resolve contact id (search hit or 409)', 0); L('Contact exists?', 'HubSpot: create contact', 1);
  L('HubSpot: create contact', 'Build confirmation', 0); L('HubSpot: create contact', 'Resolve contact id (search hit or 409)', 1);
  L('Resolve contact id (search hit or 409)', 'Have a contact id?');
  L('Have a contact id?', 'HubSpot: update contact', 0); L('Have a contact id?', 'Park CRM sync in outbox', 1);
  L('HubSpot: update contact', 'Build confirmation', 0); L('HubSpot: update contact', 'Park CRM sync in outbox', 1);
  L('Park CRM sync in outbox', 'Build confirmation');
  L('Build confirmation', 'Save state + reply text');
  L('Cancel latest booking', 'Cancellation reply'); L('Cancellation reply', 'Save state + reply text');
  L('Save state + reply text', 'Telegram: sendMessage');
  return w.json();
}

// ======================================================================
// 02  Lead intake with retries, fallback, dead-letter queue + replay
// ======================================================================
function leadIntake() {
  const w = W('LeadIntake000001', 'Lead intake: validate -> dedupe -> enrich -> CRM (retries, fallback, DLQ)', ['sample', 'leads']);
  put(w, 'Lead form webhook', webhook('lead-intake', 'responseNode'), [0, 0]);
  put(w, 'Validate & normalize lead', code(`
const b = $input.first().json.body || {};
const email = String(b.email || '').trim().toLowerCase();
const name = String(b.name || '').trim();
const errors = [];
if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email)) errors.push('email is missing or invalid');
if (!name) errors.push('name is required');
let phone = String(b.phone || '').replace(/[^\\d+]/g, '');
if (phone && !phone.startsWith('+')) phone = '+1' + phone;
return [{ json: { valid: errors.length === 0, errors, lead: {
  name, email, phone: phone || null, company: b.company || null,
  message: String(b.message || '').slice(0, 1000), source: b.source || 'website',
  utm_campaign: b.utm_campaign || null, received_at: new Date().toISOString() } } }];`), [220, 0]);
  put(w, 'Lead is valid?', ifBool('={{ $json.valid }}'), [440, 0]);
  put(w, '422: invalid lead', respond(422, '={{ JSON.stringify({ status: "rejected", errors: $json.errors }) }}'), [660, 180]);
  put(w, 'Dedupe: claim email for today', pg(`WITH ins AS (
  INSERT INTO leads.seen (email) VALUES ($1) ON CONFLICT DO NOTHING RETURNING email
) SELECT EXISTS (SELECT 1 FROM ins) AS first_time;`, '={{ [$json.lead.email] }}'), [660, -20], retry(3, 1000));
  put(w, 'First time today?', ifBool('={{ $json.first_time }}'), [880, -20]);
  put(w, '200: duplicate skipped', respond(200, `={{ JSON.stringify({ status: "duplicate", email: $('Validate & normalize lead').first().json.lead.email }) }}`), [1100, 160]);
  put(w, 'Enrich: company lookup (3 tries)', http({ method: 'GET', url: `${MOCK}/enrich`, query: { email: "={{ $('Validate & normalize lead').first().json.lead.email }}" }, timeout: 3000 }),
    [1100, -40], { ...retry(3, 1500), onError: 'continueErrorOutput' });
  put(w, 'Fallback: domain-only enrichment', code(`
// Enrichment failed after 3 tries: carry on with what we can infer, never block the lead.
const lead = $('Validate & normalize lead').first().json.lead;
const domain = lead.email.split('@')[1];
const free = /^(gmail|yahoo|hotmail|outlook|icloud)\\./.test(domain);
return [{ json: { fallback: true, domain, company: free ? null : domain.split('.')[0].replace(/-/g, ' '), employees: null, industry: null } }];`), [1320, 120]);
  put(w, 'Score lead', code(`
const lead = $('Validate & normalize lead').first().json.lead;
const e = $input.first().json;
const freeMail = /@(gmail|yahoo|hotmail|outlook|icloud)\\./.test(lead.email);
let score = 20;
if (!freeMail) score += 20;
if (e.employees >= 50) score += 25; else if (e.employees) score += 10;
if (lead.phone) score += 10;
if (/(pricing|quote|demo|asap|urgent)/i.test(lead.message)) score += 25;
return [{ json: { ...lead, company: lead.company || e.company || null, employees: e.employees ?? null,
  industry: e.industry ?? null, enrichment: e.fallback ? 'fallback' : 'ok', score: Math.min(score, 100) } }];`), [1540, -40]);
  put(w, 'CRM: upsert contact (3 tries)', http({ url: `${MOCK}/crm/contacts`, auth: 'crm', json: '={{ JSON.stringify($json) }}' }),
    [1760, -40], { ...retry(3, 2000), onError: 'continueErrorOutput' });
  put(w, 'Hot lead? (score >= 70)', ifBool('={{ $json.score >= 70 }}'), [1980, -120]);
  put(w, 'Slack: ping #sales', http({ url: `${MOCK}/slack/webhook`,
    json: `={{ JSON.stringify({ text: 'Hot lead (' + $json.score + '): ' + $json.name + ' <' + $json.email + '> ' + ($json.company || '') + ' | ' + $('Validate & normalize lead').first().json.lead.message.slice(0, 80) }) }}` }),
    [2200, -200], { ...retry(2, 1000), onError: 'continueRegularOutput' });
  put(w, '201: lead created', respond(201, `={{ JSON.stringify({ status: "created", crm_id: $('CRM: upsert contact (3 tries)').first().json.id, score: $('CRM: upsert contact (3 tries)').first().json.score }) }}`), [2420, -120]);
  put(w, 'Dead-letter: park lead for replay', pg(`INSERT INTO leads.dead_letter (email, payload, last_error)
VALUES ($1, $2::jsonb, $3) RETURNING id;`,
    `={{ [$('Score lead').first().json.email, JSON.stringify($('Score lead').first().json), String(($json.error && ($json.error.message || $json.error)) || 'CRM error').slice(0, 300)] }}`), [1980, 140], retry(3, 1000));
  put(w, 'Slack: warn #ops (lead parked)', http({ url: `${MOCK}/slack/webhook`,
    json: `={{ JSON.stringify({ text: 'CRM rejected ' + $('Score lead').first().json.email + ' after 3 tries. Parked in dead-letter #' + $json.id + ', replay runs every 10 min.' }) }}` }),
    [2200, 140], { ...retry(2, 1000), onError: 'continueRegularOutput' });
  put(w, '202: accepted, queued', respond(202, `={{ JSON.stringify({ status: "queued", dead_letter_id: $('Dead-letter: park lead for replay').first().json.id }) }}`), [2420, 140]);
  sticky(w, '## Lead intake\nEvery external call has retries + an error output.\n\n- **Enrichment down** -> domain-only fallback, lead continues.\n- **CRM down** (after 3 tries) -> dead-letter table + #ops ping, caller gets 202. Nothing is dropped.\n- **Duplicate** same email same day -> 200, CRM not called.\n- **Bad payload** -> 422 with reasons.\n- Anything unexpected -> error workflow posts to #ops-alerts.\n\nNaming: `<system>: <action> (<policy>)`', [-40, -420], 520, 300, 4);
  const L = (a, b, o) => w.link(a, b, o);
  L('Lead form webhook', 'Validate & normalize lead'); L('Validate & normalize lead', 'Lead is valid?');
  L('Lead is valid?', 'Dedupe: claim email for today', 0); L('Lead is valid?', '422: invalid lead', 1);
  L('Dedupe: claim email for today', 'First time today?');
  L('First time today?', 'Enrich: company lookup (3 tries)', 0); L('First time today?', '200: duplicate skipped', 1);
  L('Enrich: company lookup (3 tries)', 'Score lead', 0); L('Enrich: company lookup (3 tries)', 'Fallback: domain-only enrichment', 1);
  L('Fallback: domain-only enrichment', 'Score lead');
  L('Score lead', 'CRM: upsert contact (3 tries)');
  L('CRM: upsert contact (3 tries)', 'Hot lead? (score >= 70)', 0); L('CRM: upsert contact (3 tries)', 'Dead-letter: park lead for replay', 1);
  L('Hot lead? (score >= 70)', 'Slack: ping #sales', 0); L('Hot lead? (score >= 70)', '201: lead created', 1);
  L('Slack: ping #sales', '201: lead created');
  L('Dead-letter: park lead for replay', 'Slack: warn #ops (lead parked)'); L('Slack: warn #ops (lead parked)', '202: accepted, queued');
  return w.json();
}

function dlqReplay() {
  const w = W('DlqReplay0000001', 'Lead intake: replay dead-letter queue (every 10 min)', ['sample', 'leads']);
  put(w, 'Every 10 minutes', { type: 'n8n-nodes-base.scheduleTrigger', v: 1.2, p: { rule: { interval: [{ field: 'minutes', minutesInterval: 10 }] } } }, [0, 0]);
  put(w, 'Ops: run replay now (webhook)', webhook('replay-dlq', 'onReceived'), [0, 200]);
  put(w, 'Fetch pending dead letters', pg(`SELECT id, email, payload, attempts FROM leads.dead_letter
WHERE status = 'pending' ORDER BY id LIMIT 50;`, null, { alwaysOutputData: false }), [240, 100], retry(3, 1000));
  put(w, 'CRM: upsert contact (3 tries)', http({ url: `${MOCK}/crm/contacts`, auth: 'crm', json: '={{ JSON.stringify($json.payload) }}' }),
    [480, 100], { ...retry(3, 2000), onError: 'continueErrorOutput' });
  put(w, 'Mark replayed', pg(`UPDATE leads.dead_letter SET status = 'replayed', updated_at = now()
WHERE id = $1 RETURNING id, email;`, "={{ [$('Fetch pending dead letters').item.json.id] }}"), [720, 0]);
  put(w, 'Bump attempts (give up after 5)', pg(`UPDATE leads.dead_letter
SET attempts = attempts + 1,
    status = CASE WHEN attempts + 1 >= 5 THEN 'gave_up' ELSE 'pending' END,
    last_error = $2, updated_at = now()
WHERE id = $1 RETURNING id, email, status, attempts;`,
    "={{ [$('Fetch pending dead letters').item.json.id, String(($json.error && ($json.error.message || $json.error)) || 'CRM error').slice(0, 300)] }}"), [720, 220]);
  put(w, 'Gave up?', ifBool("={{ $json.status === 'gave_up' }}"), [960, 220]);
  put(w, 'Slack: escalate to #ops', http({ url: `${MOCK}/slack/webhook`,
    json: "={{ JSON.stringify({ text: 'Lead ' + $json.email + ' failed 5 CRM attempts (dead-letter #' + $json.id + '). Needs a human.' }) }}" }),
    [1200, 160], { ...retry(2, 1000), onError: 'continueRegularOutput' });
  put(w, 'Slack: replay summary', http({ url: `${MOCK}/slack/webhook`,
    json: "={{ JSON.stringify({ text: 'Dead-letter replay: ' + $input.all().length + ' lead(s) pushed to CRM: ' + $input.all().map(i => i.json.email).join(', ') }) }}" }),
    [960, 0], { ...retry(2, 1000), onError: 'continueRegularOutput', executeOnce: true });
  const L = (a, b, o) => w.link(a, b, o);
  L('Every 10 minutes', 'Fetch pending dead letters'); L('Ops: run replay now (webhook)', 'Fetch pending dead letters');
  L('Fetch pending dead letters', 'CRM: upsert contact (3 tries)');
  L('CRM: upsert contact (3 tries)', 'Mark replayed', 0); L('CRM: upsert contact (3 tries)', 'Bump attempts (give up after 5)', 1);
  L('Mark replayed', 'Slack: replay summary');
  L('Bump attempts (give up after 5)', 'Gave up?'); L('Gave up?', 'Slack: escalate to #ops', 0);
  return w.json();
}

// ======================================================================
// 03  After-hours missed call -> instant text-back -> triage -> follow-up
// ======================================================================
const BIZ = {
  timezone: 'America/Chicago', openHour: 8, closeHour: 17,
  businessName: 'Lone Star Plumbing', businessPhone: '+15125550100', onCallPhone: '+15125550111',
  bookingLink: 'https://book.example.com/lone-star',
  twilioApi: `${MOCK}/twilio/2010-04-01/Accounts/ACdemo0000000000000000000000000000`,
  fsmApi: `${MOCK}/fsm`, slackWebhook: `${MOCK}/slack/webhook`,
};
function missedCall() {
  const w = W('MissedCall000001', 'Missed call -> instant text-back -> CRM lead -> follow-up', ['sample', 'after-hours']);
  put(w, 'Phone system: missed call (webhook)', webhook('missed-call'), [0, 0]);
  put(w, 'Config', setFields(BIZ), [220, 0]);
  put(w, 'Normalize call + business hours', code(`
// Works with Twilio / RingCentral / Aircall style payloads (form or JSON).
const c = $input.first().json;
const b = c.body || {};
const tz = c.timezone;
const at = b.Timestamp ? DateTime.fromJSDate(new Date(b.Timestamp)) : DateTime.now();
const local = at.setZone(tz);
const weekend = local.weekday >= 6;
const afterHours = weekend || local.hour < c.openHour || local.hour >= c.closeHour;
return [{ json: { ...c, body: undefined, headers: undefined,
  from: b.From, callStatus: String(b.CallStatus || 'no-answer').toLowerCase(), callSid: b.CallSid,
  localTime: local.toFormat('ccc HH:mm'), afterHours,
  missed: ['no-answer', 'busy', 'failed', 'voicemail', 'canceled'].includes(String(b.CallStatus || 'no-answer').toLowerCase()) } }];`), [440, 0]);
  put(w, 'Missed and textable?', ifBool('={{ $json.missed && /^\\+1\\d{10}$/.test($json.from) }}'), [660, 0]);
  put(w, 'Ignore (answered or not a US mobile)', { type: 'n8n-nodes-base.noOp', v: 1, p: {} }, [880, 180]);
  put(w, 'CRM: look up caller by phone', http({ method: 'GET', url: '={{ $json.fsmApi }}/customers', query: { phone: '={{ $json.from }}' } }),
    [880, -20], { ...retry(3, 1000), onError: 'continueRegularOutput' });
  put(w, 'Pick message template', code(`
const c = $('Normalize call + business hours').first().json;
const r = $input.first().json;
const customer = (r && r.data && r.data[0]) || null;
const hi = customer ? 'Hi ' + customer.name.split(' ')[0] + ', ' : 'Hi, ';
const text = c.afterHours
  ? hi + 'this is ' + c.businessName + '. Sorry we missed your call, our office is closed right now.\\nReply 1 if this is an emergency (leak, no water, sewage) and our on-call tech will call you.\\nReply 2 to book a visit, or use ' + c.bookingLink
  : hi + 'this is ' + c.businessName + '. Sorry we missed your call, we are on another line. Reply here or book at ' + c.bookingLink;
return [{ json: { ...c, customer, smsText: text } }];`), [1100, -20]);
  put(w, 'CRM: create or merge lead', http({ url: '={{ $json.fsmApi }}/leads',
    json: "={{ JSON.stringify({ phone: $json.from, source: 'missed_call', customer_id: $json.customer ? $json.customer.id : null, after_hours: $json.afterHours, note: 'Missed call ' + $json.localTime + ($json.customer ? ' (existing customer ' + $json.customer.name + ')' : ' (new caller)') }) }}" }),
    [1320, -20], retry(3, 1000));
  put(w, 'First touch for this lead?', ifBool('={{ $json.touches === 1 }}'), [1540, -20]);
  put(w, 'Already texted (no double text)', { type: 'n8n-nodes-base.noOp', v: 1, p: {} }, [1760, 160]);
  put(w, 'Twilio: text the caller back', http({ url: "={{ $('Pick message template').first().json.twilioApi }}/Messages.json", auth: 'twilio',
    form: { To: "={{ $('Pick message template').first().json.from }}", From: "={{ $('Pick message template').first().json.businessPhone }}", Body: "={{ $('Pick message template').first().json.smsText }}" } }),
    [1760, -20], retry(3, 1000));
  put(w, 'Wait for a reply (demo 25 s, prod 15 min)', { type: 'n8n-nodes-base.wait', v: 1.1, p: { amount: 25, unit: 'seconds' }, extra: { webhookId: crypto.randomUUID() } }, [1980, -20]);
  put(w, 'CRM: re-read lead', http({ method: 'GET', url: "={{ $('Pick message template').first().json.fsmApi }}/leads/{{ $('CRM: create or merge lead').first().json.id }}" }), [2200, -20], retry(3, 1000));
  put(w, 'Still no reply?', ifBool("={{ !$json.replied && !$json.followups && $json.status !== 'closed' }}"), [2420, -20]);
  put(w, 'Twilio: one follow-up text', http({ url: "={{ $('Pick message template').first().json.twilioApi }}/Messages.json", auth: 'twilio',
    form: { To: "={{ $('Pick message template').first().json.from }}", From: "={{ $('Pick message template').first().json.businessPhone }}",
      Body: "={{ 'Just checking in from ' + $('Pick message template').first().json.businessName + '. Still need help? Reply 1 for an emergency or 2 to book. Reply STOP to opt out.' }}" } }),
    [2640, -100], retry(3, 1000));
  put(w, 'CRM: log follow-up', http({ method: 'PATCH', url: "={{ $('Pick message template').first().json.fsmApi }}/leads/{{ $('CRM: create or merge lead').first().json.id }}",
    json: "={{ JSON.stringify({ followups: 1, status: 'followed_up' }) }}" }), [2860, -100], retry(3, 1000));
  put(w, 'Replied, closed or already followed up', { type: 'n8n-nodes-base.noOp', v: 1, p: {} }, [2640, 100]);
  sticky(w, '## Missed call -> text-back\nFor home-services shops that miss calls after 5 pm and on weekends.\n\n- Text within seconds, wording depends on open/closed and known/new caller.\n- Lead is created or merged in the CRM (no duplicates on repeat calls).\n- Repeat calls merge into the open lead and are not texted twice.\n- One follow-up if no reply, then stop (no spam). STOP is honored.\n- Replies are triaged by the **SMS reply** workflow.', [-40, -400], 520, 260, 4);
  const L = (a, b, o) => w.link(a, b, o);
  L('Phone system: missed call (webhook)', 'Config'); L('Config', 'Normalize call + business hours'); L('Normalize call + business hours', 'Missed and textable?');
  L('Missed and textable?', 'CRM: look up caller by phone', 0); L('Missed and textable?', 'Ignore (answered or not a US mobile)', 1);
  L('CRM: look up caller by phone', 'Pick message template'); L('Pick message template', 'CRM: create or merge lead');
  L('CRM: create or merge lead', 'First touch for this lead?');
  L('First touch for this lead?', 'Twilio: text the caller back', 0); L('First touch for this lead?', 'Already texted (no double text)', 1); L('Twilio: text the caller back', 'Wait for a reply (demo 25 s, prod 15 min)');
  L('Wait for a reply (demo 25 s, prod 15 min)', 'CRM: re-read lead'); L('CRM: re-read lead', 'Still no reply?');
  L('Still no reply?', 'Twilio: one follow-up text', 0); L('Still no reply?', 'Replied, closed or already followed up', 1);
  L('Twilio: one follow-up text', 'CRM: log follow-up');
  return w.json();
}

function smsReply() {
  const w = W('SmsReply00000001', 'SMS reply -> triage (emergency / booking / opt-out) -> route', ['sample', 'after-hours']);
  put(w, 'Twilio: inbound SMS (webhook)', webhook('sms-inbound'), [0, 0]);
  put(w, 'Config', setFields(BIZ), [220, 0]);
  put(w, 'CRM: find open lead for this number', http({ method: 'GET', url: '={{ $json.fsmApi }}/leads', query: { phone: '={{ $json.body.From }}' } }), [440, 0], retry(3, 1000));
  put(w, 'Classify reply', code(`
// Keyword rules: predictable, free, auditable. An LLM classifier can replace this node 1:1.
const c = $('Config').first().json;
const text = String(c.body.Body || '').trim();
const t = text.toLowerCase();
const leads = ($input.first().json.data || []).filter(l => l.status !== 'closed');
const lead = leads[leads.length - 1] || null;
let intent = 'other';
if (/^(stop|unsubscribe|cancel|quit)$/.test(t)) intent = 'opt_out';
else if (/^1\\b/.test(t) || /(emergenc|leak|flood|burst|water (is )?(coming|everywhere|spreading)|no water|sewage|overflow|gas smell)/.test(t)) intent = 'urgent';
else if (/^2\\b/.test(t) || /(book|schedule|appointment|tomorrow|estimate|quote)/.test(t)) intent = 'booking';
return [{ json: { ...c, body: undefined, headers: undefined, from: c.body.From, text, intent, lead } }];`), [660, 0]);
  put(w, 'CRM: mark lead replied', http({ method: 'PATCH', url: "={{ $json.fsmApi }}/leads/{{ $json.lead ? $json.lead.id : 'none' }}",
    json: "={{ JSON.stringify({ replied: true, intent: $json.intent, status: $json.intent === 'opt_out' ? 'closed' : ($json.intent === 'urgent' ? 'dispatching' : 'replied'), note: 'Caller said: ' + $json.text.slice(0, 120) }) }}" }),
    [880, 0], { ...retry(3, 1000), onError: 'continueRegularOutput' });
  put(w, 'Route by intent', { type: 'n8n-nodes-base.switch', v: 3.2, p: {
    rules: { values: ['urgent', 'booking', 'opt_out', 'other'].map(a => ({
      conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{ id: crypto.randomUUID(), leftValue: "={{ $('Classify reply').first().json.intent }}", rightValue: a, operator: { type: 'string', operation: 'equals' } }], combinator: 'and' },
      renameOutput: true, outputKey: a })) }, options: {} } }, [1100, 0]);
  const C = "$('Classify reply').first().json";
  const sms = (to, body) => http({ url: `={{ ${C}.twilioApi }}/Messages.json`, auth: 'twilio', form: { To: to, From: `={{ ${C}.businessPhone }}`, Body: body } });
  put(w, 'Twilio: page on-call tech', sms(`={{ ${C}.onCallPhone }}`, `={{ 'URGENT after-hours: ' + ${C}.from + ' says "' + ${C}.text.slice(0, 100) + '". Call them back now.' }}`), [1360, -220], retry(3, 1000));
  put(w, 'Slack: #dispatch alert', http({ url: `={{ ${C}.slackWebhook }}`, json: `={{ JSON.stringify({ text: ':rotating_light: Emergency from ' + ${C}.from + ': ' + ${C}.text + ' (on-call tech paged)' }) }}` }), [1580, -220], { ...retry(2, 1000), onError: 'continueRegularOutput' });
  put(w, 'Twilio: tell caller help is coming', sms(`={{ ${C}.from }}`, "={{ 'Got it. Our on-call technician has been notified and will call you within 10 minutes. If water is spreading, shut off the main valve.' }}"), [1800, -220], retry(3, 1000));
  put(w, 'Twilio: send booking link', sms(`={{ ${C}.from }}`, `={{ 'Great, pick any time that works here: ' + ${C}.bookingLink + ' . We will confirm by text.' }}`), [1360, -40], retry(3, 1000));
  put(w, 'Twilio: confirm opt-out', sms(`={{ ${C}.from }}`, `={{ 'You are unsubscribed from ' + ${C}.businessName + ' texts. Reply START to resubscribe.' }}`), [1360, 120], retry(3, 1000));
  put(w, 'Twilio: office will call at 8', sms(`={{ ${C}.from }}`, "={{ 'Thanks! Someone from our office will call you after 8 am. Reply 1 if it is an emergency.' }}"), [1360, 280], retry(3, 1000));
  const L = (a, b, o) => w.link(a, b, o);
  L('Twilio: inbound SMS (webhook)', 'Config'); L('Config', 'CRM: find open lead for this number'); L('CRM: find open lead for this number', 'Classify reply');
  L('Classify reply', 'CRM: mark lead replied'); L('CRM: mark lead replied', 'Route by intent');
  L('Route by intent', 'Twilio: page on-call tech', 0); L('Twilio: page on-call tech', 'Slack: #dispatch alert'); L('Slack: #dispatch alert', 'Twilio: tell caller help is coming');
  L('Route by intent', 'Twilio: send booking link', 1); L('Route by intent', 'Twilio: confirm opt-out', 2); L('Route by intent', 'Twilio: office will call at 8', 3);
  return w.json();
}

function digest() {
  const w = W('MorningDigest001', 'Morning digest: overnight leads -> Slack (07:45 weekdays)', ['sample', 'after-hours']);
  put(w, 'Weekdays 07:45', { type: 'n8n-nodes-base.scheduleTrigger', v: 1.2, p: { rule: { interval: [{ field: 'cronExpression', expression: '45 7 * * 1-5' }] } } }, [0, 0]);
  put(w, 'Ops: run digest now (webhook)', webhook('morning-digest'), [0, 180]);
  put(w, 'Config', setFields(BIZ), [220, 80]);
  put(w, 'CRM: list leads', http({ method: 'GET', url: '={{ $json.fsmApi }}/leads' }), [440, 80], retry(3, 1000));
  put(w, 'Build digest', code(`
const leads = $input.first().json.data || [];
const overnight = leads.filter(l => l.source === 'missed_call' && l.after_hours);
const by = k => overnight.filter(l => (l.intent || 'no reply') === k).length;
const lines = overnight.map(l => '- ' + l.phone + ': ' + (l.intent || 'no reply') + ', ' + l.status + (l.followups ? ', followed up' : ''));
const text = 'Overnight missed calls: ' + overnight.length + ' (urgent ' + by('urgent') + ', booking ' + by('booking') + ', no reply ' + by('no reply') + ')\\n' + lines.join('\\n');
return [{ json: { text } }];`), [660, 80]);
  put(w, 'Slack: post digest', http({ url: "={{ $('Config').first().json.slackWebhook }}", json: '={{ JSON.stringify({ text: $json.text }) }}' }), [880, 80], retry(3, 1000));
  const L = (a, b) => w.link(a, b);
  L('Weekdays 07:45', 'Config'); L('Ops: run digest now (webhook)', 'Config'); L('Config', 'CRM: list leads'); L('CRM: list leads', 'Build digest'); L('Build digest', 'Slack: post digest');
  return w.json();
}

// ======================================================================
// 04  PDF de pagos -> cruce con Referencias -> Google Sheets (Pagos / Revisión)
// ======================================================================
function pagosPdf(prod = false) {
  const w = W(prod ? 'PagosPdfProd0001' : 'PagosPdfSheets01', prod ? 'Pagos PDF -> Google Sheets (PRODUCCIÓN: credencial Google)' : 'Pagos PDF -> Google Sheets (cruce con Referencias)', ['sample', 'pdf']);
  const SH = prod ? 'gsheets' : 'sheets';
  put(w, 'Recibir PDF (webhook)', { ...webhook('pagos-pdf', 'responseNode'), p: { httpMethod: 'POST', path: prod ? 'pagos-pdf-prod' : 'pagos-pdf', responseMode: 'responseNode', options: { binaryPropertyName: 'data' } } }, [0, 0]);
  put(w, '¿Llegó un PDF?', ifBool("={{ Object.values($binary || {}).some(b => b.mimeType === 'application/pdf' || /\\.pdf$/i.test(b.fileName || '')) }}"), [220, 0]);
  put(w, 'Responder 400: falta el PDF', respond(400, '={{ JSON.stringify({ error: "Mandá el comprobante como archivo PDF (multipart/form-data)." }) }}'), [440, 200]);
  put(w, 'Leer texto del PDF', { type: 'n8n-nodes-base.extractFromFile', v: 1, p: { operation: 'pdf', binaryPropertyName: '={{ Object.keys($binary)[0] }}', options: {} } }, [440, 0], { onError: 'continueErrorOutput' });
  put(w, 'Responder 422: PDF ilegible', respond(422, '={{ JSON.stringify({ error: "No se pudo abrir el PDF (dañado o con contraseña).", detalle: $json.error?.message || "" }) }}'), [660, 200]);
  put(w, 'Config', setFields({
    sheetsApi: prod ? 'https://sheets.googleapis.com/v4' : `${MOCK}/sheets/v4`,
    spreadsheetId: prod ? 'PEGAR-AQUI-EL-ID-DE-LA-PLANILLA' : 'DEMO-SPREADSHEET-ID',
    patronReferencia: 'AG-\\d{5}',
    toleranciaImporte: 0.01,
  }), [660, -20]);
  const R = (tab, range) => `={{ $('Config').first().json.sheetsApi }}/spreadsheets/{{ $('Config').first().json.spreadsheetId }}/values/{{ encodeURIComponent('${tab}!${range}') }}`;
  put(w, 'Sheets: leer Referencias', http({ method: 'GET', url: R('Referencias', 'A:E'), auth: SH }), [880, -20], retry(3, 2000));
  put(w, 'Sheets: leer Pagos ya cargados', http({ method: 'GET', url: R('Pagos', 'A:I'), auth: SH }), [1100, -20], retry(3, 2000));
  put(w, 'Sheets: leer Revisión', http({ method: 'GET', url: R('Revisión', 'A:G'), auth: SH }), [1320, -20], retry(3, 2000));
  put(w, 'Interpretar tabla y cruzar con Referencias', code(String.raw`
// 1) Texto del PDF -> filas de pago.  2) Cada fila se cruza con la hoja Referencias
// (los valores que ya calcularon sus fórmulas).  3) Sale una lista para "Pagos" y otra para "Revisión".
const cfg = $('Config').first().json;
const pdf = $('Leer texto del PDF').first().json;
const bin = Object.values($('Recibir PDF (webhook)').first().binary || {})[0] || {};
const archivo = bin.fileName || 'comprobante.pdf';
const hoy = $now.setZone('America/Mexico_City').toFormat('yyyy-MM-dd HH:mm');
const rows = v => (v.values || []).slice(1);
const norm = s => String(s || '').trim().toUpperCase();
const num = s => Number(String(s).replace(/[$,\s]/g, ''));

const refs = {};
for (const r of rows($('Sheets: leer Referencias').first().json)) {
  const k = norm(r[0]); if (!k) continue;
  (refs[k] ||= []).push({ ref: k, cliente: r[1], rfc: r[2], esperado: num(r[3]), concepto: r[4] });
}
const yaCargadas = new Set([...rows($('Sheets: leer Pagos ya cargados').first().json).map(r => norm(r[5])),
                            ...rows($('Sheets: leer Revisión').first().json).map(r => norm(r[3]))]);

// Una línea de la tabla:  fecha  referencia  clave de rastreo  ordenante  RFC  importe
const LINEA = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+([A-Z0-9]{18,30})\s+(.+?)\s+([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\s+\$?\s?([\d,]+\.\d{2})$/;
const patron = new RegExp('^' + cfg.patronReferencia + '$');
const texto = String(pdf.text || '');
const movimientos = texto.split(/\r?\n/).map(l => l.trim()).map(l => l.match(LINEA)).filter(Boolean)
  .map(m => ({ fecha: m[1], ref: norm(m[2]), clave: m[3], ordenante: m[4], rfc: m[5], importe: num(m[6]) }));

const pagos = [], revision = [], detalle = [];
const aRevision = (m, motivo) => { revision.push([m.fecha || '', "'" + (m.ref || ''), m.importe ?? '', "'" + (m.clave || ''), motivo, archivo, hoy]); detalle.push({ ...m, resultado: 'revisión', motivo }); };

if (!texto.replace(/\s/g, '')) aRevision({}, 'PDF sin texto (escaneado): requiere OCR o carga manual');
else if (!movimientos.length) aRevision({}, 'No se reconoció la tabla de pagos en el PDF');

for (const m of movimientos) {
  if (yaCargadas.has(norm(m.clave))) { detalle.push({ ...m, resultado: 'duplicado', motivo: 'clave de rastreo ya registrada' }); continue; }
  yaCargadas.add(norm(m.clave));
  if (!patron.test(m.ref)) { aRevision(m, 'Sin referencia válida en el pago'); continue; }
  const hit = refs[m.ref] || [];
  if (hit.length === 0) { aRevision(m, 'Referencia no encontrada en la hoja Referencias'); continue; }
  if (hit.length > 1) { aRevision(m, 'Referencia repetida en la hoja Referencias'); continue; }
  const r = hit[0];
  if (Math.abs(r.esperado - m.importe) > cfg.toleranciaImporte) { aRevision(m, 'Importe distinto: esperado ' + r.esperado.toFixed(2)); continue; }
  pagos.push([m.fecha, "'" + m.ref, r.cliente, r.rfc, m.importe, "'" + m.clave, r.concepto, archivo, hoy]);
  detalle.push({ ...m, resultado: 'cargado', cliente: r.cliente });
}
const resumen = { archivo, movimientos_en_pdf: movimientos.length, cargados: pagos.length, a_revision: revision.length,
  duplicados_ignorados: detalle.filter(d => d.resultado === 'duplicado').length, detalle };
return [{ json: { pagos, revision, resumen } }];`), [1540, -20]);
  put(w, '¿Hay pagos para cargar?', ifBool('={{ $json.pagos.length > 0 }}'), [1760, -20]);
  const A = (tab) => `={{ $('Config').first().json.sheetsApi }}/spreadsheets/{{ $('Config').first().json.spreadsheetId }}/values/{{ encodeURIComponent('${tab}!A1') }}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
  put(w, 'Sheets: agregar filas a Pagos', http({ url: A('Pagos'), auth: SH, json: "={{ JSON.stringify({ values: $('Interpretar tabla y cruzar con Referencias').first().json.pagos }) }}" }), [1980, -120], retry(3, 2000));
  put(w, '¿Hay filas para revisar?', ifBool("={{ $('Interpretar tabla y cruzar con Referencias').first().json.revision.length > 0 }}"), [2200, -20]);
  put(w, 'Sheets: agregar filas a Revisión', http({ url: A('Revisión'), auth: SH, json: "={{ JSON.stringify({ values: $('Interpretar tabla y cruzar con Referencias').first().json.revision }) }}" }), [2420, -120], retry(3, 2000));
  put(w, 'Responder resumen', respond(200, "={{ JSON.stringify($('Interpretar tabla y cruzar con Referencias').first().json.resumen) }}"), [2640, -20]);
  sticky(w, '## PDF de pagos -> Google Sheets\n1. Llega el PDF (webhook; en producción también Gmail o una carpeta de Drive).\n2. Se lee el texto y cada renglón de la tabla se vuelve un pago.\n3. Se cruza con **Referencias** (valores ya calculados por las fórmulas).\n4. Coincide referencia + importe -> **Pagos**. Todo lo demás -> **Revisión** con el motivo.\n5. La clave de rastreo evita cargar dos veces el mismo pago.', [-40, -360], 560, 260, 4);
  sticky(w, '### Revisión: nunca se pierde un pago\n- sin referencia\n- referencia que no está en la hoja\n- importe distinto al esperado\n- PDF escaneado (sin texto): OCR o carga manual', [1720, 180], 360, 190, 3);
  const L = (a, b, o) => w.link(a, b, o);
  L('Recibir PDF (webhook)', '¿Llegó un PDF?'); L('¿Llegó un PDF?', 'Leer texto del PDF', 0); L('¿Llegó un PDF?', 'Responder 400: falta el PDF', 1);
  L('Leer texto del PDF', 'Config', 0); L('Leer texto del PDF', 'Responder 422: PDF ilegible', 1);
  L('Config', 'Sheets: leer Referencias'); L('Sheets: leer Referencias', 'Sheets: leer Pagos ya cargados'); L('Sheets: leer Pagos ya cargados', 'Sheets: leer Revisión');
  L('Sheets: leer Revisión', 'Interpretar tabla y cruzar con Referencias'); L('Interpretar tabla y cruzar con Referencias', '¿Hay pagos para cargar?');
  L('¿Hay pagos para cargar?', 'Sheets: agregar filas a Pagos', 0); L('¿Hay pagos para cargar?', '¿Hay filas para revisar?', 1);
  L('Sheets: agregar filas a Pagos', '¿Hay filas para revisar?');
  L('¿Hay filas para revisar?', 'Sheets: agregar filas a Revisión', 0); L('¿Hay filas para revisar?', 'Responder resumen', 1);
  L('Sheets: agregar filas a Revisión', 'Responder resumen');
  const j = w.json();
  if (prod) delete j.settings.errorWorkflow;
  return j;
}

// ======================================================================
// 05  Shopify order -> 3PL shipment + accounting invoice, resumable steps
// ======================================================================
const SHOPIFY_SECRET = 'shpss_demo_webhook_secret_not_real';
function orderWebhook() {
  const w = W('OrderWebhook0001', 'Orders: Shopify webhook -> verify, dedupe, ack fast -> run steps', ['sample', 'orders']);
  put(w, 'Shopify: orders/create (webhook)', { ...webhook('shopify-orders', 'responseNode'), p: { httpMethod: 'POST', path: 'shopify-orders', responseMode: 'responseNode', options: { rawBody: true } } }, [0, 0]);
  put(w, 'Config', setFields({ shopifyWebhookSecret: SHOPIFY_SECRET }), [220, 0]);
  put(w, 'Verify Shopify HMAC', code(`
// Shopify signs the raw body: base64(HMAC-SHA256(rawBody, secret)). Compare in constant time.
const crypto = require('crypto');
const item = $input.first().json;
const raw = await this.helpers.getBinaryDataBuffer(0, 'data');
const given = String(item.headers['x-shopify-hmac-sha256'] || '');
const expected = crypto.createHmac('sha256', item.shopifyWebhookSecret).update(raw).digest('base64');
const valid = given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
const o = item.body || {};
return [{ json: { valid, order_id: o.id, order_name: o.name, webhook_id: item.headers['x-shopify-webhook-id'] || null, payload: o } }];`), [440, 0]);
  put(w, 'Signature valid?', ifBool('={{ $json.valid }}'), [660, 0]);
  put(w, 'Respond 401: bad signature', respond(401, '={{ JSON.stringify({ error: "invalid signature" }) }}'), [880, 200]);
  put(w, 'Claim order id (idempotent insert)', pg(`-- Shopify retries webhooks and can send the same order twice: the first copy wins.
WITH ins AS (
  INSERT INTO orders.sync (order_id, order_name, webhook_id, payload)
  VALUES ($1, $2, $3, $4::jsonb)
  ON CONFLICT (order_id) DO NOTHING
  RETURNING order_id
)
SELECT EXISTS (SELECT 1 FROM ins) AS first_delivery, $1::bigint AS order_id;`,
    '={{ [$json.order_id, $json.order_name, $json.webhook_id, JSON.stringify($json.payload)] }}'), [880, -20]);
  put(w, 'First delivery?', ifBool('={{ $json.first_delivery }}'), [1100, -20]);
  put(w, 'Respond 200: already received', respond(200, '={{ JSON.stringify({ status: "duplicate", order_id: $json.order_id }) }}'), [1320, 180]);
  put(w, 'Respond 200 to Shopify (ack fast)', respond(200, '={{ JSON.stringify({ status: "accepted", order_id: $json.order_id }) }}'), [1320, -120]);
  put(w, 'Run order steps (sub-workflow)', { type: 'n8n-nodes-base.executeWorkflow', v: 1.2, p: { source: 'database', workflowId: { __rl: true, value: 'OrderSteps000001', mode: 'id' }, mode: 'each', options: { waitForSubWorkflow: true } } }, [1540, -120]);
  sticky(w, '## Order sync, entry point\n- Verifies the Shopify HMAC on the raw body.\n- Claims the order id in Postgres: re-deliveries are answered 200 and ignored.\n- Answers Shopify right away (it gives up after 5 s), then runs the steps.\n- The steps live in a sub-workflow so the replay job reuses them.', [-40, -340], 520, 230, 4);
  const L = (a, b, o) => w.link(a, b, o);
  L('Shopify: orders/create (webhook)', 'Config'); L('Config', 'Verify Shopify HMAC'); L('Verify Shopify HMAC', 'Signature valid?');
  L('Signature valid?', 'Claim order id (idempotent insert)', 0); L('Signature valid?', 'Respond 401: bad signature', 1);
  L('Claim order id (idempotent insert)', 'First delivery?');
  L('First delivery?', 'Respond 200 to Shopify (ack fast)', 0); L('First delivery?', 'Respond 200: already received', 1);
  L('Respond 200 to Shopify (ack fast)', 'Run order steps (sub-workflow)');
  return w.json();
}

function orderSteps() {
  const w = W('OrderSteps000001', 'Orders: steps (3PL shipment + invoice), resumable', ['sample', 'orders']);
  put(w, 'When called (order_id)', { type: 'n8n-nodes-base.executeWorkflowTrigger', v: 1.1, p: { inputSource: 'passthrough' } }, [0, 0]);
  put(w, 'Config', setFields({ tplApi: `${MOCK}/3pl`, accountingApi: `${MOCK}/accounting`, slackWebhook: `${MOCK}/slack/webhook`, maxAttempts: 5 }), [200, 0]);
  put(w, 'Load order state', pg('SELECT * FROM orders.sync WHERE order_id = $1;', "={{ [$('When called (order_id)').first().json.order_id] }}"), [400, 0]);
  put(w, 'Map order to 3PL + invoice payloads', code(`
// One place where Shopify fields are mapped. Bad data stops here with a clear message (-> error workflow alert).
const s = $input.first().json;
const o = s.payload;
const addr = o.shipping_address;
if (!addr || !addr.address1 || !addr.zip) throw new Error('Order ' + o.name + ' has no usable shipping address');
if (!(o.line_items || []).length) throw new Error('Order ' + o.name + ' has no line items');
const items = o.line_items.map(li => ({ sku: li.sku, qty: li.quantity, name: li.title }));
return [{ json: { ...s,
  shipment: { order_ref: o.name, ship_to: { name: addr.name, address1: addr.address1, city: addr.city, zip: addr.zip, country: addr.country_code }, items, service: 'ground' },
  invoice: { reference: o.name, customer: { email: o.email, name: addr.name }, currency: o.currency,
    lines: o.line_items.map(li => ({ sku: li.sku, qty: li.quantity, unit_price: Number(li.price) })), shipping: Number(o.total_shipping_price_set?.shop_money?.amount || 0), total: Number(o.total_price) } } }];`), [600, 0]);
  put(w, 'Shipment missing?', ifBool('={{ !$json.shipment_id }}'), [800, 0]);
  const M = "$('Map order to 3PL + invoice payloads').first().json";
  put(w, '3PL: create shipment (3 tries)', http({ url: "={{ $('Config').first().json.tplApi }}/shipments", auth: 'tpl', timeout: 3000,
    headers: { 'Idempotency-Key': `={{ 'order-' + ${M}.order_id + '-shipment' }}` }, json: `={{ JSON.stringify(${M}.shipment) }}` }), [1020, -120], { ...retry(3, 1500), onError: 'continueErrorOutput' });
  put(w, 'Save shipment id', pg("UPDATE orders.sync SET shipment_id = $2, last_error = NULL, updated_at = now() WHERE order_id = $1 RETURNING order_id;", `={{ [${M}.order_id, $json.id] }}`), [1260, -200]);
  put(w, 'Record 3PL error', pg("UPDATE orders.sync SET last_error = $2, updated_at = now() WHERE order_id = $1 RETURNING order_id;", `={{ [${M}.order_id, '3PL: ' + ($json.error?.message || 'failed').slice(0, 200)] }}`), [1260, -40]);
  put(w, 'Invoice missing?', ifBool(`={{ !${M}.invoice_id }}`), [1500, 0]);
  put(w, 'Accounting: create invoice (3 tries)', http({ url: "={{ $('Config').first().json.accountingApi }}/invoices", auth: 'acct', timeout: 3000,
    headers: { 'Idempotency-Key': `={{ 'order-' + ${M}.order_id + '-invoice' }}` }, json: `={{ JSON.stringify(${M}.invoice) }}` }), [1720, -120], { ...retry(3, 1500), onError: 'continueErrorOutput' });
  put(w, 'Save invoice id', pg("UPDATE orders.sync SET invoice_id = $2, updated_at = now() WHERE order_id = $1 RETURNING order_id;", `={{ [${M}.order_id, $json.id] }}`), [1960, -200]);
  put(w, 'Record accounting error', pg("UPDATE orders.sync SET last_error = concat_ws(' | ', last_error, $2::text), updated_at = now() WHERE order_id = $1 RETURNING order_id;", `={{ [${M}.order_id, 'Accounting: ' + ($json.error?.message || 'failed').slice(0, 200)] }}`), [1960, -40]);
  put(w, 'Finalize status', pg(`UPDATE orders.sync SET
  attempts = attempts + CASE WHEN shipment_id IS NULL OR invoice_id IS NULL THEN 1 ELSE 0 END,
  status = CASE WHEN shipment_id IS NOT NULL AND invoice_id IS NOT NULL THEN 'synced'
                WHEN attempts + 1 >= $2 THEN 'needs_human' ELSE 'parked' END,
  updated_at = now()
WHERE order_id = $1
RETURNING order_id, order_name, status, attempts, shipment_id, invoice_id, last_error;`, `={{ [${M}.order_id, $('Config').first().json.maxAttempts] }}`), [2200, 0]);
  put(w, 'Still pending?', ifBool("={{ $json.status !== 'synced' }}"), [2420, 0]);
  put(w, 'Slack: #ops step parked', http({ url: "={{ $('Config').first().json.slackWebhook }}",
    json: "={{ JSON.stringify({ text: ($json.status === 'needs_human' ? ':sos: Needs a human: ' : ':warning: Parked: ') + 'order ' + $json.order_name + ' | pending: ' + [!$json.shipment_id && '3PL shipment', !$json.invoice_id && 'invoice'].filter(Boolean).join(' + ') + ' | attempt ' + $json.attempts + '/' + $('Config').first().json.maxAttempts + ' | ' + ($json.last_error || '') + ($json.status === 'needs_human' ? '' : ' | auto-retry in 10 min') }) }}" }),
    [2640, -100], { ...retry(2, 1000), onError: 'continueRegularOutput' });
  put(w, 'Synced', { type: 'n8n-nodes-base.noOp', v: 1, p: {} }, [2640, 100]);
  sticky(w, '## Resumable steps\nEach step saves its result id. A re-run only does the missing steps, so a replay never ships an order twice.\n\n- 3 tries per call; timeouts are retried with the **same Idempotency-Key**.\n- A step that still fails is recorded, the other step still runs.\n- Parked orders are retried every 10 min; after 5 attempts -> needs a human.', [560, -420], 560, 250, 4);
  const L = (a, b, o) => w.link(a, b, o);
  L('When called (order_id)', 'Config'); L('Config', 'Load order state'); L('Load order state', 'Map order to 3PL + invoice payloads'); L('Map order to 3PL + invoice payloads', 'Shipment missing?');
  L('Shipment missing?', '3PL: create shipment (3 tries)', 0); L('Shipment missing?', 'Invoice missing?', 1);
  L('3PL: create shipment (3 tries)', 'Save shipment id', 0); L('3PL: create shipment (3 tries)', 'Record 3PL error', 1);
  L('Save shipment id', 'Invoice missing?'); L('Record 3PL error', 'Invoice missing?');
  L('Invoice missing?', 'Accounting: create invoice (3 tries)', 0); L('Invoice missing?', 'Finalize status', 1);
  L('Accounting: create invoice (3 tries)', 'Save invoice id', 0); L('Accounting: create invoice (3 tries)', 'Record accounting error', 1);
  L('Save invoice id', 'Finalize status'); L('Record accounting error', 'Finalize status');
  L('Finalize status', 'Still pending?'); L('Still pending?', 'Slack: #ops step parked', 0); L('Still pending?', 'Synced', 1);
  return w.json();
}

function orderReplay() {
  const w = W('OrderReplay00001', 'Orders: retry parked orders (every 10 min)', ['sample', 'orders']);
  put(w, 'Every 10 minutes', { type: 'n8n-nodes-base.scheduleTrigger', v: 1.2, p: { rule: { interval: [{ field: 'minutes', minutesInterval: 10 }] } } }, [0, 0]);
  put(w, 'Ops: run replay now (webhook)', webhook('orders-replay', 'lastNode'), [0, 180]);
  put(w, 'Find parked orders', pg("SELECT order_id FROM orders.sync WHERE status = 'parked' ORDER BY order_id LIMIT 50;"), [240, 80]);
  put(w, 'Run order steps (sub-workflow)', { type: 'n8n-nodes-base.executeWorkflow', v: 1.2, p: { source: 'database', workflowId: { __rl: true, value: 'OrderSteps000001', mode: 'id' }, mode: 'each', options: { waitForSubWorkflow: true } } }, [480, 80]);
  const L = (a, b) => w.link(a, b);
  L('Every 10 minutes', 'Find parked orders'); L('Ops: run replay now (webhook)', 'Find parked orders'); L('Find parked orders', 'Run order steps (sub-workflow)');
  return w.json();
}

// ---------------------------------------------------------------- write
const err = errorWorkflow();
write('01-telegram-booking-bot', '01_booking_bot.json', booking());
write('01-telegram-booking-bot', '99_ops_error_alert.json', err);
write('02-lead-intake-retries-dlq', '01_lead_intake.json', leadIntake());
write('02-lead-intake-retries-dlq', '02_replay_dead_letters.json', dlqReplay());
write('02-lead-intake-retries-dlq', '99_ops_error_alert.json', err);
write('03-after-hours-missed-call-followup', '01_missed_call_text_back.json', missedCall());
write('03-after-hours-missed-call-followup', '02_sms_reply_triage.json', smsReply());
write('03-after-hours-missed-call-followup', '03_morning_digest.json', digest());
write('03-after-hours-missed-call-followup', '99_ops_error_alert.json', err);
write('04-pdf-pagos-a-google-sheets', '01_pagos_pdf_a_sheets.json', pagosPdf());
write('04-pdf-pagos-a-google-sheets', '01_pagos_pdf_a_sheets_PRODUCCION.json', pagosPdf(true));
write('04-pdf-pagos-a-google-sheets', '99_ops_error_alert.json', err);
write('05-order-sync-partial-failure-recovery', '01_order_webhook.json', orderWebhook());
write('05-order-sync-partial-failure-recovery', '02_order_steps.json', orderSteps());
write('05-order-sync-partial-failure-recovery', '03_retry_parked_orders.json', orderReplay());
write('05-order-sync-partial-failure-recovery', '99_ops_error_alert.json', err);

// Demo credentials (fake values, local mocks only). n8n encrypts them on import.
const creds = [
  { id: CRED.pg.id, name: CRED.pg.name, type: 'postgres', data: { host: '127.0.0.1', port: 54329, database: 'samples', user: 'postgres', password: 'demo-pg-pass', ssl: 'disable' } },
  { id: CRED.hubspot.id, name: CRED.hubspot.name, type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer pat-na1-00000000-demo' } },
  { id: CRED.crm.id, name: CRED.crm.name, type: 'httpHeaderAuth', data: { name: 'x-api-key', value: 'demo-crm-key' } },
  { id: CRED.twilio.id, name: CRED.twilio.name, type: 'httpBasicAuth', data: { user: 'ACdemo0000000000000000000000000000', password: 'demo-auth-token' } },
  { id: CRED.sheets.id, name: CRED.sheets.name, type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer ya29.demo-not-a-real-token' } },
  { id: CRED.tpl.id, name: CRED.tpl.name, type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer demo-3pl-key' } },
  { id: CRED.acct.id, name: CRED.acct.name, type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer demo-accounting-key' } },
];
fs.writeFileSync(path.join(ROOT, '00-shared', 'credentials.demo.json'), JSON.stringify(creds, null, 2));
console.log('wrote 00-shared/credentials.demo.json');
