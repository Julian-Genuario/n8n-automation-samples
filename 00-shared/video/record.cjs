// Records a ~2 min silent screen video of one sample: n8n editor + live test run, with captions.
// node record.cjs 01|02|03   -> NN-*/evidence/demo_video.mp4 (+ screenshots)
// Uses its own throwaway Chrome profile (no personal browser profile involved).
const pw = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const N8N = 'http://127.0.0.1:5678', MOCK = 'http://127.0.0.1:5680';
const ROOT = path.resolve(__dirname, '..', '..');
const W = 1600, H = 900;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const which = process.argv[2];
const DIRS = { '01': '01-telegram-booking-bot', '02': '02-lead-intake-retries-dlq', '03': '03-after-hours-missed-call-followup', '04': '04-pdf-pagos-a-google-sheets', '05': '05-order-sync-partial-failure-recovery' };
const OUT = path.join(ROOT, DIRS[which], 'evidence');

const CAPTION_JS = `
window.__cap = (t, sub) => {
  let el = document.getElementById('__cap');
  if (!el) {
    el = document.createElement('div'); el.id = '__cap';
    Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '22px', transform: 'translateX(-50%)', zIndex: 2147483647,
      background: 'rgba(16,19,24,.93)', color: '#fff', font: '600 21px/1.35 "Segoe UI",system-ui,sans-serif', padding: '11px 20px',
      borderRadius: '10px', maxWidth: '1340px', textAlign: 'center', boxShadow: '0 6px 22px rgba(0,0,0,.35)', pointerEvents: 'none' });
    document.documentElement.appendChild(el);
  }
  el.innerHTML = t ? t + (sub ? '<div style="font-weight:400;font-size:16px;opacity:.86;margin-top:4px">' + sub + '</div>' : '') : '';
  el.style.display = t ? 'block' : 'none';
};`;

