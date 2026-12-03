// Mock third-party APIs for the n8n samples. No accounts, no keys, no internet.
// node mock-services.mjs   ->  http://127.0.0.1:5680
//
//   /telegram/bot<TOKEN>/sendMessage          Telegram Bot API (subset)
//   /hubspot/crm/v3/objects/contacts[...]      HubSpot CRM v3 contacts (search / create / patch)
//   /enrich?email=                              Clearbit-style enrichment
//   /crm/contacts                               Generic CRM upsert (sample 02)
//   /fsm/...                                    Field-service CRM (ServiceTitan-style, sample 03)
//   /twilio/2010-04-01/Accounts/<sid>/Messages.json   Twilio SMS
//   /slack/webhook                              Slack incoming webhook
//   /sheets/v4/spreadsheets/<id>/values/<range>[:append]   Google Sheets API v4 values (sample 04)
//   /3pl/shipments, /accounting/invoices        3PL + accounting APIs with Idempotency-Key (sample 05)
//   /admin/mode?svc=crm&mode=down|ok|flaky      Inject failures
//   /admin/state, /admin/reset                  Inspect / reset everything
//   /ui/booking.html, /ui/phone.html, /ui/log.html   Demo screens used in the videos
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const PORT = +(process.env.MOCK_PORT || 5680);
const N8N = process.env.N8N_URL || 'http://127.0.0.1:5678';
const DIR = path.dirname(fileURLToPath(import.meta.url));

let S;
function reset() {
  S = {
    modes: { crm: 'ok', enrich: 'ok', hubspot: 'ok', fsm: 'ok', twilio: 'ok', telegram: 'ok', sheets: 'ok', '3pl': 'ok', accounting: 'ok' },
    flakyCounters: {},
    calls: [],                       // every request, for the log screen
    telegram: [],                    // {chat_id, from:'bot'|'user', text, at}
    hubspot: [], hubspotSeq: 501,
    crm: [], dlqHits: 0,
    fsm: { customers: [{ id: 'C-1001', name: 'Dana Whitfield', phone: '+15125550142', address: '88 Elm St' }], leads: [], seq: 7001 },
    sms: [], slack: [], updateSeq: 900000,
    sheets: {
      // Valores que ya calcularon las fórmulas de la hoja (la API devuelve FORMATTED_VALUE por defecto).
      Referencias: [['Referencia', 'Cliente', 'RFC', 'Importe esperado', 'Concepto'],
        ['AG-00042', 'Abarrotes La Palma', 'ALP980714MM2', '3480.50', 'Factura F-1042'],
        ['AG-00412', 'Distribuidora El Sauz', 'DES150310K21', '48720.00', 'Factura F-1412'],
        ['AG-00413', 'Comercial Tequilera del Bajío', 'CTB091122QP4', '15080.00', 'Factura F-1413'],
        ['AG-00415', 'Vinos y Licores Roma', 'VLR120405AB9', '12500.00', 'Factura F-1415'],
        ['AG-00418', 'Exportadora Agave Los Altos', 'EAA101010T55', '96315.75', 'Factura F-1418'],
        ['AG-00420', 'Bar La Cantinita', 'BLC190921RT3', '7830.00', 'Factura F-1420'],
        ['AG-00421', 'Hotel Hacienda Azul', 'HHA140611KL8', '18560.00', 'Factura F-1421'],
        ['AG-00423', 'Minisuper Don Chuy', 'MDC200115P90', '2175.40', 'Factura F-1423']],
      Pagos: [['Fecha de pago', 'Referencia', 'Cliente', 'RFC', 'Importe', 'Clave de rastreo', 'Concepto', 'Archivo', 'Cargado el']],
      'Revisión': [['Fecha de pago', 'Referencia', 'Importe', 'Clave de rastreo', 'Motivo', 'Archivo', 'Detectado el']],
    },
    shipments: [], invoices: [], idem: {}, slowOnce: {},
  };
}
reset();

