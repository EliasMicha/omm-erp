import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useIsMobile } from '../lib/useIsMobile'
import { identidadOmm } from '../lib/identidadOmm'
import { guardarBlob } from '../lib/guardarArchivo'
import { generarCartaFiniquitoPdf, redactarTrabajos, resumenFiniquito, money } from '../lib/cartaFiniquitoPdf'
import { X, FileSignature, RefreshCw } from 'lucide-react'

// Carta finiquito desde el CRM: carta firmada por el cliente + estado de cuenta
// de esas cotizaciones + recibo de finiquito, en un solo PDF. Ver
// src/lib/cartaFiniquitoPdf.ts.

interface Props {
  lead: any
  quotations: any[]
  bankMovements: any[]
  cashMovements: any[]
  paymentAllocations: any[]
  seleccion: string[]
  onClose: () => void
}

const GARANTIA_DEFAULT = 'OMM conserva la garantía de los equipos y de la instalación en los términos establecidos en la cotización aceptada; dicha garantía no se ve afectada por el presente finiquito.'

function hoy(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** "Cero5cien E401 - Isaac Cababie" → "Isaac Cababie" (lo que va después del último " - "). */
function clienteDeNombre(n: string): string {
  const partes = String(n || '').split(' - ').map(s => s.trim()).filter(Boolean)
  return partes.length > 1 ? partes[partes.length - 1] : ''
}

export default function CartaFiniquitoModal({ lead, quotations, bankMovements, cashMovements, paymentAllocations, seleccion, onClose }: Props) {
  const isMobile = useIsMobile()
  const contratos = useMemo(() => quotations.filter(q => q.stage === 'contrato'), [quotations])
  const [ids, setIds] = useState<string[]>(() => {
    const vivos = seleccion.filter(id => contratos.some(q => q.id === id))
    return vivos.length ? vivos : contratos.map(q => q.id)
  })
  const ident = identidadOmm()
  const [clienteFirmante, setClienteFirmante] = useState(lead?.contact_name || clienteDeNombre(lead?.name))
  const [clienteCaracter, setClienteCaracter] = useState('propietario del inmueble')
  const [inmueble, setInmueble] = useState(lead?.name || '')
  const [ommFirmante, setOmmFirmante] = useState(ident.responsableNombre)
  const [ommPuesto, setOmmPuesto] = useState(ident.responsablePuesto)
  const [fechaCarta, setFechaCarta] = useState(hoy())
  const [trabajos, setTrabajos] = useState('')
  const [editado, setEditado] = useState(false)
  const [garantia, setGarantia] = useState(GARANTIA_DEFAULT)
  const [monto, setMonto] = useState('')
  const [moneda, setMoneda] = useState<'MXN' | 'USD'>('MXN')
  const [fechaPago, setFechaPago] = useState(hoy())
  const [formaPago, setFormaPago] = useState('transferencia electrónica')
  const [referencia, setReferencia] = useState('')
  const [detalle, setDetalle] = useState<{ items: any[]; areas: any[] }>({ items: [], areas: [] })
  const [generando, setGenerando] = useState(false)
  const [err, setErr] = useState('')

  // El cliente que firma: el contacto marcado como cliente en el lead, si hay.
  useEffect(() => {
    if (!lead?.id) return
    ;(async () => {
      const { data } = await supabase.from('contactos_externos').select('nombre, rol, activo').eq('lead_id', lead.id)
      const c = ((data as any[]) || []).find(x => x.activo !== false && x.rol === 'cliente' && x.nombre)
      if (c && !lead?.contact_name) setClienteFirmante(c.nombre)
    })()
  }, [lead?.id])

  // Renglones y áreas de las cotizaciones, para el borrador del texto.
  useEffect(() => {
    const todos = contratos.map(q => q.id)
    if (!todos.length) return
    ;(async () => {
      const [it, ar] = await Promise.all([
        supabase.from('quotation_items').select('quotation_id,name,system,quantity,price,notes').in('quotation_id', todos),
        supabase.from('quotation_areas').select('quotation_id,name').in('quotation_id', todos),
      ])
      if (it.error || ar.error) setErr('No se pudo leer el detalle de las cotizaciones: ' + (it.error?.message || ar.error?.message))
      setDetalle({ items: (it.data as any[]) || [], areas: (ar.data as any[]) || [] })
    })()
  }, [contratos])

  const borrador = useMemo(
    () => redactarTrabajos(contratos.filter(q => ids.includes(q.id)), detalle.items, detalle.areas, lead?.name || ''),
    [contratos, ids, detalle, lead?.name])
  useEffect(() => { if (!editado) setTrabajos(borrador) }, [borrador, editado])

  const resumen = useMemo(() => ids.length ? resumenFiniquito({ lead, quotations, bankMovements, cashMovements, paymentAllocations, cotizacionIds: ids }) : null,
    [ids, lead, quotations, bankMovements, cashMovements, paymentAllocations])

  // Monto del finiquito: el pendiente; si ya no hay pendiente, el último pago.
  useEffect(() => {
    if (!resumen) return
    const cur: 'MXN' | 'USD' = resumen.porMoneda.MXN.vendido > 0 || resumen.porMoneda.USD.vendido === 0 ? 'MXN' : 'USD'
    const pend = Math.max(0, resumen.porMoneda[cur].vendido - resumen.porMoneda[cur].cobrado)
    setMoneda(cur)
    if (pend > 0.009) { setMonto(pend.toFixed(2)); setFechaPago(hoy()) }
    else {
      const ult = resumen.cotizaciones.filter(c => c.cur === cur && c.ultimoPago)
        .map(c => c.ultimoPago!).sort((a, b) => a.fecha.localeCompare(b.fecha)).pop()
      setMonto(ult ? ult.monto.toFixed(2) : '0')
      if (ult?.fecha) setFechaPago(ult.fecha.slice(0, 10))
    }
  }, [resumen])

  async function generar() {
    setErr('')
    if (!ids.length) { setErr('Palomea al menos una cotización.'); return }
    if (!clienteFirmante.trim()) { setErr('Falta el nombre de quien firma por el cliente.'); return }
    if (!trabajos.trim()) { setErr('Falta el texto de los trabajos ejecutados.'); return }
    const m = parseFloat(monto.replace(/[^0-9.]/g, '')) || 0
    if (m <= 0) { setErr('El monto del finiquito debe ser mayor a cero.'); return }
    setGenerando(true)
    try {
      const doc = generarCartaFiniquitoPdf({
        lead, quotations, bankMovements, cashMovements, paymentAllocations, cotizacionIds: ids,
        fechaCarta, clienteFirmante: clienteFirmante.trim(), clienteCaracter: clienteCaracter.trim(), inmueble: inmueble.trim(),
        ommFirmante: ommFirmante.trim(), ommPuesto: ommPuesto.trim(), trabajos, garantia: garantia.trim(),
        finiquito: { monto: m, moneda, fecha: fechaPago, formaPago: formaPago.trim(), referencia: referencia.trim() },
      })
      const nombre = `Carta_Finiquito_${String(lead?.name || 'Lead').replace(/[^\w\u00C0-\u017F-]+/g, '_')}.pdf`
      await guardarBlob(doc.output('blob'), nombre)
    } catch (e: any) {
      setErr('No se pudo generar: ' + (e?.message || e))
    }
    setGenerando(false)
  }

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: '#141414', border: '1px solid #2a2a2a', borderRadius: 6, color: '#eee', fontSize: isMobile ? 16 : 13, padding: '7px 9px' }
  const lbl: React.CSSProperties = { display: 'block', fontSize: 11, color: '#888', marginBottom: 4 }
  const dos: React.CSSProperties = { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1150, display: 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'center', padding: isMobile ? 0 : 20 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#0d0d0d', border: '1px solid #222', borderRadius: isMobile ? 0 : 12, width: isMobile ? '100%' : 760, maxHeight: isMobile ? '100%' : '92vh', overflowY: 'auto', padding: 18, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <FileSignature size={18} color="#10B981" />
          <div style={{ fontSize: 16, fontWeight: 600, color: '#fff', flex: 1 }}>Carta finiquito</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#888', cursor: 'pointer' }}><X size={18} /></button>
        </div>
        <div style={{ fontSize: 11.5, color: '#777', marginBottom: 14 }}>
          Un PDF con la carta (la firma el cliente), el estado de cuenta de las cotizaciones elegidas y el recibo de finiquito (lo firma OMM).
        </div>

        <div style={{ marginBottom: 12 }}>
          <span style={lbl}>Cotizaciones que se finiquitan</span>
          {contratos.length === 0 && <div style={{ fontSize: 12, color: '#777' }}>El lead no tiene cotizaciones en contrato.</div>}
          {contratos.map(q => (
            <label key={q.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#ccc', padding: '4px 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={ids.includes(q.id)} onChange={() => setIds(prev => prev.includes(q.id) ? prev.filter(x => x !== q.id) : [...prev, q.id])} />
              <span style={{ color: '#888', minWidth: 90 }}>{q.folio || ''}</span>{q.name}
            </label>
          ))}
        </div>

        {resumen && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            {(['MXN', 'USD'] as const).filter(c => resumen.porMoneda[c].vendido > 0).map(c => {
              const v = resumen.porMoneda[c].vendido, cob = resumen.porMoneda[c].cobrado
              return (
                <div key={c} style={{ flex: '1 1 200px', background: '#111', border: '1px solid #1f1f1f', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#aaa' }}>
                  <div>Contratado <b style={{ color: '#eee', float: 'right' }}>{money(v, c)}</b></div>
                  <div>Cobrado <b style={{ color: '#10B981', float: 'right' }}>{money(cob, c)}</b></div>
                  <div>Pendiente <b style={{ color: v - cob > 0.009 ? '#D97706' : '#666', float: 'right' }}>{money(Math.max(0, v - cob), c)}</b></div>
                </div>
              )
            })}
          </div>
        )}

        <div style={dos}>
          <div><span style={lbl}>Firma por el cliente</span><input style={inp} value={clienteFirmante} onChange={e => setClienteFirmante(e.target.value)} placeholder="Nombre completo" /></div>
          <div><span style={lbl}>En su carácter de</span><input style={inp} value={clienteCaracter} onChange={e => setClienteCaracter(e.target.value)} placeholder="propietario del inmueble / representante legal de …" /></div>
        </div>
        <div style={dos}>
          <div><span style={lbl}>Proyecto / inmueble</span><input style={inp} value={inmueble} onChange={e => setInmueble(e.target.value)} /></div>
          <div><span style={lbl}>Fecha de la carta</span><input type="date" style={inp} value={fechaCarta} onChange={e => setFechaCarta(e.target.value)} /></div>
        </div>
        <div style={dos}>
          <div><span style={lbl}>Firma por OMM</span><input style={inp} value={ommFirmante} onChange={e => setOmmFirmante(e.target.value)} /></div>
          <div><span style={lbl}>Puesto</span><input style={inp} value={ommPuesto} onChange={e => setOmmPuesto(e.target.value)} /></div>
        </div>

        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
            <span style={{ ...lbl, marginBottom: 0, flex: 1 }}>Trabajos ejecutados (texto de la carta; un renglón con "•" es una viñeta)</span>
            {editado && (
              <button onClick={() => { setEditado(false); setTrabajos(borrador) }} style={{ background: 'none', border: 'none', color: '#60a5fa', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                <RefreshCw size={11} /> Volver al borrador
              </button>
            )}
          </div>
          <textarea value={trabajos} onChange={e => { setTrabajos(e.target.value); setEditado(true) }} rows={9} style={{ ...inp, fontFamily: 'inherit', resize: 'vertical', lineHeight: 1.45 }} />
          <div style={{ fontSize: 10.5, color: '#666', marginTop: 4 }}>
            El borrador sale de las áreas y conceptos de la cotización. Revísalo: en cotizaciones capturadas con un solo renglón no hay detalle y hay que escribir el alcance.
          </div>
        </div>

        <div style={{ fontSize: 11, color: '#10B981', fontWeight: 600, margin: '14px 0 8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Recibo de finiquito</div>
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : '2fr 1fr 1.4fr', gap: 10, marginBottom: 10 }}>
          <div><span style={lbl}>Monto del finiquito</span><input inputMode="decimal" style={{ ...inp, textAlign: 'right' }} value={monto} onChange={e => setMonto(e.target.value)} /></div>
          <div><span style={lbl}>Moneda</span>
            <select style={inp} value={moneda} onChange={e => setMoneda(e.target.value as 'MXN' | 'USD')}><option value="MXN">MXN</option><option value="USD">USD</option></select>
          </div>
          <div style={{ gridColumn: isMobile ? '1 / -1' : undefined }}><span style={lbl}>Fecha del pago</span><input type="date" style={inp} value={fechaPago} onChange={e => setFechaPago(e.target.value)} /></div>
        </div>
        <div style={dos}>
          <div><span style={lbl}>Forma de pago</span><input style={inp} value={formaPago} onChange={e => setFormaPago(e.target.value)} /></div>
          <div><span style={lbl}>Referencia (opcional)</span><input style={inp} value={referencia} onChange={e => setReferencia(e.target.value)} /></div>
        </div>
        <div style={{ marginBottom: 14 }}>
          <span style={lbl}>Garantía que sigue vigente (déjalo vacío para no incluir la cláusula)</span>
          <textarea value={garantia} onChange={e => setGarantia(e.target.value)} rows={2} style={{ ...inp, fontFamily: 'inherit', resize: 'vertical' }} />
        </div>

        {err && <div style={{ fontSize: 12, color: '#ef4444', marginBottom: 10 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ background: 'transparent', border: '1px solid #333', color: '#aaa', borderRadius: 8, padding: '8px 16px', cursor: 'pointer', fontSize: 13 }}>Cancelar</button>
          <button onClick={generar} disabled={generando} style={{ background: '#10B981', border: 'none', color: '#000', borderRadius: 8, padding: '8px 18px', cursor: 'pointer', fontSize: 13, fontWeight: 600, opacity: generando ? 0.6 : 1 }}>
            {generando ? 'Generando…' : 'Generar PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}
