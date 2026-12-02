// End-to-end test of the lead intake + dead-letter replay workflows.
import { N8N, sleep, logger, db, post, state, mode, resetMocks, executions } from '../../00-shared/testkit.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const L = logger(path.join(HERE, '..', 'evidence', 'test-run.log'));
const leads = JSON.parse(fs.readFileSync(path.join(HERE, 'leads.json'), 'utf8'));
const send = lead => post(`${N8N}/webhook/lead-intake`, lead);
const calls = async (svc) => (await state()).calls.filter(c => c.svc === svc);

await resetMocks();
await db('TRUNCATE leads.seen, leads.dead_letter RESTART IDENTITY');
L.out('# Lead intake: end-to-end run  ' + new Date().toISOString() + '\n');

L.out('## Happy path (enrichment API is flaky: 2 x 429 then OK)');
await mode('enrich', 'flaky');
let t = Date.now(); let r = await send(leads.hot_lead);
L.check('hot lead -> 201 created', r.status === 201, `${JSON.stringify(r.body)} in ${Date.now() - t} ms`);
const en = (await calls('enrich')).map(c => c.status);
L.check('enrichment retried until it worked (429, 429, 200)', en.join(',') === '429,429,200', en.join(','));
let s = await state();
L.check('CRM record has enrichment + score', s.crm[0]?.company === 'Northwind Logistics' && s.crm[0]?.score >= 70, `${s.crm[0]?.company}, score ${s.crm[0]?.score}`);
L.check('#sales pinged for hot lead', s.slack.some(m => /^Hot lead/.test(m.text)));
await mode('enrich', 'ok');

r = await send(leads.small_lead);
L.check('regular lead -> 201, no Slack ping', r.status === 201 && (await state()).slack.length === 1, JSON.stringify(r.body));

L.out('\n## Duplicate and invalid payloads');
r = await send({ ...leads.hot_lead, email: 'MAYA.CHEN@northwind.io ' });
L.check('same email again today (different case) -> 200 duplicate', r.status === 200 && r.body.status === 'duplicate', JSON.stringify(r.body));
L.check('CRM not called for the duplicate', (await calls('crm')).length === 2);
r = await send(leads.invalid);
L.check('invalid payload -> 422 with reasons', r.status === 422 && r.body.errors.length === 2, JSON.stringify(r.body));

L.out('\n## Enrichment API completely down -> fallback');
await mode('enrich', 'down');
r = await send(leads.unknown_domain);
s = await state();
const sam = s.crm.find(c => c.email === 'sam@ortiz-roofing.com');
L.check('lead still created with domain-only enrichment', r.status === 201 && sam?.enrichment === 'fallback', `${sam?.company} / enrichment=${sam?.enrichment}`);
await mode('enrich', 'ok');

L.out('\n## CRM down -> 3 tries -> dead-letter queue, caller gets 202');
await mode('crm', 'down');
t = Date.now(); r = await send(leads.parked_lead);
L.check('caller gets 202 queued', r.status === 202 && r.body.dead_letter_id, `${JSON.stringify(r.body)} after ${Date.now() - t} ms`);
const crmTries = (await calls('crm')).filter(c => c.status === 503).length;
L.check('CRM was tried 3 times', crmTries === 3, `${crmTries} x 503`);
let dl = await db('SELECT id, email, status, attempts FROM leads.dead_letter');
L.check('lead parked in leads.dead_letter', dl.length === 1 && dl[0].status === 'pending', JSON.stringify(dl[0]));
L.check('#ops warned', (await state()).slack.some(m => /Parked in dead-letter/.test(m.text)));

L.out('\n## Replay while CRM still down -> attempts bumped');
await post(`${N8N}/webhook/replay-dlq`, {}); await sleep(8000);
dl = await db('SELECT status, attempts FROM leads.dead_letter');
L.check('still pending, attempts = 2', dl[0].status === 'pending' && dl[0].attempts === 2, JSON.stringify(dl[0]));

L.out('\n## CRM back -> replay drains the queue');
await mode('crm', 'ok');
await post(`${N8N}/webhook/replay-dlq`, {}); await sleep(3000);
dl = await db('SELECT status, attempts FROM leads.dead_letter');
s = await state();
L.check('dead letter marked replayed', dl[0].status === 'replayed', JSON.stringify(dl[0]));
L.check('lead now in CRM', s.crm.some(c => c.email === 'lee@novak-hvac.com'));
L.check('replay summary posted', s.slack.some(m => /Dead-letter replay: 1 lead/.test(m.text)));

L.out('\n## Gives up after 5 attempts and escalates');
await mode('crm', 'down');
await db("INSERT INTO leads.dead_letter (email, payload, attempts) VALUES ('stuck@example.com', '{\"email\":\"stuck@example.com\",\"name\":\"Stuck\"}', 4)");
await post(`${N8N}/webhook/replay-dlq`, {}); await sleep(8000);
dl = await db("SELECT status, attempts FROM leads.dead_letter WHERE email='stuck@example.com'");
L.check('status gave_up after 5th failure', dl[0].status === 'gave_up', JSON.stringify(dl[0]));
L.check('#ops escalation posted', (await state()).slack.some(m => /Needs a human/.test(m.text)));
await mode('crm', 'ok');

L.out('\n## Unexpected failure -> error workflow alerts #ops-alerts');
await db('ALTER TABLE leads.seen RENAME TO seen_broken');
r = await send({ ...leads.freemail_lead, email: 'new.person@gmail.com' }); await sleep(6000);
await db('ALTER TABLE leads.seen_broken RENAME TO seen');
s = await state();
L.check('error workflow posted to Slack', s.slack.some(m => /failed at node "Dedupe: claim email for today"/.test(m.text)), (s.slack.find(m => /rotating_light/.test(m.text)) || {}).text);

for (const [id, name] of [['LeadIntake000001', 'intake'], ['DlqReplay0000001', 'replay'], ['OpsErrorAlert001', 'error-alert']]) {
  const ex = await executions(id, 50);
  L.out(`n8n executions (${name}): ${ex.length}  statuses: ${JSON.stringify(ex.reduce((a, e) => (a[e.status] = (a[e.status] || 0) + 1, a), {}))}`);
}
process.exit(L.save() ? 1 : 0);
