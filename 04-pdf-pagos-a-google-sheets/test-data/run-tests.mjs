// Prueba de punta a punta: PDF de pagos -> cruce con Referencias -> Google Sheets (mock de la API v4).
import { N8N, sleep, logger, state, mode, resetMocks, executions } from '../../00-shared/testkit.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const L = logger(path.join(HERE, '..', 'evidence', 'test-run.log'));
const URL_ = `${N8N}/webhook/pagos-pdf`;
async function upload(file, bytes, type = 'application/pdf') {
  const fd = new FormData();
  fd.append('file', new Blob([bytes ?? fs.readFileSync(path.join(HERE, file))], { type }), file);
  const t = Date.now();
  const r = await fetch(URL_, { method: 'POST', body: fd });
  let body = await r.text(); try { body = JSON.parse(body); } catch {}
  return { status: r.status, body, ms: Date.now() - t };
}
const sheet = async tab => (await state()).sheets[tab].slice(1);
const brief = b => typeof b === 'object' ? JSON.stringify({ ...b, detalle: undefined }) : String(b).slice(0, 160);

await resetMocks();
L.out('# PDF de pagos -> Google Sheets: prueba de punta a punta  ' + new Date().toISOString() + '\n');

L.out('## Entradas inválidas');
let r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"hola":1}' });
L.check('sin archivo -> 400 con mensaje', r.status === 400, String(r.status));
r = await upload('roto.pdf', Buffer.from('esto no es un pdf'));
L.check('PDF dañado -> 422 "PDF ilegible", nada cargado', r.status === 422 && (await sheet('Pagos')).length === 0, brief(r.body));

L.out('\n## Relación de pagos A (8 movimientos)');
r = await upload('relacion_pagos_nov_a.pdf');
L.check('responde 200 con resumen', r.status === 200, `${brief(r.body)} en ${r.ms} ms`);
L.check('8 movimientos leídos del PDF', r.body.movimientos_en_pdf === 8);
let pagos = await sheet('Pagos'), rev = await sheet('Revisión');
L.check('5 pagos cargados en Pagos', pagos.length === 5, pagos.map(p => p[1]).join(', '));
L.check('cliente y concepto salen de Referencias', pagos[0][2] === 'Distribuidora El Sauz' && pagos[0][6] === 'Factura F-1412');
const p42 = pagos.find(p => p[1] === 'AG-00042');
L.check('AG-00042 conserva los ceros y el importe 3480.50', !!p42 && p42[4] === 3480.5, JSON.stringify(p42));
L.check('3 filas a Revisión', rev.length === 3);
L.check('motivo: importe distinto (esperado 12500.00)', rev.some(x => x[1] === 'AG-00415' && /esperado 12500\.00/.test(x[4])));
L.check('motivo: sin referencia válida', rev.some(x => x[1] === 'PAGO VARIOS' && /Sin referencia/.test(x[4])));
L.check('motivo: referencia no encontrada', rev.some(x => x[1] === 'AG-00999' && /no encontrada/.test(x[4])));
const sent = (await state()).calls.filter(c => c.svc === 'sheets' && c.method === 'POST');
L.check('una sola escritura por hoja (append en lote)', sent.length === 2, sent.map(c => c.url + ' ' + c.note).join(' | '));

L.out('\n## El mismo PDF otra vez (reenvío o doble carga)');
r = await upload('relacion_pagos_nov_a.pdf');
L.check('0 cargados, 8 duplicados ignorados', r.body.cargados === 0 && r.body.duplicados_ignorados === 8, brief(r.body));
L.check('Pagos y Revisión sin filas nuevas', (await sheet('Pagos')).length === 5 && (await sheet('Revisión')).length === 3);

L.out('\n## Relación B (2 nuevos + 1 repetido de A)');
r = await upload('relacion_pagos_nov_b.pdf');
L.check('2 cargados, 1 duplicado', r.body.cargados === 2 && r.body.duplicados_ignorados === 1, brief(r.body));
L.check('Pagos tiene 7 filas', (await sheet('Pagos')).length === 7);

L.out('\n## PDF escaneado (sin capa de texto)');
r = await upload('comprobante_escaneado.pdf');
rev = await sheet('Revisión');
L.check('va a Revisión con "requiere OCR", no se pierde', r.status === 200 && rev.some(x => /requiere OCR/.test(x[4]) && x[5] === 'comprobante_escaneado.pdf'), brief(r.body));

L.out('\n## Google Sheets con límite de cuota (429 dos veces y después OK)');
await resetMocks(); await mode('sheets', 'flaky');
r = await upload('relacion_pagos_nov_a.pdf');
const s429 = (await state()).calls.filter(c => c.svc === 'sheets' && c.status === 429).length;
L.check('se reintenta y carga igual los 5 pagos', r.status === 200 && (await sheet('Pagos')).length === 5, `${s429} respuestas 429 reintentadas, ${r.ms} ms`);
await mode('sheets', 'ok');

L.out('\n## Google Sheets caído');
await resetMocks(); await mode('sheets', 'down');
r = await upload('relacion_pagos_nov_a.pdf');
await sleep(2500);
const alert = (await state()).slack.find(m => /Pagos PDF/.test(m.text));
L.check('el envío falla (no hay carga a medias)', r.status >= 500 && (await sheet('Pagos')).length === 0, String(r.status));
L.check('aviso a #ops-alerts con el nodo que falló', !!alert, alert && alert.text.slice(0, 160));
await mode('sheets', 'ok');

L.out('\n## Ejecuciones en n8n');
const ex = await executions('PagosPdfSheets01', 20);
L.out(ex.map(e => `- ${e.id} ${e.status} ${e.startedAt}`).join('\n'));
await resetMocks();
process.exit(L.save() ? 1 : 0);