let page, current = ['', ''];
async function cap(t, sub = '') { current = [t, sub]; await page.evaluate(([a, b]) => window.__cap && window.__cap(a, b), current).catch(() => {}); }
async function go(url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(url.startsWith(N8N) ? 3500 : 1200);
  await page.evaluate(CAPTION_JS); await cap(...current);
}
async function card(title, lines, ms = 5500, kicker = 'n8n sample build') {
  await page.setContent(`<html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1216;color:#e8ecf1;font-family:Segoe UI,system-ui,sans-serif">
  <div style="max-width:1150px;padding:40px"><div style="font-size:15px;letter-spacing:.14em;text-transform:uppercase;color:#7d8a99;margin-bottom:18px">${kicker}</div>
  <div style="font-size:44px;font-weight:700;line-height:1.18;margin-bottom:26px">${title}</div>
  ${lines.map(l => `<div style="font-size:22px;color:#b9c3ce;margin:9px 0">${l}</div>`).join('')}</div></body></html>`);
  await page.evaluate(CAPTION_JS); await cap('');
  await sleep(ms);
}
async function openWorkflow(id) {
  await go(`${N8N}/workflow/${id}`);
  await dismissChecklist();
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator('[data-test-id="zoom-to-fit"]').click({ timeout: 3000 }).catch(() => page.keyboard.press('1'));
  await sleep(800);
}
function node(name) { return page.locator('[data-test-id="canvas-node"]', { hasText: name }).first(); }
async function zoomAt(name, steps = 3) {
  const b = await node(name).boundingBox();
  if (!b) return;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.down('Control');
  for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, -120); await sleep(120); }
  await page.keyboard.up('Control');
  await sleep(700);
}
async function fit() { await page.locator('[data-test-id="zoom-to-fit"]').click({ timeout: 3000 }).catch(() => page.keyboard.press('1')); await sleep(900); }
async function openNode(name, tab) {
  await node(name).dblclick(); await sleep(1500);
  if (tab) { await page.locator(`[data-test-id="tab-${tab}"]`).click().catch(() => {}); await sleep(900); }
}
async function closeNode() { await page.locator('[data-test-id="ndv-close-button"]').click().catch(() => page.keyboard.press('Escape')); await sleep(800); }
async function scrollNdv(px) { await page.mouse.move(W / 2, H / 2); await page.mouse.wheel(0, px); await sleep(700); }
async function shot(name) { await page.screenshot({ path: path.join(OUT, name) }); }
const api = (p, body, form) => fetch(MOCK + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const n8nPost = (p, body) => fetch(N8N + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.text() }));
const mode = (svc, m) => fetch(`${MOCK}/admin/mode?svc=${svc}&mode=${m}`);
const flatted = require('flatted');
let ctxRef;
// Most recent execution of a workflow in which a given node actually ran.
async function findExecution(workflowId, nodeName) {
  const f = encodeURIComponent(JSON.stringify({ workflowId }));
  const list = await (await ctxRef.request.get(`${N8N}/rest/executions?filter=${f}&limit=60`)).json();
  for (const e of (list.data.results || list.data)) {
    const full = await (await ctxRef.request.get(`${N8N}/rest/executions/${e.id}`)).json();
    const run = flatted.parse(full.data.data).resultData.runData;
    if (run[nodeName]) return e.id;
  }
  return null;
}
async function dismissChecklist() {
  const ign = page.getByText('Ignore for all workflows');
  if (await ign.isVisible().catch(() => false)) {
    await ign.click({ timeout: 3000 }).catch(() => {}); await sleep(600);
    const confirm = page.locator('.el-message-box__btns button', { hasText: 'Ignore for all workflows' });
    if (await confirm.isVisible().catch(() => false)) { await confirm.click({ timeout: 3000 }).catch(() => {}); await sleep(600); }
  }
  const box = page.locator('.el-message-box__btns button', { hasText: 'Ignore for all workflows' });
  if (await box.isVisible().catch(() => false)) { await box.click({ timeout: 3000 }).catch(() => {}); await sleep(600); }
}
async function openExecution(workflowId, nodeName) {
  const id = await findExecution(workflowId, nodeName);
  await go(`${N8N}/workflow/${workflowId}/executions${id ? '/' + id : ''}`);
  await dismissChecklist();
  await sleep(1500);
  return id;
}

