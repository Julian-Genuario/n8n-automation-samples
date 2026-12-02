// End-to-end test: missed call -> text-back -> follow-up -> reply triage -> morning digest.
import { N8N, MOCK, sleep, logger, post, state, resetMocks, executions } from '../../00-shared/testkit.mjs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const L = logger(path.join(HERE, '..', 'evidence', 'test-run.log'));

const BIZ = '+15125550100', ONCALL = '+15125550111';
const call = (from, ts, status = 'no-answer') => post(`${MOCK}/ui-api/call/missed`, { From: from, To: BIZ, Timestamp: ts, CallStatus: status });
const text = (from, body) => post(`${MOCK}/ui-api/sms/inbound`, { From: from, To: BIZ, Body: body });
const smsTo = async to => (await state()).sms.filter(m => m.to === to && m.direction === 'outbound');
const lead = async phone => (await state()).fsm.leads.find(l => l.phone === phone);

await resetMocks();
L.out('# After-hours follow-up: end-to-end run  ' + new Date().toISOString() + '\n');
// Tue 2026-12-01 21:40 Central = 03:40 UTC Wed; Sat 10:15 Central; Wed 11:00 Central (open)
const TUE_NIGHT = 'Wed, 02 Dec 2026 03:40:00 GMT', SAT = 'Sat, 05 Dec 2026 16:15:00 GMT', WED_DAY = 'Wed, 02 Dec 2026 17:00:00 GMT';

L.out('## A: new caller, 21:40 Tuesday, never replies');
const A = '+15125550199';
await call(A, TUE_NIGHT); await sleep(2000);
let m = await smsTo(A);
L.check('instant after-hours text sent', m.length === 1 && /office is closed/.test(m[0].body), m[0]?.body.split('\n')[0]);
let l = await lead(A);
L.check('lead created in CRM', l && l.status === 'new' && l.after_hours === true, `${l?.id} ${l?.note}`);

L.out('\n## B: existing customer, Saturday morning, replies "1" (emergency)');
const B = '+15125550142';
await call(B, SAT); await sleep(2000);
m = await smsTo(B);
L.check('text greets the known customer by name', /^Hi Dana,/.test(m[0]?.body || ''), m[0]?.body.split('\n')[0]);
await text(B, '1 - water coming through the ceiling'); await sleep(2500);
L.check('on-call tech paged by SMS', (await smsTo(ONCALL)).some(x => /URGENT after-hours: \+15125550142/.test(x.body)));
L.check('#dispatch alert in Slack', (await state()).slack.some(x => /Emergency from \+15125550142/.test(x.text)));
L.check('caller told help is coming', (await smsTo(B)).some(x => /on-call technician has been notified/.test(x.body)));
l = await lead(B);
L.check('CRM lead marked replied / urgent / dispatching', l.replied && l.intent === 'urgent' && l.status === 'dispatching', `${l.id} ${l.status}`);

L.out('\n## C: daytime missed call, asks to book');
const C = '+15125550123';
await call(C, WED_DAY); await sleep(2000);
L.check('daytime wording (no "closed")', /on another line/.test((await smsTo(C))[0]?.body || ''));
await text(C, 'Can I book an estimate for tomorrow?'); await sleep(2500);
L.check('booking link sent', (await smsTo(C)).some(x => /pick any time/.test(x.body)));

L.out('\n## D: STOP is honored, answered calls and landlines are ignored');
await text(C, 'STOP'); await sleep(2000);
L.check('opt-out confirmed and lead closed', (await smsTo(C)).some(x => /unsubscribed/.test(x.body)) && (await lead(C)).status === 'closed');
const before = (await state()).sms.length;
await call('+15125550177', TUE_NIGHT, 'completed'); await call('5551234', TUE_NIGHT); await sleep(2000);
L.check('no text for answered call or invalid number', (await state()).sms.length === before);

L.out('\n## Repeat call merges into the same lead');
await call(A, TUE_NIGHT); await sleep(2000);
const leadsA = (await state()).fsm.leads.filter(x => x.phone === A);
L.check('still one lead for caller A, touches = 2', leadsA.length === 1 && leadsA[0].touches === 2, `touches ${leadsA[0]?.touches}`);
L.check('no second instant text for the repeat call', (await smsTo(A)).length === 1);

L.out('\n## Follow-up after the wait (demo wait = 25 s)');
await sleep(26000);
m = await smsTo(A);
L.check('A (no reply) got exactly one follow-up', m.filter(x => /Just checking in/.test(x.body)).length === 1 && m.length === 2, `${m.length} texts to A`);
L.check('B (replied) got no follow-up', !(await smsTo(B)).some(x => /Just checking in/.test(x.body)));

L.out('\n## Morning digest');
await post(`${N8N}/webhook/morning-digest`, {}); await sleep(2500);
const d = (await state()).slack.find(x => /^Overnight missed calls/.test(x.text));
L.check('digest posted', !!d, d?.text.replace(/\n/g, ' / '));

for (const [id, name] of [['MissedCall000001', 'missed-call'], ['SmsReply00000001', 'sms-reply'], ['MorningDigest001', 'digest']]) {
  const ex = await executions(id, 50);
  L.out(`n8n executions (${name}): ${ex.length}  statuses: ${JSON.stringify(ex.reduce((a, e) => (a[e.status] = (a[e.status] || 0) + 1, a), {}))}`);
}
process.exit(L.save() ? 1 : 0);
