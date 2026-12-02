// Tiny helpers shared by the sample test scripts.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url) // npm i pg;
const pg = require('pg');

export const MOCK = 'http://127.0.0.1:5680';
export const N8N = 'http://127.0.0.1:5678';
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function logger(file) {
  const lines = [];
  let pass = 0, fail = 0;
  const out = s => { console.log(s); lines.push(s); };
  return {
    out,
    check(name, cond, detail = '') { cond ? pass++ : fail++; out(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); },
    save() { out(`\n${pass} passed, ${fail} failed  (${new Date().toISOString()})`); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n') + '\n'); return fail; },
  };
}
export async function db(sql, params = []) {
  const c = new pg.Client({ host: '127.0.0.1', port: 54329, user: 'postgres', password: 'demo-pg-pass', database: 'samples' });
  await c.connect();
  try { return (await c.query(sql, params)).rows; } finally { await c.end(); }
}
export async function post(url, body, form = false) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }, body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j };
}
export const state = async () => (await fetch(MOCK + '/admin/state')).json();
export const mode = (svc, m) => fetch(`${MOCK}/admin/mode?svc=${svc}&mode=${m}`);
export const resetMocks = () => fetch(MOCK + '/admin/reset');

// Pull the n8n execution list for a workflow (status, duration, last node) as evidence.
export async function executions(workflowId, limit = 30) {
  const login = await fetch(N8N + '/rest/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emailOrLdapLoginId: 'demo@local.test', password: 'DemoN8n2026!' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const filter = encodeURIComponent(JSON.stringify({ workflowId }));
  const r = await fetch(`${N8N}/rest/executions?filter=${filter}&limit=${limit}`, { headers: { cookie } });
  const j = await r.json();
  return (j.data.results || j.data).map(e => ({ id: e.id, status: e.status, mode: e.mode, startedAt: e.startedAt, stoppedAt: e.stoppedAt }));
}
