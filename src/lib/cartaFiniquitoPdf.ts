// Carta finiquito (dic-2026, pedido de Administración).
//
// Un solo PDF con tres partes:
//   1. La CARTA FINIQUITO: qué trabajos se ejecutaron según la cotización, las
//      cifras del contrato y la conformidad del cliente. La firma el cliente
//      (y OMM).
//   2. El ESTADO DE CUENTA de esas cotizaciones, como anexo. Es el mismo
//      generador del CRM (_shared/estadoCuentaPdf), metido en este documento:
//      las cifras de la carta salen de ese mismo cálculo, así que la carta y su
//      anexo no pueden decir números distintos.
//   3. El RECIBO DE FINIQUITO del último pago, firmado por OMM.
//
// El texto de los trabajos lo redacta el ERP como borrador y Administración lo
// corrige antes de imprimir: hay cotizaciones migradas con un solo renglón,
// donde el detalle no existe en la base.
import { jsPDF } from 'jspdf'
import { generarEstadoCuentaPdf } from './estadoCuentaPdf'
import type { ResumenEstadoCuenta } from './estadoCuentaPdf'
import { montoConLetra } from './reciboEfectivo'
import { OMNIIOUS_LOGO } from '../assets/logo'

export interface DatosCartaFiniquito {
  lead: any
  quotations: any[]
  bankMovements: any[]
  cashMovements: any[]
  paymentAllocations: any[]
  cotizacionIds: string[]          // las cotizaciones que se finiquitan
  fechaCarta: string               // yyyy-mm-dd
  clienteFirmante: string          // quien firma por el cliente
  clienteCaracter: string          // "Propietario", "Representante legal de …"
  inmueble: string                 // el proyecto / domicilio de la obra
  ommFirmante: string
  ommPuesto: string
  trabajos: string                 // texto libre, un párrafo o viñetas por renglón
  finiquito: { monto: number; moneda: 'MXN' | 'USD'; fecha: string; formaPago: string; referencia: string }
  garantia: string                 // texto de la garantía que sobrevive al finiquito
}

export const OMM_RAZON_SOCIAL = 'OMM Technologies, S.A. de C.V.'
export const OMM_RFC = 'OTE210910PW5'
export const OMM_DOMICILIO = 'Bosques de Duraznos 69, Int. 501, Col. Bosques de las Lomas, Alcaldía Miguel Hidalgo, C.P. 11700, Ciudad de México'

const ESPECIALIDAD: Record<string, string> = {
  esp: 'Instalaciones especiales', elec: 'Instalación eléctrica', ilum: 'Iluminación',
  cort: 'Cortinas y persianas', proy: 'Proyecto', dist: 'Suministro de equipo',
}
const ALCANCE: Record<string, string> = {
  esp: 'suministro, instalación, programación y puesta en marcha de',
  elec: 'ejecución de la instalación eléctrica correspondiente a',
  ilum: 'suministro e instalación de luminarias y equipos de iluminación para',
  cort: 'suministro, fabricación e instalación de cortinas y persianas para',
  proy: 'desarrollo del proyecto de ingeniería para',
  dist: 'suministro de los equipos indicados en la cotización para',
}