// ------------------------------------------------------------------ scenes
async function sample01() {
  const { db } = await import('../testkit.mjs');
  await fetch(MOCK + '/admin/reset');
  await db('TRUNCATE booking.bookings, booking.sessions, booking.processed_updates, booking.crm_outbox RESTART IDENTITY');
  await card('Telegram booking bot: no double bookings, no restarts, no duplicate CRM contacts',
    ['n8n + Postgres (exclusion constraint) + HubSpot', 'Telegram and HubSpot are mocked locally with the real API shapes, so this runs without accounts', 'No voice: captions explain each step']);
  await openWorkflow('BookingBot000001');
  await cap('The whole flow', 'Telegram webhook -> claim update_id -> load state -> route: list slots / book / cancel -> HubSpot -> save state -> reply');
  await sleep(7000); await shot('01_editor_overview.png');
  await zoomAt('Claim update_id + load session', 4);
  await cap('Idempotency + state in one query', 'Telegram re-sends an update if it is slow to get a 200: each update_id is claimed once, repeats are ignored');
  await sleep(6500);
  await fit();
  await openNode('Insert booking (DB blocks overlaps)');
  await cap('Slot locking lives in the database', 'EXCLUDE USING gist (resource WITH =, slot WITH &&) WHERE status = confirmed. Cancelled rows never block a slot');
  await sleep(8000); await shot('02_insert_booking_node.png');
  await closeNode();
  await zoomAt('Resolve contact id (search hit or 409)', 3);
  await cap('Clean HubSpot sync', 'Search by email -> update, else create. If a parallel submit created it first, the 409 gives the id. HubSpot down -> outbox, booking still confirmed');
  await sleep(8000); await shot('03_hubspot_branch.png');

  await go(`${MOCK}/ui/booking.html`);
  const type = async (chat, text) => { await page.fill(`#c${chat} input`, text); await sleep(350); await page.click(`#c${chat} button`); await sleep(1700); };
  await cap('Two test users talk to the bot', 'Each pane sends a real Telegram-format update to the n8n webhook');
  await type(1001, '/start'); await type(1001, 'alice@example.com');
  await type(1002, '/start'); await type(1002, 'bob@example.com');
  await sleep(1200);
  await cap('Both confirm 10:00 at the same moment', 'Two executions race; Postgres lets exactly one insert through');
  await page.fill('#c1001 input', '10:00'); await page.fill('#c1002 input', '10:00'); await sleep(900);
  await Promise.all([page.click('#c1001 button'), page.click('#c1002 button')]);
  await sleep(4500); await shot('04_race_result.png');
  const loser = (await page.locator('#c1001 .m.bot').last().textContent()).startsWith('Booked') ? 1002 : 1001;
  const winner = loser === 1001 ? 1002 : 1001;
  await cap('The loser is not dropped', 'Same conversation, same state: closest open slots are offered right away');
  await sleep(5000);
  await type(loser, '11:00'); await sleep(2500);
  await cap('Booked from the same conversation', 'No restart, no "please start again"');
  await sleep(3500);
  await cap('Telegram re-delivers the same update twice', 'The second copy hits the update_id claim and is ignored: one reply only');
  await api('/ui-api/telegram/send', { chat_id: winner, first_name: winner === 1001 ? 'Alice' : 'Bob', text: '/start', repeat: true });
  await sleep(3500);
  await type(winner, '14:00'); await sleep(2500);
  await cap('Repeat booking, same email', 'HubSpot panel: still one contact per person, last_booking updated (PATCH, not a new record)');
  await sleep(5500); await shot('05_hubspot_no_duplicates.png');
  await cap('/cancel frees the slot immediately', 'Status flips to cancelled, which is outside the constraint');
  await type(winner, '/cancel'); await sleep(2000);
  await type(loser, '/start'); await sleep(3500);
  await shot('06_cancel_frees_slot.png');

  await cap('Every message is one n8n execution', 'Opening the execution of the losing 10:00 request...');
  await openExecution('BookingBot000001', 'Offer alternatives (keep state)');
  await cap('Execution of the losing 10:00 request', 'Insert returned no row -> "Find nearest open slots" -> alternatives -> reply');
  await sleep(7000); await shot('07_execution_conflict_path.png');
  await card('Included in the sample folder', ['Workflow JSON (import into any n8n 1.x / 2.x)', 'schema.sql with the exclusion constraint', 'run-tests.mjs: 18 end-to-end checks, all passing (race, re-delivery, 409 race, HubSpot outage, cancel)', 'README with setup and credentials list'], 7000);
}

