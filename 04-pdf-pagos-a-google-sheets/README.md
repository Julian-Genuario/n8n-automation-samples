# 04 · Comprobantes de pago en PDF -> Google Sheets

Un PDF con una tabla de pagos (relación de pagos SPEI, estado de cuenta, reporte del banco) entra a n8n.
Cada renglón se cruza con la hoja **Referencias** de Google Sheets (los valores que ya calculan sus fórmulas)
y se agrega a la hoja **Pagos**. Lo que no coincide va a la hoja **Revisión** con el motivo, así no se pierde nada.

Video (1:35, sin voz, con rótulos): https://drive.google.com/file/d/1-bm7gDpQGjZq-hjGzgHg21nEkNQqo9xr/view

![Planilla después de cargar el primer PDF](evidence/03_planilla_cargada.png)

## Qué hace

| Caso | Resultado |
|---|---|
| Referencia válida, existe en Referencias, importe igual al esperado | Fila nueva en **Pagos** con cliente, RFC y concepto tomados de Referencias |
| Importe distinto al esperado (tolerancia configurable) | **Revisión**: "Importe distinto: esperado 12500.00" |
| El pago no trae una referencia con el formato esperado | **Revisión**: "Sin referencia válida en el pago" |
| La referencia no está en la hoja | **Revisión**: "Referencia no encontrada en la hoja Referencias" |
| La referencia aparece dos veces en Referencias | **Revisión**: no adivina cuál es |
| Mismo pago subido otra vez (mismo PDF o PDF siguiente que lo repite) | Se ignora por la **clave de rastreo** |
| PDF escaneado (imagen, sin texto) | **Revisión**: "requiere OCR o carga manual" |
| Archivo que no es PDF / PDF dañado | Respuesta 400 / 422, nada se carga |
| Google Sheets con límite de cuota (429) | 3 reintentos por llamada, carga igual |
| Google Sheets caído | Falla sin cargas a medias y avisa por el workflow de errores |

Las filas se escriben **en lote** (una llamada `append` por hoja), y la referencia se manda como texto para que
`AG-00042` conserve los ceros.

## Flujo

`Recibir PDF (webhook)` -> `¿Llegó un PDF?` -> `Leer texto del PDF` (Extract From File) -> `Config` ->
`Sheets: leer Referencias` -> `Sheets: leer Pagos ya cargados` -> `Sheets: leer Revisión` ->
`Interpretar tabla y cruzar con Referencias` (Code) -> `Sheets: agregar filas a Pagos` -> `Sheets: agregar filas a Revisión` -> `Responder resumen`

![Editor](evidence/01_editor.png)

Todo lo que cambia de un cliente a otro está en el nodo **Config** y al principio del nodo Code:

- `patronReferencia`: formato de la referencia (en la demo `AG-\d{5}`).
- `toleranciaImporte`: diferencia aceptada entre importe pagado y esperado.
- La expresión `LINEA` que reconoce un renglón de la tabla (fecha, referencia, clave de rastreo, ordenante, RFC, importe). Si el banco usa otro orden de columnas, se ajusta ahí.

## Archivos

```
workflows/01_pagos_pdf_a_sheets.json             versión demo (apunta a los mocks locales)
workflows/01_pagos_pdf_a_sheets_PRODUCCION.json  misma lógica, con la credencial "Google Sheets OAuth2" de n8n y la API real
workflows/99_ops_error_alert.json                Error Trigger -> aviso (Slack en la demo; puede ser mail)
test-data/make_pdfs.py                           genera los PDF de prueba (datos inventados)
test-data/*.pdf                                  relación A (8 pagos), relación B (2 nuevos + 1 repetido), escaneado
test-data/run-tests.mjs                          20 pruebas de punta a punta contra el webhook
evidence/                                        test-run.log y capturas de la última corrida
```

## Ponerlo en tu n8n

1. Importá `01_pagos_pdf_a_sheets_PRODUCCION.json`.
2. En cada nodo `Sheets: ...` elegí tu credencial **Google Sheets OAuth2 API** (la misma que usa el nodo Google Sheets).
3. En `Config`, pegá el ID de tu planilla (lo que va entre `/d/` y `/edit` en la URL) y tu patrón de referencia.
4. La planilla necesita tres hojas: `Referencias` (A: referencia, B: cliente, C: RFC, D: importe esperado, E: concepto),
   `Pagos` y `Revisión` con los encabezados de la demo. Si tus columnas están en otro orden, se cambian los índices del nodo Code.
5. Entrada: el webhook recibe el PDF como `multipart/form-data`. Para tomarlo de Gmail (adjuntos) o de una carpeta de Drive,
   se reemplaza el primer nodo por el trigger correspondiente; el resto queda igual.

## Correr la demo y las pruebas

Ver [00-shared/README.md](../00-shared/README.md) (n8n + mocks locales). Después:

```bash
python test-data/make_pdfs.py      # opcional: regenera los PDF
node test-data/run-tests.mjs       # 20 passed, 0 failed
```

El mock de Google Sheets (`00-shared/mock-services.mjs`) responde con la misma forma que la API v4 (`values.get` y `values.append`)
y exige `Authorization: Bearer`. La pantalla `http://127.0.0.1:5680/ui/sheets.html` muestra las tres hojas en vivo.