export const money = (n: number, cur: string) =>
  (cur === 'USD' ? 'US$' : '$') + (Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (cur === 'USD' ? 'USD' : 'MXN')

export function fechaLarga(iso: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const M = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  return `${d} de ${M[m - 1]} de ${y}`
}

function nombreSinLead(nombre: string, lead: string): string {
  const n = String(nombre || '').trim()
  const pre = String(lead || '').trim()
  if (pre && n.toLowerCase().startsWith(pre.toLowerCase() + ' - ')) return n.slice(pre.length + 3).trim() || n
  return n
}

/**
 * Borrador del texto de trabajos ejecutados, a partir de lo que hay en la base:
 * especialidad, áreas, sistemas y los renglones con nombre. Es un punto de
 * partida para que Administración lo corrija, no un texto final.
 */
export function redactarTrabajos(cots: any[], items: any[], areas: any[], leadName: string): string {
  const parrafos: string[] = []
  for (const q of cots) {
    const its = items.filter(i => i.quotation_id === q.id)
    const ars = areas.filter(a => a.quotation_id === q.id).map(a => String(a.name || '').trim())
      .filter(n => n && !/^general$/i.test(n))
    let notes: any = {}
    try { notes = typeof q.notes === 'string' ? JSON.parse(q.notes) : (q.notes || {}) } catch { notes = {} }
    const custom: Record<string, string> = {}
    ;(notes.customSystems || []).forEach((c: any) => { if (c?.id) custom[c.id] = c.name })
    const sistemas = Array.from(new Set(its.map(i => {
      let n: any = {}
      try { n = typeof i.notes === 'string' ? JSON.parse(i.notes) : (i.notes || {}) } catch { n = {} }
      return (n.customSystemId && custom[n.customSystemId]) || i.system || ''
    }).filter(s => s && !/^general$/i.test(s))))

    const titulo = `${q.folio ? q.folio + ' — ' : ''}${nombreSinLead(q.name, leadName)} (${ESPECIALIDAD[q.specialty] || 'Trabajos'})`
    let alcance = `Se llevó a cabo el ${ALCANCE[q.specialty] || 'suministro e instalación de'} `
    if (q.specialty === 'esp' && sistemas.length) alcance += `los sistemas de ${listar(sistemas)}`
    else alcance += `el proyecto ${leadName}`
    if (ars.length) alcance += `, en las áreas: ${listar(ars.slice(0, 20))}${ars.length > 20 ? ' y otras' : ''}`
    alcance += ', conforme a la cotización aceptada.'

    // El nombre del renglón; en cortinas a veces vive en notes (ubicación o
    // descripción del extra). Se descartan los renglones de migración
    // ("CONTRATO 2025", "COTIZACION 2025"), que no describen trabajo.
    const nombreDe = (i: any): string => {
      let n: any = {}
      try { n = typeof i.notes === 'string' ? JSON.parse(i.notes) : (i.notes || {}) } catch { n = {} }
      const t = String(i.name || n.ubicacion || n.extraDescripcion || '').trim()
      return /^(contrato|cotizaci[oó]n)\s*\d{4}$/i.test(t) ? '' : t
    }
    const conNombre = its.map(i => ({ n: nombreDe(i), q: Number(i.quantity) || 0, imp: (Number(i.price) || 0) * (Number(i.quantity) || 0) }))
      .filter(r => r.n)
    // Se consolidan renglones iguales y se listan los de mayor importe.
    const agrup = new Map<string, { n: string; q: number; imp: number }>()
    conNombre.forEach(r => {
      const k = r.n.toLowerCase()
      const a = agrup.get(k) || { n: r.n, q: 0, imp: 0 }
      a.q += r.q; a.imp += r.imp; agrup.set(k, a)
    })
    const top = Array.from(agrup.values()).sort((a, b) => b.imp - a.imp).slice(0, 12)
    const vinetas = top.map(r => `• ${fmtCant(r.q)} ${r.n}`)
    const resto = agrup.size - top.length
    if (resto > 0) vinetas.push(`• Y ${resto} concepto${resto === 1 ? '' : 's'} más, según la cotización.`)

    parrafos.push([titulo, alcance, ...(vinetas.length ? ['Incluye principalmente:', ...vinetas] : [])].join('\n'))
  }
  return parrafos.join('\n\n')
}

function listar(xs: string[]): string {
  if (xs.length <= 1) return xs.join('')
  return xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1]
}
function fmtCant(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString('es-MX', { maximumFractionDigits: 2 })
}

/** Cifras del estado de cuenta de esas cotizaciones, sin generar el PDF. */
export function resumenFiniquito(d: Pick<DatosCartaFiniquito, 'lead' | 'quotations' | 'bankMovements' | 'cashMovements' | 'paymentAllocations' | 'cotizacionIds'>): ResumenEstadoCuenta | null {
  let r: ResumenEstadoCuenta | null = null
  generarEstadoCuentaPdf({
    lead: d.lead, quotations: d.quotations, bankMovements: d.bankMovements, cashMovements: d.cashMovements,
    paymentAllocations: d.paymentAllocations, soloCotizaciones: d.cotizacionIds, alResumen: x => { r = x },
  })
  return r
}