async function sample02() {
  const { db } = await import('../testkit.mjs');
  await fetch(MOCK + '/admin/reset');
  await db('TRUNCATE leads.seen, leads.dead_letter RESTART IDENTITY');
  const leads = JSON.parse(fs.readFileSync(path.join(ROOT, DIRS['02'], 'test-data', 'leads.json'), 'utf8'));
  await card('Lead intake that survives bad days', ['Every external call: retries + an error output + a fallback', 'CRM down -> dead-letter queue + replay, nothing is dropped', 'Enrichment, CRM and Slack are local mocks that can be switched to fail on demand']);
  await openWorkflow('LeadIntake000001');
  await cap('The scenario in the editor', 'Webhook -> validate -> dedupe -> enrich -> score -> CRM -> respond. Red "error" outputs are the failure paths');
  await sleep(7500); await shot('01_editor_overview.png');
  await zoomAt('Enrich: company lookup (3 tries)', 4);
  await cap('Naming: "&lt;system&gt;: &lt;action&gt; (&lt;policy&gt;)"', 'e.g. "Enrich: company lookup (3 tries)", "Dead-letter: park lead for replay". You can read the run from the node list alone');
  await sleep(7500);
  await fit();
  await openNode('CRM: upsert contact (3 tries)', 'settings');
  await cap('Retry policy on the node', 'Retry on fail: 3 tries, 2 s apart. On error: continue using the error output (goes to the dead-letter branch)');
  await scrollNdv(400);
  await sleep(7500); await shot('02_crm_node_settings.png');
  await closeNode();

  await go(`${MOCK}/ui/log.html`);
  const send = async (lead, label) => { const r = await n8nPost('/webhook/lead-intake', lead); await cap(label, `HTTP ${r.status}  ${r.body}`); return r; };
  await mode('enrich', 'flaky');
  await cap('1. Enrichment API is flaky (429, 429, 200)', 'Sending a hot lead...');
  await send(leads.hot_lead, '1. Enrichment API is flaky: retried until it answered');
  await sleep(6000); await shot('03_flaky_enrichment.png');
  await mode('enrich', 'ok');
  await send({ ...leads.hot_lead, email: 'MAYA.CHEN@northwind.io' }, '2. Same email again (different case): duplicate, CRM not called');
  await sleep(5000);
  await send(leads.invalid, '3. Bad payload: 422 with reasons, nothing downstream runs');
  await sleep(5000);
  await mode('enrich', 'down');
  await send(leads.unknown_domain, '4. Enrichment fully down: domain-only fallback, lead still created');
  await sleep(5500);
  await mode('enrich', 'ok'); await mode('crm', 'down');
  await cap('5. CRM down', 'Sending a lead while the CRM returns 503...');
  await send(leads.parked_lead, '5. CRM down: 3 tries, then parked in the dead-letter table, #ops warned, caller gets 202');
  await sleep(7000); await shot('04_crm_down_dead_letter.png');
  await mode('crm', 'ok');
  await cap('6. CRM is back: the replay workflow drains the queue', 'Runs every 10 min (triggered by hand here)');
  await n8nPost('/webhook/replay-dlq', {});
  await sleep(6500); await shot('05_replay.png');

  await openExecution('LeadIntake000001', 'Dead-letter: park lead for replay');
  await cap('How the failure was handled, step by step', 'Execution of the CRM-down lead: CRM node error output -> dead-letter -> Slack -> 202');
  await sleep(8000); await shot('06_execution_failure_path.png');
  await openWorkflow('OpsErrorAlert001');
  await cap('Anything unexpected', 'All workflows point to this Error Trigger workflow, which posts workflow, node, message and execution id to #ops-alerts');
  await sleep(6000);
  await card('Included in the sample folder', ['Lead intake + dead-letter replay + error-alert workflows (JSON)', 'schema.sql (dedupe table + dead-letter queue)', 'run-tests.mjs: 20 end-to-end checks, all passing', 'README with setup, credentials and naming convention'], 7000);
}

