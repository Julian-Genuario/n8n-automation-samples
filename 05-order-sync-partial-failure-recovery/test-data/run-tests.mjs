// End-to-end run: Shopify order webhook -> 3PL shipment + accounting invoice, with injected failures.
import { N8N, sleep, logger, db, state, mode, resetMocks, executions, post } from '../../00-shared/testkit.mjs';
import { order, sendOrder } from './orders.mjs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const L = logger(path.join(HERE, '..', 'evidence', 'test-run.log'));
const HOOK = `${N8N}/webhook/shopify-orders`;
const row = async id => (await db('SELECT status, attempts, shipment_id, invoice_id, last_error FROM orders.sync WHERE order_id = $1', [id]))[0];
async function settle(id, ms = 30000) {           // the webhook answers first; steps finish a moment later
  const t = Date.now();
  while (Date.now() - t < ms) { const r = await row(id); if (r && r.status !== 'received') return r; await sleep(400); }
  return row(id);
}
const replay = () => post(`${N8N}/webhook/orders-replay`, {});
const calls = async svc => (await state()).calls.filter(c => c.svc === svc);
const fmt = r => r ? `${r.status}, attempts ${r.attempts}, ${r.shipment_id || '-'} / ${r.invoice_id || '-'}` : 'no row';

await resetMocks();
await db('TRUNCATE orders.sync');
L.out('# Order sync: end-to-end run  ' + new Date().toISOString() + '\n');

L.out('## Webhook security and dedupe');
let r = await sendOrder(HOOK, order(5550000000001), { badSignature: true });
L.check('bad HMAC -> 401, nothing stored', r.status === 401 && !(await row(5550000000001)), `${r.status} ${JSON.stringify(r.body)}`);
r = await sendOrder(HOOK, order(5550000000001));
L.check('valid order -> 200 accepted, answered before the steps run', r.status === 200 && r.body.status === 'accepted' && r.ms < 2000, `${r.ms} ms`);
let s = await settle(5550000000001);
L.check('3PL shipment + invoice created, status synced', s.status === 'synced' && s.shipment_id && s.invoice_id, fmt(s));
r = await sendOrder(HOOK, order(5550000000001));
await sleep(1500);
L.check('Shopify re-delivers the same order -> 200 duplicate', r.status === 200 && r.body.status === 'duplicate', JSON.stringify(r.body));
L.check('still 1 shipment and 1 invoice', (await state()).shipments.length === 1 && (await state()).invoices.length === 1);

L.out('\n## 3PL rate-limited (429 twice, then OK)');
await mode('3pl', 'flaky');
await sendOrder(HOOK, order(5550000000002));
s = await settle(5550000000002);
const c3 = (await calls('3pl')).slice(-3).map(c => c.status).join(',');
L.check('retried and synced', s.status === 'synced' && c3 === '429,429,201', `${c3} -> ${fmt(s)}`);
await mode('3pl', 'ok');

L.out('\n## 3PL creates the shipment but answers after our 3 s timeout');
await mode('3pl', 'commit-then-timeout');
await sendOrder(HOOK, order(5550000000003));
s = await settle(5550000000003);
const ship3 = (await state()).shipments.filter(x => x.order === '#1003');
L.check('retry reuses the Idempotency-Key -> exactly 1 shipment at the 3PL', ship3.length === 1 && s.status === 'synced', `${ship3.length} shipment(s); ${(await calls('3pl')).slice(-2).map(c => c.note).join(' | ')}`);
await mode('3pl', 'ok');

L.out('\n## Accounting down: shipment goes out, invoice is parked');
await mode('accounting', 'down');
await sendOrder(HOOK, order(5550000000004));
s = await settle(5550000000004);
L.check('status parked, shipment saved, invoice missing', s.status === 'parked' && s.shipment_id && !s.invoice_id, fmt(s));
L.check('accounting tried 3 times', (await calls('accounting')).filter(c => c.status === 503).length === 3);
let slack = (await state()).slack.at(-1);
L.check('#ops gets "Parked ... pending: invoice ... auto-retry"', /Parked: order #1004 \| pending: invoice/.test(slack?.text) && /auto-retry/.test(slack?.text), slack?.text);
await mode('accounting', 'ok');
const shipBefore = (await state()).shipments.length;
r = await replay();
s = await row(5550000000004);
L.check('replay job: invoice created, order synced', s.status === 'synced' && s.invoice_id, fmt(s));
L.check('replay did NOT call the 3PL again (no double shipment)', (await state()).shipments.length === shipBefore && (await calls('3pl')).filter(c => /#1004|5550000000004/.test(c.note)).length === 0);

L.out('\n## Both systems down for a long time -> needs a human after 5 attempts');
await mode('3pl', 'down'); await mode('accounting', 'down');
await sendOrder(HOOK, order(5550000000005));
s = await settle(5550000000005);
L.check('attempt 1 parked', s.status === 'parked' && s.attempts === 1, fmt(s));
for (let i = 0; i < 4; i++) await replay();
s = await row(5550000000005);
slack = (await state()).slack.at(-1);
L.check('after 5 attempts -> needs_human, replay stops picking it', s.status === 'needs_human' && s.attempts === 5, fmt(s));
L.check('#ops gets ":sos: Needs a human"', /^:sos: Needs a human: order #1005/.test(slack?.text), slack?.text);
await mode('3pl', 'ok'); await mode('accounting', 'ok');
const before = (await calls('3pl')).length;
await replay();
L.check('needs_human orders are not retried automatically', (await calls('3pl')).length === before);

L.out('\n## Bad data -> error workflow');
await sendOrder(HOOK, order(5550000000006, { shipping_address: null }));
await sleep(4000);
const alert = (await state()).slack.find(m => /no usable shipping address/.test(m.text));
L.check('order without address -> #ops-alerts with the reason and node', !!alert, alert?.text.slice(0, 170));

L.out('\n## Final state');
for (const x of await db('SELECT order_name, status, attempts, shipment_id, invoice_id FROM orders.sync ORDER BY order_id')) L.out(`- ${x.order_name}: ${x.status}, attempts ${x.attempts}, ${x.shipment_id || '-'} / ${x.invoice_id || '-'}`);
L.out('\n## Executions in n8n (steps sub-workflow)');
L.out((await executions('OrderSteps000001', 15)).map(e => `- ${e.id} ${e.status} ${e.startedAt}`).join('\n'));
process.exit(L.save() ? 1 : 0);