export function generarCartaFiniquitoPdf(d: DatosCartaFiniquito): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' })
  const W = doc.internal.pageSize.getWidth()
  const M = 22
  const R = W - M
  const ANCHO = R - M
  const ABAJO = 255
  let y = 18
  const DARK: [number, number, number] = [26, 26, 26]
  const GRAY: [number, number, number] = [110, 110, 110]
  const GREEN: [number, number, number] = [16, 185, 129]
  const txt = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2])

  const res = resumenFiniquito(d)
  const cots = res?.cotizaciones || []
  const curs = (['MXN', 'USD'] as const).filter(c => res && (res.porMoneda[c].vendido > 0 || res.porMoneda[c].cobrado > 0))

  const membrete = (titulo: string) => {
    try { doc.addImage(OMNIIOUS_LOGO, 'JPEG', M, y, 17, 17 / 1.15) } catch { /* sin logo */ }
    txt(DARK); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5)
    doc.text(OMM_RAZON_SOCIAL.toUpperCase(), R, y + 4, { align: 'right' })
    txt(GRAY); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5)
    doc.text(`RFC ${OMM_RFC}`, R, y + 8, { align: 'right' })
    doc.splitTextToSize(OMM_DOMICILIO, 95).forEach((l: string, i: number) => doc.text(l, R, y + 11.5 + i * 3.4, { align: 'right' }))
    y += 24
    doc.setFillColor(GREEN[0], GREEN[1], GREEN[2]); doc.rect(M, y, ANCHO, 0.7, 'F')
    y += 10
    txt(DARK); doc.setFont('helvetica', 'bold'); doc.setFontSize(16)
    doc.text(titulo, W / 2, y, { align: 'center' })
    y += 10
  }
  const nuevaHoja = () => { doc.addPage(); y = 20 }
  const parrafo = (t: string, opts?: { bold?: boolean; size?: number; sangria?: number; despues?: number; color?: [number, number, number] }) => {
    const size = opts?.size || 10
    const sang = opts?.sangria || 0
    doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal'); doc.setFontSize(size); txt(opts?.color || DARK)
    const alto = size * 0.43
    const lineas: string[] = doc.splitTextToSize(t, ANCHO - sang)
    lineas.forEach(l => {
      if (y + alto > ABAJO) nuevaHoja()
      doc.text(l, M + sang, y)
      y += alto
    })
    y += opts?.despues ?? 2.5
  }
  // Alto que ocuparía un párrafo, para no dejar las firmas solas en una hoja:
  // una hoja con puras firmas se puede separar de la carta y pegar en otra.
  const altoDe = (t: string, size = 10, despues = 2.5) => {
    doc.setFontSize(size)
    return (doc.splitTextToSize(t, ANCHO) as string[]).length * size * 0.43 + despues
  }
  const firmas = (izq: { rol: string; nombre: string; detalle: string }, der: { rol: string; nombre: string; detalle: string } | null) => {
    if (y + 42 > ABAJO + 12) nuevaHoja()
    y += 22
    const col = (x: number, w: number, f: { rol: string; nombre: string; detalle: string }) => {
      doc.setDrawColor(60, 60, 60); doc.setLineWidth(0.3); doc.line(x, y, x + w, y)
      txt(DARK); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5)
      doc.text(f.nombre || '______________________________', x + w / 2, y + 5, { align: 'center' })
      txt(GRAY); doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
      doc.splitTextToSize(f.detalle, w).forEach((l: string, i: number) => doc.text(l, x + w / 2, y + 9 + i * 3.6, { align: 'center' }))
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5)
      doc.text(f.rol, x + w / 2, y - 3, { align: 'center' })
    }
    if (der) { const w = (ANCHO - 16) / 2; col(M, w, izq); col(M + w + 16, w, der) }
    else col(M + ANCHO / 4, ANCHO / 2, izq)
    y += 20
  }

  const fin = d.finiquito
  const listaCots = cots.map(c => `${c.folio || ''}${c.folio ? ' · ' : ''}${nombreSinLead(c.name, d.lead?.name)}`)

  // ═════════════ 1. CARTA FINIQUITO ═════════════
  membrete('CARTA FINIQUITO')
  txt(DARK); doc.setFont('helvetica', 'normal'); doc.setFontSize(10)
  doc.text(`Ciudad de México, a ${fechaLarga(d.fechaCarta)}`, R, y, { align: 'right' }); y += 9
  parrafo(`Proyecto: ${d.inmueble || d.lead?.name || ''}`, { bold: true, despues: 1 })
  parrafo(`Cotización${listaCots.length === 1 ? '' : 'es'}: ${listaCots.join('; ')}`, { size: 9.5, color: GRAY, despues: 6 })

  parrafo(`Por medio de la presente, ${d.clienteFirmante || '[nombre del cliente]'}${d.clienteCaracter ? ', en su carácter de ' + d.clienteCaracter : ''} (en lo sucesivo, "EL CLIENTE"), y ${OMM_RAZON_SOCIAL} (en lo sucesivo, "OMM"), hacen constar lo siguiente:`, { despues: 5 })

  parrafo('PRIMERO. Trabajos ejecutados.', { bold: true, despues: 1.5 })
  parrafo('OMM ejecutó y entregó a EL CLIENTE los trabajos que se describen a continuación, de conformidad con la(s) cotización(es) aceptada(s):', { despues: 3 })
  String(d.trabajos || '').split('\n').forEach(l => {
    const t = l.trim()
    if (!t) { y += 2; return }
    const vineta = /^[•\-*]/.test(t)
    parrafo(vineta ? '•  ' + t.replace(/^[•\-*]\s*/, '') : t, { size: 9.5, sangria: vineta ? 6 : 3, despues: 1 })
  })
  y += 3

  parrafo('SEGUNDO. Recepción.', { bold: true, despues: 1.5 })
  parrafo('EL CLIENTE manifiesta que recibió los trabajos descritos a su entera satisfacción, que los revisó y que funcionan conforme a lo cotizado, sin que existan observaciones o pendientes a cargo de OMM.', { despues: 5 })

  parrafo('TERCERO. Importes.', { bold: true, despues: 1.5 })
  if (res) {
    curs.forEach(c => {
      const v = res.porMoneda[c].vendido
      const cob = res.porMoneda[c].cobrado
      const pend = Math.max(0, v - cob)
      let t = `El importe total contratado en ${c === 'USD' ? 'dólares' : 'pesos'} asciende a ${money(v, c)} (${montoConLetra(v, c)}), IVA incluido. A la fecha EL CLIENTE ha cubierto ${money(cob, c)}`
      if (fin.moneda === c && fin.monto > 0 && pend > 0.009) {
        t += ` y, con el pago de finiquito por ${money(fin.monto, c)} (${montoConLetra(fin.monto, c)}), ${Math.abs(fin.monto - pend) < 0.01 ? 'el importe queda totalmente liquidado' : 'se cubre el saldo pendiente de ' + money(pend, c)}.`
      } else if (pend > 0.009) {
        t += `, quedando un saldo de ${money(pend, c)}.`
      } else {
        t += ', por lo que el importe se encuentra totalmente liquidado.'
      }
      parrafo(t, { despues: 2 })
    })
    parrafo('El detalle de los pagos se incluye en el estado de cuenta anexo a esta carta, que forma parte integral de la misma.', { despues: 5 })
  }

  const txtCuarto = 'Con la firma de la presente, ambas partes dan por concluidas las obligaciones derivadas de la(s) cotización(es) señalada(s) y se otorgan el más amplio finiquito que en derecho proceda, sin reservarse acción ni reclamación alguna por este concepto' + (d.garantia ? ', con excepción de la garantía que se indica en la cláusula siguiente.' : '.')
  const cierre = altoDe('CUARTO.', 10, 1.5) + altoDe(txtCuarto, 10, 5)
    + (d.garantia ? altoDe('QUINTO.', 10, 1.5) + altoDe(d.garantia, 10, 5) : 0) + 50
  if (y + cierre > ABAJO + 12) nuevaHoja()
  parrafo('CUARTO. Finiquito.', { bold: true, despues: 1.5 })
  parrafo('Con la firma de la presente, ambas partes dan por concluidas las obligaciones derivadas de la(s) cotización(es) señalada(s) y se otorgan el más amplio finiquito que en derecho proceda, sin reservarse acción ni reclamación alguna por este concepto' + (d.garantia ? ', con excepción de la garantía que se indica en la cláusula siguiente.' : '.'), { despues: 5 })

  if (d.garantia) {
    parrafo('QUINTO. Garantía.', { bold: true, despues: 1.5 })
    parrafo(d.garantia, { despues: 5 })
  }

  firmas(
    { rol: 'EL CLIENTE', nombre: d.clienteFirmante, detalle: d.clienteCaracter || 'Firma de conformidad' },
    { rol: 'OMM', nombre: d.ommFirmante, detalle: `${d.ommPuesto}, ${OMM_RAZON_SOCIAL}` },
  )

  // ═════════════ 2. ESTADO DE CUENTA (anexo) ═════════════
  const finCarta = doc.getNumberOfPages()
  generarEstadoCuentaPdf({
    lead: d.lead, quotations: d.quotations, bankMovements: d.bankMovements, cashMovements: d.cashMovements,
    paymentAllocations: d.paymentAllocations, soloCotizaciones: d.cotizacionIds, doc,
  })

  // ═════════════ 3. RECIBO DE FINIQUITO ═════════════
  const finAnexo = doc.getNumberOfPages()
  doc.addPage(); y = 18
  membrete('RECIBO DE FINIQUITO')
  // Recuadro con el importe
  doc.setDrawColor(200, 205, 203); doc.setFillColor(248, 249, 249)
  doc.roundedRect(M, y, ANCHO, 18, 2, 2, 'FD')
  txt(GRAY); doc.setFont('helvetica', 'bold'); doc.setFontSize(8)
  doc.text('BUENO POR', M + 5, y + 7)
  txt(DARK); doc.setFontSize(15)
  doc.text(money(fin.monto, fin.moneda), R - 5, y + 8.5, { align: 'right' })
  txt(GRAY); doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
  doc.text(`(${montoConLetra(fin.monto, fin.moneda)})`, R - 5, y + 14, { align: 'right', maxWidth: ANCHO - 10 })
  y += 28
  txt(DARK); doc.setFont('helvetica', 'normal'); doc.setFontSize(10)
  doc.text(`Ciudad de México, a ${fechaLarga(fin.fecha || d.fechaCarta)}`, R, y, { align: 'right' }); y += 10

  const forma = [fin.formaPago, fin.referencia ? `referencia ${fin.referencia}` : ''].filter(Boolean).join(', ')
  parrafo(`Recibí de ${d.clienteFirmante || '[nombre del cliente]'} la cantidad de ${money(fin.monto, fin.moneda)} (${montoConLetra(fin.monto, fin.moneda)}), por concepto de pago de finiquito de los trabajos correspondientes a la${listaCots.length === 1 ? ' cotización' : 's cotizaciones'} ${listaCots.join('; ')}, del proyecto ${d.inmueble || d.lead?.name || ''}${forma ? ', pagado mediante ' + forma : ''}${fin.fecha ? ', con fecha ' + fechaLarga(fin.fecha) : ''}.`, { despues: 4 })
  parrafo('Con este pago, el importe de los trabajos señalados queda totalmente cubierto, conforme al estado de cuenta anexo a la carta finiquito.', { despues: 4 })

  firmas(
    { rol: 'RECIBÍ', nombre: d.ommFirmante, detalle: `${d.ommPuesto}, ${OMM_RAZON_SOCIAL}` },
    { rol: 'ENTREGÓ', nombre: d.clienteFirmante, detalle: d.clienteCaracter || 'EL CLIENTE' },
  )

  // Pie de las hojas de la carta y del recibo (el estado de cuenta trae el suyo).
  const total = doc.getNumberOfPages()
  for (let h = 1; h <= total; h++) {
    doc.setPage(h)
    // Las hojas del estado de cuenta ya traen su propio pie.
    if (h > finCarta && h <= finAnexo) continue
    doc.setFillColor(GREEN[0], GREEN[1], GREEN[2]); doc.rect(M, 270, ANCHO, 0.4, 'F')
    txt(GRAY); doc.setFont('helvetica', 'normal'); doc.setFontSize(7)
    doc.text(`Carta finiquito · ${d.lead?.name || ''}`, M, 274)
    const parte = h <= finCarta ? `Hoja ${h} de ${finCarta}` : 'Recibo de finiquito'
    doc.text(`${parte}  ·  Rúbrica: ________`, R, 274, { align: 'right' })
  }
  return doc
}
