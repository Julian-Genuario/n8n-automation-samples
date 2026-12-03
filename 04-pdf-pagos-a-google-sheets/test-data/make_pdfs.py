"""Genera los PDF de prueba (datos ficticios) para la muestra 04.
python make_pdfs.py  ->  relacion_pagos_nov_a.pdf, relacion_pagos_nov_b.pdf, comprobante_escaneado.pdf (+ PNG de vista previa)
"""
import os
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, Image
from reportlab.lib.styles import getSampleStyleSheet

HERE = os.path.dirname(os.path.abspath(__file__))
ss = getSampleStyleSheet()
HEAD = ['Fecha', 'Referencia', 'Clave de rastreo', 'Ordenante', 'RFC ordenante', 'Importe']

A = [
    ['03/11/2026', 'AG-00412', 'BNET01002611030000412', 'DISTRIBUIDORA EL SAUZ', 'DES150310K21', '$48,720.00'],
    ['04/11/2026', 'AG-00413', 'MBAN01002611040007781', 'COMERCIAL TEQUILERA DEL BAJIO', 'CTB091122QP4', '$15,080.00'],
    ['05/11/2026', 'AG-00415', 'SANT01002611050002210', 'VINOS Y LICORES ROMA', 'VLR120405AB9', '$12,000.00'],
    ['06/11/2026', 'AG-00042', 'BNET01002611060000042', 'ABARROTES LA PALMA', 'ALP980714MM2', '$3,480.50'],
    ['07/11/2026', 'PAGO VARIOS', 'BBVA01002611070009133', 'JUAN PEREZ LOPEZ', 'PELJ800101XX0', '$1,250.00'],
    ['09/11/2026', 'AG-00999', 'HSBC01002611090004410', 'GRUPO RESTAURANTERO NORTE', 'GRN170203HJ7', '$22,000.00'],
    ['10/11/2026', 'AG-00418', 'BNET01002611100000418', 'EXPORTADORA AGAVE LOS ALTOS', 'EAA101010T55', '$96,315.75'],
    ['12/11/2026', 'AG-00420', 'MBAN01002611120007790', 'BAR LA CANTINITA', 'BLC190921RT3', '$7,830.00'],
]
B = [
    ['03/11/2026', 'AG-00412', 'BNET01002611030000412', 'DISTRIBUIDORA EL SAUZ', 'DES150310K21', '$48,720.00'],  # repetido
    ['18/11/2026', 'AG-00421', 'BBVA01002611180009201', 'HOTEL HACIENDA AZUL', 'HHA140611KL8', '$18,560.00'],
    ['20/11/2026', 'AG-00423', 'SANT01002611200002299', 'MINISUPER DON CHUY', 'MDC200115P90', '$2,175.40'],
]

def statement(name, rows, period):
    doc = SimpleDocTemplate(os.path.join(HERE, name), pagesize=letter, leftMargin=36, rightMargin=36, topMargin=40, bottomMargin=40,
                            title='Relacion de pagos recibidos', author='Banco Ficticio del Norte (datos de prueba)')
    el = [Paragraph('<b>Banco Ficticio del Norte</b> &nbsp; (documento de prueba, datos inventados)', ss['Normal']),
          Paragraph('<b>Relación de pagos recibidos SPEI</b>', ss['Title']),
          Paragraph('Cuenta CLABE 000180000000000000 &nbsp; · &nbsp; Titular: EMPRESA DE PRUEBA SA DE CV &nbsp; · &nbsp; Periodo: ' + period, ss['Normal']),
          Spacer(1, 14)]
    t = Table([HEAD] + rows, colWidths=[58, 62, 128, 150, 80, 66], repeatRows=1)
    t.setStyle(TableStyle([('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', 7.5), ('FONT', (0, 1), (-1, -1), 'Helvetica', 7.5),
                           ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1f3b57')), ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                           ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#9aa7b4')), ('ALIGN', (-1, 0), (-1, -1), 'RIGHT'),
                           ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f1f4f7')])]))
    el += [t, Spacer(1, 12), Paragraph('Total de movimientos: %d' % len(rows), ss['Normal'])]
    doc.build(el)

statement('relacion_pagos_nov_a.pdf', A, '01/11/2026 al 15/11/2026')
statement('relacion_pagos_nov_b.pdf', B, '16/11/2026 al 30/11/2026')

# "Escaneado": la misma tabla pero como imagen, sin capa de texto.
import pymupdf
src = pymupdf.open(os.path.join(HERE, 'relacion_pagos_nov_b.pdf'))
pix = src[0].get_pixmap(dpi=110)
img = os.path.join(HERE, '_scan.png'); pix.save(img)
doc = SimpleDocTemplate(os.path.join(HERE, 'comprobante_escaneado.pdf'), pagesize=letter, leftMargin=20, rightMargin=20, topMargin=20, bottomMargin=20)
doc.build([Image(img, width=560, height=560 * pix.height / pix.width)])
os.remove(img)

for n in ['relacion_pagos_nov_a.pdf', 'relacion_pagos_nov_b.pdf']:
    d = pymupdf.open(os.path.join(HERE, n)); d[0].get_pixmap(dpi=120).save(os.path.join(HERE, n.replace('.pdf', '.png')))
print('ok')