async function sample03() {
  await fetch(MOCK + '/admin/reset');
  await card('"We miss calls after 5 pm and on weekends"', ['Missed call -> instant text-back -> CRM lead -> triage the reply -> one follow-up -> morning digest', 'Example business: a plumbing company. Twilio, CRM and Slack are local mocks with real API shapes', 'No voice: captions explain each step']);
  await openWorkflow('MissedCall000001');
  await cap('Workflow 1: missed call -> text-back', 'Business-hours check, known/new caller wording, lead create-or-merge, one follow-up after a wait');
  await sleep(7500); await shot('01_editor_missed_call.png');
  await zoomAt('Normalize call + business hours', 3);
  await cap('Open or closed is computed in the business time zone', 'America/Chicago, Mon-Fri 8-17. Answered calls and non-mobile numbers are ignored');
  await sleep(6000);
  await fit();
  await zoomAt('First touch for this lead?', 3);
  await cap('Repeat calls merge into the same CRM lead', 'Only the first touch gets a text; after the wait, one follow-up only if there was no reply, no opt-out and none sent yet');
  await sleep(7000);
  await go(`${MOCK}/ui/phone.html`);
  await cap('Tuesday 9:40 pm: a new customer calls, nobody answers', 'The phone system posts the missed call to n8n');
  await sleep(2500);
  await page.evaluate(() => window.callBiz('Wed, 02 Dec 2026 03:40:00 GMT'));
  await sleep(3500);
  await cap('Text-back arrives within seconds', 'Lead created in the CRM, marked after-hours');
  await sleep(6000); await shot('02_text_back.png');
  await cap('No reply yet: one follow-up after the wait', 'Demo wait is 25 s (15 min in production). Only one follow-up, then it stops');
  await sleep(23000); await shot('03_follow_up.png');
  await cap('The customer replies: water coming through the ceiling', 'Workflow 2 classifies the reply: emergency / booking / opt-out / other');
  await page.fill('#t', '1 - water coming through the ceiling'); await sleep(700); await page.click('#f button');
  await sleep(4000);
  await cap('Emergency path', 'On-call tech paged by SMS, #dispatch alerted, customer told help is coming, CRM lead -> dispatching');
  await sleep(7000); await shot('04_emergency_triage.png');
  await openWorkflow('SmsReply00000001');
  await cap('Workflow 2: reply triage', 'Keyword rules (free, predictable). STOP is honored. An LLM classifier can replace one node if wanted');
  await sleep(7000); await shot('05_editor_triage.png');
  await go(`${MOCK}/ui/phone.html`);
  await cap('Workflow 3: 7:45 am digest for the owner', 'Overnight missed calls, what each caller wanted, what was already handled');
  await n8nPost('/webhook/morning-digest', {});
  await sleep(6500); await shot('06_morning_digest.png');
  await card('Included in the sample folder', ['3 workflows (JSON) + error-alert workflow', 'run-tests.mjs: 16 end-to-end checks, all passing (after-hours vs daytime, known caller, emergency, booking, STOP, repeat calls, follow-up, digest)', 'README with setup and the credentials to connect (Twilio, CRM, Slack)'], 7000);
}

