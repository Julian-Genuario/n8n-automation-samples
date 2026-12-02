// End-to-end test of the booking bot against the live n8n webhook.
// Needs: n8n running with the workflow active, mock-services.mjs, local Postgres.
import { MOCK, sleep, logger, db, post, state, mode, resetMocks, executions } from '../../00-shared/testkit.mjs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const L = logger(path.join(HERE, '..', 'evidence', 'test-run.log'));

const say = (chat, name, text, extra = {}) => post(`${MOCK}/ui-api/telegram/send`, { chat_id: chat, first_name: name, text, ...extra });
const last = async chat => { const ms = (await state()).telegram.filter(m => m.chat_id === chat && m.from === 'bot'); return ms.length ? ms[ms.length - 1].text : ''; };
const botCount = async chat => (await state()).telegram.filter(m => m.chat_id === chat && m.from === 'bot').length;

await resetMocks();
await db('TRUNCATE booking.bookings, booking.sessions, booking.processed_updates, booking.crm_outbox RESTART IDENTITY');
L.out('# Booking bot: end-to-end run  ' + new Date().toISOString() + '\n');

await say(1001, 'Alice', '/start'); await sleep(1200);
L.check('/start asks for email', /What is your email/.test(await last(1001)), await last(1001));
await say(1001, 'Alice', 'not-an-email'); await sleep(1200);
L.check('invalid email is rejected, state kept', /does not look like an email/.test(await last(1001)));
await say(1001, 'Alice', 'Alice@Example.com'); await sleep(1500);
L.check('valid email -> slot menu', /Open slots on/.test(await last(1001)), (await last(1001)).replace(/\n/g, ' / '));

await say(1002, 'Bob', '/start'); await sleep(1000);
await say(1002, 'Bob', 'bob@example.com'); await sleep(1500);

L.out('\n## Race: Alice and Bob confirm 10:00 at the same moment');
await Promise.all([say(1001, 'Alice', '10:00'), say(1002, 'Bob', '10:00')]);
await sleep(3500);
const a = await last(1001), b = await last(1002);
const winners = [a, b].filter(t => /^Booked!/.test(t)).length;
L.check('exactly one of them gets 10:00', winners === 1, `Alice: "${a.split('\n')[0]}" | Bob: "${b.split('\n')[0]}"`);
const loser = /^Booked!/.test(a) ? 1002 : 1001;
const loserName = loser === 1001 ? 'Alice' : 'Bob';
L.check('the other one gets alternatives without restarting', /just taken[\s\S]*Closest open slots: 09:00, 11:00/.test(await last(loser)), (await last(loser)).replace(/\n/g, ' / '));
const rows = await db("SELECT count(*)::int AS n FROM booking.bookings WHERE status='confirmed' AND lower(slot)::time = '10:00'");
L.check('database holds a single 10:00 booking', rows[0].n === 1);

await say(loser, loserName, '11:00'); await sleep(2500);
L.check(`${loserName} books 11:00 from the same conversation`, /^Booked! 11:00/.test(await last(loser)));

L.out('\n## Telegram re-delivers the same update twice');
const before = await botCount(1001);
await say(1001, 'Alice', '/start', { repeat: true }); await sleep(2000);
L.check('duplicate update_id answered once', (await botCount(1001)) - before === 1, `${(await botCount(1001)) - before} reply`);

L.out('\n## Repeat submission must not duplicate the CRM contact');
await say(1001, 'Alice', '14:00'); await sleep(2500);
let s = await state();
L.check('Alice booked a second slot', /^Booked! 14:00/.test(await last(1001)));
L.check('HubSpot has 1 contact per email (2 total)', s.hubspot.length === 2, s.hubspot.map(c => `${c.id}:${c.properties.email}:${c.properties.last_booking}`).join(', '));
L.check('second booking updated the existing contact (PATCH)', s.calls.some(c => c.svc === 'hubspot' && c.method === 'PATCH' && /alice@example.com/.test(c.note)));

L.out('\n## Out of hours request');
await say(1002, 'Bob', '/start'); await sleep(1500);
await say(1002, 'Bob', '20:00'); await sleep(2000);
L.check('20:00 is refused with nearest slots', /outside our hours[\s\S]*Closest open slots/.test(await last(1002)), (await last(1002)).replace(/\n/g, ' / '));

L.out('\n## HubSpot outage: booking still confirmed, CRM sync parked');
await mode('hubspot', 'down');
await say(1002, 'Bob', '15:00'); await sleep(9000);   // 3 tries x 1 s backoff
L.check('booking confirmed while HubSpot is down', /^Booked! 15:00/.test(await last(1002)));
const ob = await db('SELECT email, last_error FROM booking.crm_outbox');
L.check('contact sync parked in crm_outbox', ob.length === 1, JSON.stringify(ob[0] || {}));
await mode('hubspot', 'ok');

L.out('\n## Same person from two devices, HubSpot search index lagging (forces the 409 path)');
for (const c of [1003, 1004]) { await say(c, 'Carol', '/start'); await sleep(900); await say(c, 'Carol', 'carol@example.com'); await sleep(1200); }
await say(1003, 'Carol', '12:00'); await sleep(2500);
await mode('hubspot', 'stale');           // search now misses the contact we just created
await say(1004, 'Carol', '13:00'); await sleep(3000);
await mode('hubspot', 'ok');
s = await state();
const carol = s.hubspot.filter(c => c.properties.email === 'carol@example.com');
L.check('both bookings confirmed', /^Booked!/.test(await last(1003)) && /^Booked!/.test(await last(1004)));
L.check('409 on create was resolved to the existing id (PATCH), still one contact', carol.length === 1 && s.calls.some(c => c.status === 409) && s.calls.some(c => c.method === 'PATCH' && /carol/.test(c.note)), `${carol.length} contact(s)`);

L.out('\n## Cancel frees the slot');
await say(1001, 'Alice', '/cancel'); await sleep(1500);
L.check('cancel confirms and frees the slot', /Cancelled booking #\d+ \(14:00\)/.test(await last(1001)), await last(1001));
await say(1001, 'Alice', '/start'); await sleep(1800);
L.check('14:00 shows up as open again', /14:00/.test(await last(1001)), (await last(1001)).replace(/\n/g, ' / '));

const ex = await executions('BookingBot000001', 50);
L.out(`\n## n8n executions recorded: ${ex.length}  (statuses: ${[...new Set(ex.map(e => e.status))].join(', ')})`);
L.out((await db("SELECT id, chat_id, email, lower(slot)::text AS starts, status FROM booking.bookings ORDER BY id")).map(r => JSON.stringify(r)).join('\n'));
process.exit(L.save() ? 1 : 0);