const now = () => new Date().toISOString();
const log = (svc, method, url, status, note = '') => {
  S.calls.push({ at: now(), svc, method, url, status, note });
  if (S.calls.length > 500) S.calls.shift();
};
function body(req) {
  return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b)); });
}
function parse(raw, type = '') {
  if (!raw) return {};
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  try { return JSON.parse(raw); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
}
function send(res, status, obj, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...headers });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
}
// mode: ok | down (always 503) | flaky (fails the first 2 calls per key, then ok) | slow (6 s)
async function failure(svc, key, res, url, method) {
  const m = S.modes[svc];
  if (m === 'down') { log(svc, method, url, 503, 'injected outage'); send(res, 503, { status: 'error', message: `${svc} unavailable (injected)` }); return true; }
  if (m === 'flaky') {
    const k = svc + ':' + key; S.flakyCounters[k] = (S.flakyCounters[k] || 0) + 1;
    if (S.flakyCounters[k] <= 2) { log(svc, method, url, 429, `flaky attempt ${S.flakyCounters[k]}`); send(res, 429, { status: 'error', message: 'rate limited (injected)' }); return true; }
  }
  if (m === 'slow') await new Promise(r => setTimeout(r, 6000));
  return false;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname, M = req.method;
  if (M === 'OPTIONS') return send(res, 204, '', { 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' });
  const raw = await body(req);
  const b = parse(raw, req.headers['content-type'] || '');

  try {
    // ---------- static demo screens ----------
    if (p.startsWith('/ui/')) {
      const f = path.join(DIR, 'ui', path.basename(p));
      if (!fs.existsSync(f)) return send(res, 404, { error: 'no such page' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(f));
    }

    // ---------- admin ----------
    if (p === '/admin/mode') { S.modes[u.searchParams.get('svc')] = u.searchParams.get('mode'); S.flakyCounters = {}; return send(res, 200, S.modes); }
    if (p === '/admin/reset') { reset(); return send(res, 200, { ok: true }); }
    if (p === '/admin/state') return send(res, 200, S);

    // Demo chat UI -> forwards a Telegram-shaped update to the n8n webhook (avoids CORS).
    if (p === '/ui-api/telegram/send') {
      const upd = {
        update_id: b.update_id || ++S.updateSeq,
        message: { message_id: Date.now() % 1e6, date: Math.floor(Date.now() / 1000), text: b.text,
          chat: { id: +b.chat_id, type: 'private', first_name: b.first_name },
          from: { id: +b.chat_id, is_bot: false, first_name: b.first_name } },
      };
      S.telegram.push({ chat_id: +b.chat_id, from: 'user', text: b.text, at: now() });
      const times = b.repeat ? 2 : 1;                  // simulate Telegram re-delivering the same update
      const results = [];
      for (let i = 0; i < times; i++) {
        const r = await fetch(`${N8N}/webhook/${b.path || 'tg-booking'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(upd) });
        results.push(r.status);
      }
      return send(res, 200, { update_id: upd.update_id, n8n: results });
    }
    if (p === '/ui-api/telegram/messages') return send(res, 200, S.telegram.filter(m => m.chat_id === +u.searchParams.get('chat_id')));

    // ---------- Telegram Bot API ----------
    let m;
    if ((m = p.match(/^\/telegram\/bot([^/]+)\/(\w+)$/))) {
      if (await failure('telegram', 'x', res, p, M)) return;
      if (m[2] === 'sendMessage') {
        S.telegram.push({ chat_id: +b.chat_id, from: 'bot', text: b.text, at: now() });
        log('telegram', M, '/bot***/sendMessage', 200, `to ${b.chat_id}: ${String(b.text).slice(0, 60)}`);
        return send(res, 200, { ok: true, result: { message_id: Date.now() % 1e6, chat: { id: +b.chat_id }, text: b.text } });
      }
      return send(res, 200, { ok: true, result: true });
    }

    // ---------- HubSpot CRM v3 (contacts) ----------
    if (p.startsWith('/hubspot/crm/v3/objects/contacts')) {
      if (!String(req.headers.authorization || '').startsWith('Bearer ')) { log('hubspot', M, p, 401, 'missing bearer'); return send(res, 401, { status: 'error', message: 'Authentication credentials not found.', category: 'INVALID_AUTHENTICATION' }); }
      if (await failure('hubspot', 'x', res, p, M)) return;
      if (p.endsWith('/search') && M === 'POST') {
        const email = b.filterGroups?.[0]?.filters?.find(f => f.propertyName === 'email')?.value?.toLowerCase();
        // mode 'stale' = search index lagging behind writes (real HubSpot search is eventually consistent)
        const results = S.modes.hubspot === 'stale' ? [] : S.hubspot.filter(c => c.properties.email === email);
        log('hubspot', M, '/crm/v3/objects/contacts/search', 200, `email=${email} -> ${results.length} found`);
        return send(res, 200, { total: results.length, results });
      }
      if (p === '/hubspot/crm/v3/objects/contacts' && M === 'POST') {
        const email = String(b.properties?.email || '').toLowerCase();
        const ex = S.hubspot.find(c => c.properties.email === email);
        if (ex) { log('hubspot', M, '/crm/v3/objects/contacts', 409, `conflict, existing ${ex.id}`); return send(res, 409, { status: 'error', message: `Contact already exists. Existing ID: ${ex.id}`, category: 'CONFLICT' }); }
        const c = { id: String(S.hubspotSeq++), properties: { ...b.properties, email }, createdAt: now(), updatedAt: now() };
        S.hubspot.push(c); log('hubspot', M, '/crm/v3/objects/contacts', 201, `created ${c.id} ${email}`);
        return send(res, 201, c);
      }
      if ((m = p.match(/contacts\/(\d+)$/)) && M === 'PATCH') {
        const c = S.hubspot.find(x => x.id === m[1]);
        if (!c) return send(res, 404, { status: 'error', message: 'not found' });
        Object.assign(c.properties, b.properties || {}); c.updatedAt = now();
        log('hubspot', M, `/crm/v3/objects/contacts/${c.id}`, 200, `updated ${c.properties.email}`);
        return send(res, 200, c);
      }
      if (M === 'GET') return send(res, 200, { results: S.hubspot });
    }

    // ---------- Enrichment ----------
    if (p === '/enrich') {
      const email = u.searchParams.get('email') || '';
      if (await failure('enrich', email, res, p, M)) return;
      const domain = email.split('@')[1] || '';
      const known = { 'northwind.io': { company: 'Northwind Logistics', employees: 240, industry: 'Logistics', country: 'US' },
                      'acme-dental.com': { company: 'Acme Dental Group', employees: 35, industry: 'Healthcare', country: 'US' } };
      const r = known[domain] || { company: null, employees: null, industry: null, country: null };
      log('enrich', M, `/enrich?email=${email}`, 200, r.company || 'no match');
      return send(res, 200, { email, domain, ...r });
    }

    // ---------- Generic CRM (sample 02) ----------
    if (p === '/crm/contacts' && M === 'POST') {
      if (!req.headers['x-api-key']) { log('crm', M, p, 401, 'missing api key'); return send(res, 401, { error: 'missing x-api-key' }); }
      if (await failure('crm', b.email, res, p, M)) return;
      let c = S.crm.find(x => x.email === b.email);
      const created = !c;
      if (!c) { c = { id: 'crm_' + (S.crm.length + 1), email: b.email }; S.crm.push(c); }
      Object.assign(c, b, { updatedAt: now() });
      log('crm', M, p, created ? 201 : 200, `${created ? 'created' : 'updated'} ${b.email}`);
      return send(res, created ? 201 : 200, c);
    }
    if (p === '/crm/contacts' && M === 'GET') return send(res, 200, S.crm);

    // ---------- Field-service CRM (sample 03) ----------
    if (p.startsWith('/fsm/')) {
      if (await failure('fsm', 'x', res, p, M)) return;
      if (p === '/fsm/customers' && M === 'GET') {
        const phone = u.searchParams.get('phone');
        const r = S.fsm.customers.filter(c => c.phone === phone);
        log('fsm', M, `/fsm/customers?phone=${phone}`, 200, `${r.length} found`);
        return send(res, 200, { data: r });
      }
      if (p === '/fsm/leads' && M === 'POST') {
        const open = S.fsm.leads.find(l => l.phone === b.phone && l.status !== 'closed');
        if (open) { Object.assign(open, b, { updatedAt: now(), touches: (open.touches || 1) + 1 }); log('fsm', M, p, 200, `merged into ${open.id}`); return send(res, 200, open); }
        const l = { id: 'L-' + S.fsm.seq++, status: 'new', replied: false, touches: 1, ...b, createdAt: now() };
        S.fsm.leads.push(l); log('fsm', M, p, 201, `lead ${l.id} ${b.phone}`);
        return send(res, 201, l);
      }
      if ((m = p.match(/^\/fsm\/leads\/([\w-]+)$/))) {
        const l = S.fsm.leads.find(x => x.id === m[1]);
        if (!l) return send(res, 404, { error: 'not found' });
        if (M === 'PATCH') { Object.assign(l, b, { updatedAt: now() }); log('fsm', M, p, 200, JSON.stringify(b).slice(0, 60)); }
        else log('fsm', M, p, 200, `status=${l.status} replied=${l.replied}`);
        return send(res, 200, l);
      }
      if (p === '/fsm/leads' && M === 'GET') {
        const phone = u.searchParams.get('phone');
        const r = phone ? S.fsm.leads.filter(l => l.phone === phone) : S.fsm.leads;
        log('fsm', M, req.url, 200, `${r.length} leads`);
        return send(res, 200, { data: r });
      }
    }

    // ---------- Twilio SMS ----------
    if ((m = p.match(/^\/twilio\/2010-04-01\/Accounts\/(\w+)\/Messages\.json$/)) && M === 'POST') {
      if (!String(req.headers.authorization || '').startsWith('Basic ')) { log('twilio', M, p, 401, 'no basic auth'); return send(res, 401, { code: 20003, message: 'Authenticate' }); }
      if (await failure('twilio', 'x', res, p, M)) return;
      const sms = { sid: 'SM' + Math.random().toString(16).slice(2, 18), to: b.To, from: b.From, body: b.Body, status: 'queued', at: now(), direction: 'outbound' };
      S.sms.push(sms); log('twilio', M, '/Messages.json', 201, `to ${b.To}: ${String(b.Body).slice(0, 50)}`);
      return send(res, 201, sms);
    }
    // Demo phone UI -> sends an inbound SMS to the n8n webhook, Twilio-style (form-encoded).
    if (p === '/ui-api/sms/inbound') {
      S.sms.push({ to: b.To, from: b.From, body: b.Body, at: now(), direction: 'inbound' });
      const r = await fetch(`${N8N}/webhook/${b.path || 'sms-inbound'}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: b.From, To: b.To, Body: b.Body, MessageSid: 'SM' + Date.now() }).toString() });
      return send(res, 200, { n8n: r.status });
    }
    if (p === '/ui-api/call/missed') {
      const r = await fetch(`${N8N}/webhook/${b.path || 'missed-call'}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ CallSid: 'CA' + Date.now(), From: b.From, To: b.To, CallStatus: b.CallStatus || 'no-answer', Timestamp: b.Timestamp || new Date().toUTCString() }).toString() });
      log('phone', 'POST', '/missed-call', r.status, `from ${b.From}`);
      return send(res, 200, { n8n: r.status });
    }
    if (p === '/ui-api/sms') return send(res, 200, S.sms);

    // ---------- Google Sheets API v4 (values) ----------
    if (p.startsWith('/sheets/v4/spreadsheets/')) {
      if (!String(req.headers.authorization || '').startsWith('Bearer ')) { log('sheets', M, p, 401, 'missing bearer'); return send(res, 401, { error: { code: 401, message: 'Request is missing required authentication credential.', status: 'UNAUTHENTICATED' } }); }
      if (await failure('sheets', p, res, p, M)) return;
      const m = decodeURIComponent(p).match(/^\/sheets\/v4\/spreadsheets\/([^/]+)\/values\/(.+?)(:append)?$/);
      if (!m) return send(res, 404, { error: { code: 404, message: 'not found' } });
      const tab = m[2].split('!')[0].replace(/^'|'$/g, '');
      if (!S.sheets[tab]) { log('sheets', M, p, 400, 'no tab ' + tab); return send(res, 400, { error: { code: 400, message: 'Unable to parse range: ' + m[2], status: 'INVALID_ARGUMENT' } }); }
      if (m[3] && M === 'POST') {
        const rows = (b.values || []).map(r => r.map(v => (typeof v === 'string' && v.startsWith("'")) ? v.slice(1) : v));
        const start = S.sheets[tab].length + 1;
        S.sheets[tab].push(...rows);
        log('sheets', M, `${tab}!append`, 200, `${rows.length} row(s)`);
        return send(res, 200, { spreadsheetId: m[1], tableRange: `${tab}!A1`, updates: { spreadsheetId: m[1], updatedRange: `${tab}!A${start}:I${start + rows.length - 1}`, updatedRows: rows.length } });
      }
      log('sheets', M, `${tab}!read`, 200, `${S.sheets[tab].length} row(s)`);
      return send(res, 200, { range: `${tab}!A1:Z1000`, majorDimension: 'ROWS', values: S.sheets[tab] });
    }

    // ---------- 3PL + accounting (sample 05): Idempotency-Key, 429/503 injection, commit-then-timeout ----------
    const idemApi = async (svc, list, prefix, make) => {
      const key = req.headers['idempotency-key'];
      if (!String(req.headers.authorization || '').startsWith('Bearer ')) { log(svc, M, p, 401, 'missing bearer'); return send(res, 401, { error: 'unauthorized' }); }
      if (!key) { log(svc, M, p, 400, 'no Idempotency-Key'); return send(res, 400, { error: 'Idempotency-Key header required' }); }
      if (await failure(svc, key, res, p, M)) return;
      if (S.idem[svc + key]) { log(svc, M, p, 200, `replayed ${S.idem[svc + key].id} (same key)`); return send(res, 200, { ...S.idem[svc + key], idempotent_replay: true }); }
      const rec = { id: prefix + (1000 + list.length + 1), ...make(), created_at: now() };
      list.push(rec); S.idem[svc + key] = rec;
      if (S.modes[svc] === 'commit-then-timeout' && !S.slowOnce[svc + key]) {
        S.slowOnce[svc + key] = 1; log(svc, M, p, 201, `created ${rec.id}, response delayed 6 s`);
        await new Promise(r => setTimeout(r, 6000));
        return send(res, 201, rec);
      }
      log(svc, M, p, 201, `created ${rec.id}`);
      return send(res, 201, rec);
    };
    if (p === '/3pl/shipments' && M === 'POST') return idemApi('3pl', S.shipments, 'SHP-', () => ({ order: b.order_ref, items: (b.items || []).length, ship_to: b.ship_to && b.ship_to.city }));
    if (p === '/accounting/invoices' && M === 'POST') return idemApi('accounting', S.invoices, 'INV-', () => ({ order: b.reference, total: b.total, customer: b.customer && b.customer.email }));

    // ---------- Slack ----------
    if (p === '/slack/webhook' && M === 'POST') {
      S.slack.push({ at: now(), text: b.text, blocks: b.blocks });
      log('slack', M, p, 200, String(b.text).slice(0, 70));
      return send(res, 200, 'ok', { 'content-type': 'text/plain' });
    }

    send(res, 404, { error: 'unknown route', path: p });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`mock services on http://127.0.0.1:${PORT}`));