// ------------------------------------------------------------------ 04 (español)
async function sample04() {
  const TD = path.join(ROOT, DIRS['04'], 'test-data');
  const upload = async (file) => {
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(path.join(TD, file))], { type: 'application/pdf' }), file);
    const r = await fetch(N8N + '/webhook/pagos-pdf', { method: 'POST', body: fd });
    return r.json().catch(() => ({}));
  };
  await fetch(MOCK + '/admin/reset');
  await card('Comprobantes de pago en PDF -> Google Sheets, sin copiar a mano',
    ['n8n lee la tabla del PDF, cruza cada pago con la hoja "Referencias" y lo carga en "Pagos"', 'Lo que no coincide va a "Revisión" con el motivo. Nada se carga dos veces', 'Datos inventados. Google Sheets simulado localmente con la forma real de la API v4. Sin voz: los rótulos explican cada paso'], 7000, 'n8n · solución a medida');
  const png = fs.readFileSync(path.join(TD, 'relacion_pagos_nov_a.png')).toString('base64');
  await page.setContent(`<html><body style="margin:0;background:#525659;display:flex;justify-content:center;overflow:hidden"><img src="data:image/png;base64,${png}" style="height:1500px;margin-top:-40px;box-shadow:0 0 18px #000"></body></html>`);
  await page.evaluate(CAPTION_JS);
  await cap('El PDF de entrada: relación de pagos SPEI', '8 movimientos con fecha, referencia, clave de rastreo, ordenante, RFC e importe');
  await sleep(6500);
  await openWorkflow('PagosPdfSheets01');
  await cap('El flujo completo en n8n', 'Recibir PDF -> leer texto -> leer Referencias, Pagos y Revisión -> cruzar -> agregar filas en lote -> responder resumen');
  await sleep(7500); await shot('01_editor.png');
  await openNode('Interpretar tabla y cruzar con Referencias');
  await cap('El cruce, en un solo nodo Code', 'Cada renglón: referencia válida -> existe en Referencias -> importe igual al esperado. Si no, va a Revisión con el motivo');
  await sleep(8500); await shot('02_nodo_cruce.png');
  await closeNode();

  await go(`${MOCK}/ui/sheets.html`);
  await cap('La planilla antes de empezar', 'Referencias tiene lo que calculan las fórmulas (referencia, cliente, RFC, importe esperado). Pagos y Revisión vacías');
  await sleep(5500);
  await cap('Se sube relacion_pagos_nov_a.pdf', 'Procesando...');
  let r = await upload('relacion_pagos_nov_a.pdf');
  await cap(`${r.cargados} pagos cargados en Pagos, ${r.a_revision} a Revisión`, 'Importe distinto (esperaba 12,500), pago sin referencia y referencia que no existe en la hoja. AG-00042 conserva los ceros');
  await sleep(9000); await shot('03_planilla_cargada.png');
  r = await upload('relacion_pagos_nov_a.pdf');
  await cap('El mismo PDF otra vez: 0 filas nuevas', `${r.duplicados_ignorados} duplicados ignorados por la clave de rastreo`);
  await sleep(5500);
  r = await upload('relacion_pagos_nov_b.pdf');
  await cap('Segundo PDF de la quincena', `${r.cargados} pagos nuevos cargados, ${r.duplicados_ignorados} repetido ignorado`);
  await sleep(6000);
  r = await upload('comprobante_escaneado.pdf');
  await cap('PDF escaneado (es una imagen, no tiene texto)', 'No se pierde: queda en Revisión como "requiere OCR o carga manual"');
  await sleep(6500); await shot('04_revision.png');
  await openExecution('PagosPdfSheets01', 'Sheets: agregar filas a Pagos');
  await cap('Cada ejecución queda registrada en n8n', 'Se ve qué entró, qué se cargó y qué se mandó a Revisión. Si Google falla, 3 reintentos y aviso por error');
  await sleep(7000); await shot('05_ejecucion.png');
  await card('Qué incluye', ['Workflow listo para importar: versión demo y versión con tu credencial de Google', 'PDFs de prueba + 20 pruebas de punta a punta, todas pasan', 'Patrón de referencia, columnas y tolerancia del importe en un solo nodo "Config"', 'Entrada por webhook; también puede leer adjuntos de Gmail o una carpeta de Drive'], 7500, 'n8n · solución a medida');
}

// ------------------------------------------------------------------ 05
async function sample05() {
  const { db } = await import('../testkit.mjs');
  const { order, sendOrder } = await import(require('url').pathToFileURL(path.join(ROOT, DIRS['05'], 'test-data', 'orders.mjs')).href);
  const HOOK = N8N + '/webhook/shopify-orders';
  await fetch(MOCK + '/admin/reset');
  await db('TRUNCATE orders.sync');
  await card('Order sync that survives partial failures',
    ['Shopify order -> 3PL shipment + accounting invoice, each step saved as it succeeds', 'Retries with idempotency keys, parked steps replayed later, never a double shipment', '3PL, accounting and Slack are local mocks that fail on demand. No voice: captions explain each step']);
  await openWorkflow('OrderWebhook0001');
  await cap('Entry point: verify, dedupe, answer fast', 'HMAC check on the raw body -> claim the order id in Postgres -> 200 to Shopify in ~100 ms -> run the steps');
  await sleep(7500); await shot('01_editor_webhook.png');
  await openWorkflow('OrderSteps000001');
  await cap('The steps, as a resumable sub-workflow', 'Only missing steps run. Each call: 3 tries, then its error output records the failure and the next step still runs');
  await sleep(7500); await shot('02_editor_steps.png');
  await openNode('3PL: create shipment (3 tries)');
  await cap('Naming: "&lt;system&gt;: &lt;action&gt; (&lt;retry policy&gt;)"', 'Idempotency-Key = order id + step, so a retry after a timeout cannot create a second shipment');
  await sleep(7500);
  await closeNode();

  await go(`${MOCK}/ui/orders.html`);
  await cap('1. Normal order', 'Shipment and invoice created');
  await sendOrder(HOOK, order(5550000000001)); await sleep(4500);
  await fetch(`${MOCK}/admin/mode?svc=3pl&mode=flaky`);
  await cap('2. 3PL rate-limits us (429, 429)', 'Retried 1.5 s apart, then it goes through');
  await sendOrder(HOOK, order(5550000000002)); await sleep(7000); await shot('03_flaky_3pl.png');
  await fetch(`${MOCK}/admin/mode?svc=3pl&mode=commit-then-timeout`);
  await cap('3. 3PL creates the shipment but answers too late (timeout)', 'The retry sends the same Idempotency-Key: the 3PL replays SHP-1003 instead of shipping twice');
  await sendOrder(HOOK, order(5550000000003)); await sleep(9000);
  await fetch(`${MOCK}/admin/mode?svc=3pl&mode=ok`); await fetch(`${MOCK}/admin/mode?svc=accounting&mode=down`);
  await cap('4. Accounting is down', 'Shipment still goes out. The invoice step is parked and #ops is told it will auto-retry');
  await sendOrder(HOOK, order(5550000000004)); await sleep(8500); await shot('04_accounting_down.png');
  await fetch(`${MOCK}/admin/mode?svc=accounting&mode=ok`);
  await cap('5. Accounting is back: the replay job runs (every 10 min, by hand here)', 'Only the invoice is created. The 3PL is not called again');
  await fetch(N8N + '/webhook/orders-replay', { method: 'POST' }); await sleep(6500); await shot('05_replay.png');
  await openExecution('OrderSteps000001', 'Record accounting error');
  await cap('How the failure was handled, step by step', 'Order #1004: shipment saved -> invoice failed 3 times -> error recorded -> status parked -> Slack');
  await sleep(8500); await shot('06_execution_failure_path.png');
  await card('Included in the sample folder', ['3 workflows (webhook, resumable steps, replay) + error-alert workflow', 'schema.sql: one row per order with each step\'s result id', 'run-tests.mjs: 17 end-to-end checks, all passing (bad HMAC, duplicates, 429, timeout, outage, 5 attempts -> human, bad data)', 'README with setup, credentials and naming convention'], 7500);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = path.join(OUT, '_raw'); fs.rmSync(tmp, { recursive: true, force: true });
  const browser = await pw.chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: tmp, size: { width: W, height: H } } });
  await ctx.addInitScript(CAPTION_JS);
  await ctx.request.post(N8N + '/rest/login', { data: { emailOrLdapLoginId: 'demo@local.test', password: 'DemoN8n2026!' } });
  ctxRef = ctx;
  page = await ctx.newPage();
  const t0 = Date.now();
  try { await { '01': sample01, '02': sample02, '03': sample03, '04': sample04, '05': sample05 }[which](); }
  catch (e) { console.error('SCENE ERROR', String(e).split('\n')[0]); await page.screenshot({ path: path.join(OUT, '_error.png') }).catch(() => {}); }
  const vid = await page.video().path();
  await ctx.close(); await browser.close();
  const mp4 = path.join(OUT, 'demo_video.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vid, '-c:v', 'libx264', '-preset', 'medium', '-crf', '26', '-pix_fmt', 'yuv420p', '-r', '25', '-an', mp4]);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('video', mp4, Math.round((Date.now() - t0) / 1000) + ' s');
})();
