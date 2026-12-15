import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { F } from '../../lib/utils'
import { Btn, Loading, KpiCard, EmptyState, Badge } from '../../components/layout/UI'
import { Gift, Plus, Banknote, FileSpreadsheet, Lock, Unlock, Trash2, Sparkles, X, ChevronLeft, ChevronRight } from 'lucide-react'
import { useIsMobile } from '../../lib/useIsMobile'
import { layoutNominaBbva, layoutNominaSpei } from '../../lib/layoutNomina'
import type { PagoNomina, ResultadoLayout } from '../../lib/layoutNomina'
import { xlsxBlob } from '../../lib/xlsxExport'
import { guardarBlob } from '../../lib/guardarArchivo'

/*
 * Aguinaldo y bonos de fin de año.
 *
 * Cada pago extraordinario es un payroll_period con tipo 'aguinaldo' o 'bono'
 * (frequency NULL). Los renglones usan las mismas columnas que la nómina
 * normal — neto_a_pagar_cfdi = transferencia, total_efectivo_final = efectivo —
 * para que Finanzas, Analíticos, el MCP y el flujo de efectivo los cuenten
 * sin tocar nada. El efectivo pagado crea su cash_movement igual que Períodos.
 */

type TipoExtra = 'aguinaldo' | 'bono'

interface Emp {
  id: string
  nombre: string
  tipo_alta: string | null
  sueldo_neto_semanal: number | null
  sueldo_neto_quincenal: number | null
  salario_diario_imss: number | null
  fecha_alta: string | null
  fecha_ultimo_ingreso: string | null
  banco: string | null
  cuenta: string | null
  clabe: string | null
  area: string | null
  activo: boolean | null
}

interface Periodo {
  id: string
  tipo: TipoExtra
  titulo: string | null
  fecha_pago: string | null
  period_start: string
  anio: number | null
  estatus: string | null
  total_transferencia: number | null
  total_efectivo: number | null
}

interface Renglon {
  id: string
  period_id: string
  employee_id: string
  neto_a_pagar_cfdi: number | null
  total_efectivo_final: number | null
  efectivo_pagado: boolean | null
  conciliado_transferencia: boolean | null
  notes: string | null
}

const EMP_COLS = 'id,nombre,tipo_alta,sueldo_neto_semanal,sueldo_neto_quincenal,salario_diario_imss,fecha_alta,fecha_ultimo_ingreso,banco,cuenta,clabe,area,activo'

const TIPO_CFG: Record<TipoExtra, { label: string; color: string; concepto: string }> = {
  aguinaldo: { label: 'Aguinaldo', color: '#f59e0b', concepto: 'AGUINALDO' },
  bono: { label: 'Bono de fin de año', color: '#a78bfa', concepto: 'BONO' },
}

function hoyLocal(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function fechaCorta(s: string | null): string {
  if (!s) return '—'
  const [y, m, d] = s.split('-').map(Number)
  const M = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  return `${d} ${M[m - 1]} ${y}`
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** Aguinaldo sugerido: 15 días, proporcional a lo trabajado en el año. */
function sugerirAguinaldo(e: Emp, anio: number): { transferencia: number; efectivo: number } {
  const ini = new Date(anio, 0, 1).getTime()
  const fin = new Date(anio, 11, 31).getTime()
  const altaStr = e.fecha_ultimo_ingreso || e.fecha_alta
  let desde = ini
  if (altaStr) {
    const [y, m, d] = altaStr.split('-').map(Number)
    const alta = new Date(y, m - 1, d).getTime()
    if (alta > desde) desde = alta
  }
  const dias = Math.max(0, Math.round((fin - desde) / 86400000) + 1)
  const prop = Math.min(1, dias / 365)
  const netoDiario = e.tipo_alta === 'SEMANAL'
    ? (Number(e.sueldo_neto_semanal) || 0) / 7
    : (Number(e.sueldo_neto_quincenal) || 0) / 15
  const total = r2(15 * netoDiario * prop)
  const tieneCuenta = !!((e.cuenta || '').replace(/\D/g, '') || (e.clabe || '').replace(/\D/g, ''))
  const imss = Number(e.salario_diario_imss) || 0
  const transferencia = tieneCuenta && imss > 0 ? Math.min(total, r2(15 * imss * prop)) : 0
  return { transferencia, efectivo: r2(total - transferencia) }
}

export default function TabExtraordinarias() {
  const isMobile = useIsMobile()
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [periodos, setPeriodos] = useState<Periodo[]>([])
  const [abierto, setAbierto] = useState<string | null>(null)
  const [renglones, setRenglones] = useState<Renglon[]>([])
  const [emps, setEmps] = useState<Record<string, Emp>>({})
  const [todos, setTodos] = useState<Emp[]>([])
  const [cargando, setCargando] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [nuevo, setNuevo] = useState<{ tipo: TipoExtra; titulo: string; fecha: string } | null>(null)
  const [agregarId, setAgregarId] = useState('')

  const periodo = periodos.find(p => p.id === abierto) || null
  const cerrado = periodo?.estatus === 'cerrado'

  async function cargarPeriodos(seleccionar?: string) {
    setCargando(true)
    const { data, error } = await supabase
      .from('payroll_periods')
      .select('id,tipo,titulo,fecha_pago,period_start,anio,estatus,total_transferencia,total_efectivo')
      .in('tipo', ['aguinaldo', 'bono'])
      .eq('anio', anio)
      .order('period_start')
    if (error) alert('No se pudieron cargar los pagos: ' + error.message)
    const ps = (data as Periodo[]) || []
    setPeriodos(ps)
    const sel = seleccionar || (ps.find(p => p.id === abierto) ? abierto : (ps[0]?.id || null))
    setAbierto(sel)
    setCargando(false)
  }

  useEffect(() => { cargarPeriodos() }, [anio])

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('employees').select(EMP_COLS).eq('activo', true).order('nombre')
      setTodos((data as Emp[]) || [])
    })()
  }, [])

  async function cargarRenglones(pid: string | null) {
    if (!pid) { setRenglones([]); return }
    const { data, error } = await supabase
      .from('payroll_items')
      .select('id,period_id,employee_id,neto_a_pagar_cfdi,total_efectivo_final,efectivo_pagado,conciliado_transferencia,notes')
      .eq('period_id', pid)
    if (error) { alert('No se pudieron cargar los renglones: ' + error.message); return }
    const rs = (data as Renglon[]) || []
    const ids = Array.from(new Set(rs.map(r => r.employee_id)))
    if (ids.length > 0) {
      const { data: ed } = await supabase.from('employees').select(EMP_COLS).in('id', ids)
      const mapa: Record<string, Emp> = {}
      ;((ed as Emp[]) || []).forEach(e => { mapa[e.id] = e })
      setEmps(mapa)
    } else setEmps({})
    setRenglones(rs)
  }

  useEffect(() => { cargarRenglones(abierto) }, [abierto])

  const filas = useMemo(() => renglones
    .map(r => ({ ...r, emp: emps[r.employee_id] as Emp | undefined }))
    .sort((a, b) => (a.emp?.nombre || '').localeCompare(b.emp?.nombre || '')), [renglones, emps])

  const tot = useMemo(() => {
    const t = filas.reduce((s, r) => s + (Number(r.neto_a_pagar_cfdi) || 0), 0)
    const e = filas.reduce((s, r) => s + (Number(r.total_efectivo_final) || 0), 0)
    const conMonto = filas.filter(r => (Number(r.neto_a_pagar_cfdi) || 0) + (Number(r.total_efectivo_final) || 0) > 0).length
    const efPagado = filas.filter(r => r.efectivo_pagado).reduce((s, r) => s + (Number(r.total_efectivo_final) || 0), 0)
    return { t, e, total: t + e, conMonto, efPagado }
  }, [filas])

  async function guardarTotales(pid: string, rs: Renglon[]) {
    const t = rs.reduce((s, r) => s + (Number(r.neto_a_pagar_cfdi) || 0), 0)
    const e = rs.reduce((s, r) => s + (Number(r.total_efectivo_final) || 0), 0)
    const p = periodos.find(x => x.id === pid)
    await supabase.from('payroll_periods').update({
      total_transferencia: r2(t), total_efectivo: r2(e),
      total_fiscal: r2(t), total_cash: r2(e),
      total_bonos: p?.tipo === 'bono' ? r2(t + e) : 0,
    }).eq('id', pid)
    setPeriodos(prev => prev.map(x => x.id === pid ? { ...x, total_transferencia: r2(t), total_efectivo: r2(e) } : x))
  }

  async function crear() {
    if (!nuevo) return
    if (!nuevo.fecha) { alert('Pon la fecha de pago.'); return }
    setOcupado(true)
    const [y, m] = nuevo.fecha.split('-').map(Number)
    const { data: p, error } = await supabase.from('payroll_periods').insert({
      tipo: nuevo.tipo,
      titulo: nuevo.titulo.trim() || `${TIPO_CFG[nuevo.tipo].label} ${y}`,
      frequency: null,
      period_start: nuevo.fecha,
      period_end: nuevo.fecha,
      fecha_desde: nuevo.fecha,
      fecha_hasta: nuevo.fecha,
      fecha_pago: nuevo.fecha,
      mes: m,
      anio: y,
      incluye_semanal: true,
      incluye_quincenal: true,
      estatus: 'borrador',
    }).select('id').single()
    if (error || !p) { alert('No se pudo crear: ' + (error?.message || '')); setOcupado(false); return }
    // Un renglón por empleado activo (sin subcontratados); los montos se capturan después.
    const { data: activos } = await supabase.from('employees').select('id,es_subcontratado').eq('activo', true)
    const filasNuevas = ((activos as { id: string; es_subcontratado: boolean | null }[]) || [])
      .filter(e => !e.es_subcontratado)
      .map(e => ({ period_id: p.id, employee_id: e.id, neto_a_pagar_cfdi: 0, total_efectivo_calculado: 0, total_efectivo_final: 0 }))
    if (filasNuevas.length > 0) {
      const { error: e2 } = await supabase.from('payroll_items').insert(filasNuevas)
      if (e2) alert('Se creó el pago pero no los renglones: ' + e2.message)
    }
    setNuevo(null)
    setOcupado(false)
    if (y !== anio) setAnio(y)
    await cargarPeriodos(p.id)
  }

  async function cambiarMonto(r: Renglon, campo: 'transferencia' | 'efectivo', valor: number) {
    const v = r2(Math.max(0, valor || 0))
    const upd = campo === 'transferencia'
      ? { neto_a_pagar_cfdi: v }
      : { total_efectivo_final: v, total_efectivo_calculado: v }
    const { error } = await supabase.from('payroll_items').update(upd).eq('id', r.id)
    if (error) { alert('No se guardó: ' + error.message); return }
    const nuevos = renglones.map(x => x.id === r.id ? { ...x, ...upd } : x)
    setRenglones(nuevos)
    await guardarTotales(r.period_id, nuevos)
  }

  async function sugerir() {
    if (!periodo) return
    const vacias = filas.filter(r => r.emp && !(Number(r.neto_a_pagar_cfdi) || 0) && !(Number(r.total_efectivo_final) || 0))
    if (vacias.length === 0) { alert('Todos los renglones ya tienen monto. La sugerencia solo llena los que están en cero.'); return }
    const anioCalc = periodo.anio || anio
    if (!confirm(`Llenar ${vacias.length} renglones en cero con 15 días de sueldo neto, proporcional a lo trabajado en ${anioCalc}.\n\nTransferencia = 15 días de salario diario IMSS (si tiene cuenta); efectivo = el resto.\n\nEs una sugerencia: revisa cada monto antes de pagar.`)) return
    setOcupado(true)
    const cambios: Renglon[] = []
    for (const r of vacias) {
      const s = sugerirAguinaldo(r.emp as Emp, anioCalc)
      if (s.transferencia + s.efectivo <= 0) continue
      const upd = { neto_a_pagar_cfdi: s.transferencia, total_efectivo_final: s.efectivo, total_efectivo_calculado: s.efectivo }
      const { error } = await supabase.from('payroll_items').update(upd).eq('id', r.id)
      if (!error) cambios.push({ ...r, ...upd })
    }
    const nuevos = renglones.map(x => cambios.find(c => c.id === x.id) || x)
    setRenglones(nuevos)
    await guardarTotales(periodo.id, nuevos)
    setOcupado(false)
  }

  async function toggleEfectivo(r: Renglon & { emp?: Emp }) {
    if (!periodo) return
    const nuevo = !r.efectivo_pagado
    const monto = Number(r.total_efectivo_final) || 0
    if (nuevo && monto <= 0) { alert('Este renglón no tiene efectivo.'); return }
    const { error } = await supabase.from('payroll_items').update({ efectivo_pagado: nuevo, efectivo_pagado_fecha: nuevo ? hoyLocal() : null }).eq('id', r.id)
    if (error) { alert('No se guardó: ' + error.message); return }
    if (nuevo) {
      await supabase.from('cash_movements').insert({
        tipo: 'nomina_efectivo', direccion: 'egreso',
        persona: r.emp?.nombre || 'Empleado',
        concepto: `${periodo.titulo || TIPO_CFG[periodo.tipo].label} - efectivo`,
        monto, fecha: hoyLocal(), payroll_item_id: r.id,
      })
    } else {
      await supabase.from('cash_movements').delete().eq('payroll_item_id', r.id)
    }
    setRenglones(prev => prev.map(x => x.id === r.id ? { ...x, efectivo_pagado: nuevo } : x))
  }

  async function toggleTransferencia(r: Renglon) {
    const nuevo = !r.conciliado_transferencia
    const { error } = await supabase.from('payroll_items').update({ conciliado_transferencia: nuevo }).eq('id', r.id)
    if (error) { alert('No se guardó: ' + error.message); return }
    setRenglones(prev => prev.map(x => x.id === r.id ? { ...x, conciliado_transferencia: nuevo } : x))
  }

  async function quitar(r: Renglon & { emp?: Emp }) {
    if (r.efectivo_pagado || r.conciliado_transferencia) { alert('Ya está marcado como pagado; desmárcalo primero.'); return }
    if (!confirm(`¿Quitar a ${r.emp?.nombre || 'este empleado'} de este pago?`)) return
    const { error } = await supabase.from('payroll_items').delete().eq('id', r.id)
    if (error) { alert('No se pudo quitar: ' + error.message); return }
    const nuevos = renglones.filter(x => x.id !== r.id)
    setRenglones(nuevos)
    await guardarTotales(r.period_id, nuevos)
  }

  async function agregar() {
    if (!periodo || !agregarId) return
    const { data, error } = await supabase.from('payroll_items')
      .insert({ period_id: periodo.id, employee_id: agregarId, neto_a_pagar_cfdi: 0, total_efectivo_calculado: 0, total_efectivo_final: 0 })
      .select('id,period_id,employee_id,neto_a_pagar_cfdi,total_efectivo_final,efectivo_pagado,conciliado_transferencia,notes').single()
    if (error || !data) { alert('No se pudo agregar: ' + (error?.message || '')); return }
    const e = todos.find(x => x.id === agregarId)
    if (e) setEmps(prev => ({ ...prev, [e.id]: e }))
    setRenglones(prev => [...prev, data as Renglon])
    setAgregarId('')
  }

  async function cambiarEstatus(est: 'borrador' | 'cerrado') {
    if (!periodo) return
    if (est === 'cerrado' && !confirm('Cerrar el pago: ya no se podrán editar los montos. ¿Continuar?')) return
    const { error } = await supabase.from('payroll_periods').update({ estatus: est }).eq('id', periodo.id)
    if (error) { alert('No se pudo: ' + error.message); return }
    setPeriodos(prev => prev.map(x => x.id === periodo.id ? { ...x, estatus: est } : x))
  }

  async function borrar() {
    if (!periodo) return
    if (filas.some(r => r.efectivo_pagado || r.conciliado_transferencia)) { alert('Tiene pagos marcados; desmárcalos primero.'); return }
    if (!confirm(`¿Borrar "${periodo.titulo}" y sus ${filas.length} renglones?`)) return
    const { error: e1 } = await supabase.from('payroll_items').delete().eq('period_id', periodo.id)
    if (e1) { alert('No se pudo borrar: ' + e1.message); return }
    const { error: e2 } = await supabase.from('payroll_periods').delete().eq('id', periodo.id)
    if (e2) { alert('No se pudo borrar: ' + e2.message); return }
    setAbierto(null)
    await cargarPeriodos()
  }

  function pagosTransferencia(): PagoNomina[] {
    return filas.filter(r => r.emp).map(r => ({
      nombre: r.emp!.nombre, banco: r.emp!.banco, cuenta: r.emp!.cuenta, clabe: r.emp!.clabe,
      monto: Number(r.neto_a_pagar_cfdi) || 0,
    }))
  }

  async function bajarLayout(cual: 'bbva' | 'spei') {
    if (!periodo) return
    const res: ResultadoLayout = cual === 'bbva'
      ? layoutNominaBbva(pagosTransferencia())
      : layoutNominaSpei(pagosTransferencia(), TIPO_CFG[periodo.tipo].concepto)
    if (res.incluidos === 0) {
      alert((cual === 'bbva' ? 'No hay transferencias a BBVA' : 'No hay transferencias a otros bancos') + ' con monto.' +
        (res.invalidos.length ? '\n\nCuentas inválidas:\n' + res.invalidos.join('\n') : ''))
      return
    }
    const nombre = `PAGO_${TIPO_CFG[periodo.tipo].concepto}_${cual === 'bbva' ? 'BBVA' : 'SPEI'}_${periodo.fecha_pago || periodo.period_start}.txt`
    await guardarBlob(new Blob([res.contenido], { type: 'text/plain;charset=utf-8' }), nombre)
    let msg = `Layout ${cual === 'bbva' ? 'BBVA' : 'SPEI'}: ${res.incluidos} transferencias por ${F(res.total)}.`
    if (res.invalidos.length) msg += `\n\n⚠️ ${res.invalidos.length} NO incluidos (cuenta inválida):\n` + res.invalidos.join('\n')
    alert(msg)
  }

  async function bajarExcel() {
    if (!periodo) return
    const con = filas.filter(r => (Number(r.neto_a_pagar_cfdi) || 0) + (Number(r.total_efectivo_final) || 0) > 0)
    const blob = xlsxBlob([{
      nombre: TIPO_CFG[periodo.tipo].label.slice(0, 30),
      preFilas: [
        { celdas: [periodo.titulo || TIPO_CFG[periodo.tipo].label], estilo: 'titulo' },
        { celdas: [`Fecha de pago: ${fechaCorta(periodo.fecha_pago)}`], estilo: 'etiqueta' },
        { celdas: [] },
      ],
      columnas: [
        { titulo: 'Empleado', ancho: 36 }, { titulo: 'Área', ancho: 22 }, { titulo: 'Banco', ancho: 14 },
        { titulo: 'Transferencia', ancho: 15, moneda: true }, { titulo: 'Efectivo', ancho: 15, moneda: true },
        { titulo: 'Total', ancho: 15, moneda: true }, { titulo: 'Transf. pagada', ancho: 13 }, { titulo: 'Efectivo pagado', ancho: 14 },
      ],
      filas: con.map(r => {
        const t = Number(r.neto_a_pagar_cfdi) || 0
        const e = Number(r.total_efectivo_final) || 0
        return [r.emp?.nombre || '', r.emp?.area || '', r.emp?.banco || '', t, e, r2(t + e), r.conciliado_transferencia ? 'Sí' : 'No', r.efectivo_pagado ? 'Sí' : 'No']
      }),
      totales: ['TOTAL', '', '', r2(tot.t), r2(tot.e), r2(tot.total), '', ''],
    }])
    await guardarBlob(blob, `${(periodo.titulo || 'Pago extraordinario').replace(/[\\/:*?"<>|]/g, '-')}.xlsx`)
  }

  const sinRenglon = todos.filter(e => !renglones.some(r => r.employee_id === e.id))

  return (
    <div>
      {/* Encabezado: año + crear */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button onClick={() => setAnio(anio - 1)} style={navBtn}><ChevronLeft size={16} /></button>
          <div style={{ padding: '7px 16px', background: '#111', border: '1px solid #222', borderRadius: 8, color: '#eee', fontSize: 13, fontWeight: 600 }}>{anio}</div>
          <button onClick={() => setAnio(anio + 1)} style={navBtn}><ChevronRight size={16} /></button>
        </div>
        <div style={{ flex: 1 }} />
        <Btn variant="primary" onClick={() => setNuevo({ tipo: 'aguinaldo', titulo: `Aguinaldo ${anio}`, fecha: hoyLocal() })}>
          <Plus size={14} /> Aguinaldo
        </Btn>
        <Btn onClick={() => setNuevo({ tipo: 'bono', titulo: `Bono de fin de año ${anio}`, fecha: hoyLocal() })}>
          <Plus size={14} /> Bono
        </Btn>
      </div>

      {nuevo && (
        <div style={{ background: '#111', border: '1px solid #2a2a2a', borderRadius: 10, padding: 14, marginBottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={lbl}>Tipo
            <select value={nuevo.tipo} onChange={e => {
              const t = e.target.value as TipoExtra
              setNuevo({ ...nuevo, tipo: t, titulo: `${TIPO_CFG[t].label} ${nuevo.fecha.slice(0, 4)}` })
            }} style={inp(isMobile)}>
              <option value="aguinaldo">Aguinaldo</option>
              <option value="bono">Bono de fin de año</option>
            </select>
          </label>
          <label style={{ ...lbl, flex: '1 1 220px' }}>Nombre
            <input value={nuevo.titulo} onChange={e => setNuevo({ ...nuevo, titulo: e.target.value })} style={inp(isMobile)} />
          </label>
          <label style={lbl}>Fecha de pago
            <input type="date" value={nuevo.fecha} onChange={e => setNuevo({ ...nuevo, fecha: e.target.value })} style={inp(isMobile)} />
          </label>
          <Btn variant="primary" onClick={crear} disabled={ocupado}>{ocupado ? 'Creando…' : 'Crear'}</Btn>
          <Btn variant="ghost" onClick={() => setNuevo(null)}><X size={14} /></Btn>
          <div style={{ flex: '1 1 100%', fontSize: 11, color: '#666' }}>
            Se agrega un renglón por cada empleado activo, en cero. Ahí capturas cuánto va por transferencia y cuánto en efectivo.
          </div>
        </div>
      )}

      {cargando ? <Loading /> : periodos.length === 0 ? (
        <EmptyState message={`No hay aguinaldo ni bonos capturados en ${anio}.`} />
      ) : (
        <>
          {/* Pagos del año */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            {periodos.map(p => {
              const act = p.id === abierto
              const c = TIPO_CFG[p.tipo]
              return (
                <button key={p.id} onClick={() => setAbierto(p.id)} style={{
                  textAlign: 'left', cursor: 'pointer', padding: '10px 14px', borderRadius: 10,
                  background: act ? '#161616' : '#0d0d0d', border: `1px solid ${act ? c.color : '#222'}`, color: '#ddd', minWidth: 200,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <Gift size={13} color={c.color} /> {p.titulo || c.label}
                    {p.estatus === 'cerrado' && <Lock size={11} color="#666" />}
                  </div>
                  <div style={{ fontSize: 11, color: '#777', marginTop: 3 }}>
                    {fechaCorta(p.fecha_pago)} · {F((Number(p.total_transferencia) || 0) + (Number(p.total_efectivo) || 0))}
                  </div>
                </button>
              )
            })}
          </div>

          {periodo && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
                <KpiCard label="Transferencia" value={F(tot.t)} color="#60a5fa" />
                <KpiCard label="Efectivo" value={F(tot.e)} color="#f59e0b" />
                <KpiCard label="Total" value={F(tot.total)} color="#10B981" />
                <KpiCard label="Con monto" value={`${tot.conMonto} de ${filas.length}`} color="#a78bfa" />
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
                <Badge label={cerrado ? 'Cerrado' : 'Borrador'} color={cerrado ? '#666' : '#f59e0b'} />
                <div style={{ flex: 1 }} />
                {!cerrado && periodo.tipo === 'aguinaldo' && (
                  <Btn variant="ghost" onClick={sugerir} disabled={ocupado} style={{ fontSize: 12, color: '#f59e0b' }}>
                    <Sparkles size={13} /> Sugerir 15 días
                  </Btn>
                )}
                <Btn variant="ghost" onClick={() => bajarLayout('bbva')} style={{ fontSize: 12, color: '#60a5fa' }}><Banknote size={13} /> Layout BBVA</Btn>
                <Btn variant="ghost" onClick={() => bajarLayout('spei')} style={{ fontSize: 12, color: '#a78bfa' }}><Banknote size={13} /> Layout SPEI</Btn>
                <Btn variant="ghost" onClick={bajarExcel} style={{ fontSize: 12, color: '#10B981' }}><FileSpreadsheet size={13} /> Excel</Btn>
                {cerrado
                  ? <Btn variant="ghost" onClick={() => cambiarEstatus('borrador')} style={{ fontSize: 12 }}><Unlock size={13} /> Reabrir</Btn>
                  : <Btn variant="ghost" onClick={() => cambiarEstatus('cerrado')} style={{ fontSize: 12 }}><Lock size={13} /> Cerrar</Btn>}
                {!cerrado && <Btn variant="ghost" onClick={borrar} style={{ fontSize: 12, color: '#ef4444' }}><Trash2 size={13} /> Borrar</Btn>}
              </div>

              {tot.efPagado > 0 && (
                <div style={{ fontSize: 11, color: '#777', marginBottom: 8 }}>
                  Efectivo ya entregado: <b style={{ color: '#ccc' }}>{F(tot.efPagado)}</b> de {F(tot.e)}. Queda registrado en Caja.
                </div>
              )}

              <div style={{ border: '1px solid #1e1e1e', borderRadius: 10, overflow: 'hidden' }}>
                {!isMobile && (
                  <div style={{ ...gridRow, background: '#0d0d0d', color: '#666', fontSize: 11, fontWeight: 600, textTransform: 'uppercase' }}>
                    <div>Empleado</div><div style={{ textAlign: 'right' }}>Transferencia</div><div style={{ textAlign: 'right' }}>Efectivo</div>
                    <div style={{ textAlign: 'right' }}>Total</div><div style={{ textAlign: 'center' }}>Transf.</div><div style={{ textAlign: 'center' }}>Efectivo</div><div />
                  </div>
                )}
                {filas.length === 0 && <EmptyState message="Sin renglones." />}
                {filas.map(r => {
                  const t = Number(r.neto_a_pagar_cfdi) || 0
                  const e = Number(r.total_efectivo_final) || 0
                  const sinCuenta = !((r.emp?.cuenta || '').replace(/\D/g, '') || (r.emp?.clabe || '').replace(/\D/g, ''))
                  const campoT = (
                    <Monto valor={t} disabled={cerrado || !!r.conciliado_transferencia} movil={isMobile}
                      onGuardar={v => cambiarMonto(r, 'transferencia', v)} />
                  )
                  const campoE = (
                    <Monto valor={e} disabled={cerrado || !!r.efectivo_pagado} movil={isMobile}
                      onGuardar={v => cambiarMonto(r, 'efectivo', v)} />
                  )
                  const chkT = (
                    <label style={chk} title="Transferencia pagada">
                      <input type="checkbox" checked={!!r.conciliado_transferencia} disabled={t <= 0 && !r.conciliado_transferencia} onChange={() => toggleTransferencia(r)} />
                      {isMobile && 'Transf. pagada'}
                    </label>
                  )
                  const chkE = (
                    <label style={chk} title="Efectivo entregado (se registra en Caja)">
                      <input type="checkbox" checked={!!r.efectivo_pagado} disabled={e <= 0 && !r.efectivo_pagado} onChange={() => toggleEfectivo(r)} />
                      {isMobile && 'Efectivo entregado'}
                    </label>
                  )
                  const btnQuitar = !cerrado && (
                    <button onClick={() => quitar(r)} title="Quitar de este pago" style={{ background: 'none', border: 'none', color: '#555', cursor: 'pointer', padding: 4 }}><X size={14} /></button>
                  )
                  const nombre = (
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, color: '#ddd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.emp?.nombre || 'Empleado'}</div>
                      <div style={{ fontSize: 10.5, color: '#666' }}>
                        {r.emp?.area || ''}{r.emp?.banco ? ` · ${r.emp.banco}` : ''}
                        {sinCuenta && t > 0 && <span style={{ color: '#ef4444' }}> · sin cuenta</span>}
                        {r.emp && r.emp.activo === false && <span style={{ color: '#f59e0b' }}> · baja</span>}
                      </div>
                    </div>
                  )
                  if (isMobile) {
                    return (
                      <div key={r.id} style={{ padding: '10px 12px', borderTop: '1px solid #1a1a1a' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>{nombre}</div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: '#10B981' }}>{F(t + e)}</div>
                          {btnQuitar}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                          <div><div style={mini}>Transferencia</div>{campoT}</div>
                          <div><div style={mini}>Efectivo</div>{campoE}</div>
                          {chkT}{chkE}
                        </div>
                      </div>
                    )
                  }
                  return (
                    <div key={r.id} style={{ ...gridRow, borderTop: '1px solid #1a1a1a' }}>
                      {nombre}{campoT}{campoE}
                      <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 600, color: t + e > 0 ? '#10B981' : '#444' }}>{F(t + e)}</div>
                      <div style={{ textAlign: 'center' }}>{chkT}</div>
                      <div style={{ textAlign: 'center' }}>{chkE}</div>
                      <div style={{ textAlign: 'right' }}>{btnQuitar}</div>
                    </div>
                  )
                })}
              </div>

              {!cerrado && sinRenglon.length > 0 && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select value={agregarId} onChange={e => setAgregarId(e.target.value)} style={{ ...inp(isMobile), flex: isMobile ? '1 1 100%' : undefined, minWidth: 260 }}>
                    <option value="">Agregar empleado…</option>
                    {sinRenglon.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
                  </select>
                  <Btn onClick={agregar} disabled={!agregarId}><Plus size={14} /> Agregar</Btn>
                </div>
              )}

              <div style={{ fontSize: 11, color: '#555', marginTop: 14, lineHeight: 1.5 }}>
                Cuenta en Finanzas y en Analíticos de nómina en el mes de la fecha de pago, igual que la nómina normal.
                Al palomear "Efectivo" se registra la salida en Caja; para cambiar ese monto, desmárcalo primero.
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

/* Campo de monto: guarda al salir del campo o con Enter. */
function Monto({ valor, onGuardar, disabled, movil }: { valor: number; onGuardar: (v: number) => void; disabled: boolean; movil: boolean }) {
  const [txt, setTxt] = useState(valor ? String(valor) : '')
  useEffect(() => { setTxt(valor ? String(valor) : '') }, [valor])
  const guardar = () => {
    const v = parseFloat(txt.replace(/[^0-9.]/g, '')) || 0
    if (Math.abs(v - valor) > 0.004) onGuardar(v)
  }
  return (
    <input
      inputMode="decimal" value={txt} disabled={disabled} placeholder="0.00"
      onChange={e => setTxt(e.target.value)} onBlur={guardar}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      style={{
        width: '100%', boxSizing: 'border-box', textAlign: 'right', background: disabled ? '#0c0c0c' : '#151515',
        border: '1px solid #262626', borderRadius: 6, color: disabled ? '#777' : '#eee',
        fontSize: movil ? 16 : 13, padding: '6px 8px',
      }}
    />
  )
}

const navBtn: React.CSSProperties = { background: '#111', border: '1px solid #222', borderRadius: 8, color: '#aaa', padding: 7, cursor: 'pointer', display: 'flex' }
const gridRow: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(180px, 2fr) 130px 130px 120px 70px 70px 34px', gap: 10, alignItems: 'center', padding: '8px 12px' }
const lbl: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#888' }
const chk: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#999', cursor: 'pointer' }
const mini: React.CSSProperties = { fontSize: 10, color: '#666', marginBottom: 3 }
function inp(movil: boolean): React.CSSProperties {
  return { background: '#151515', border: '1px solid #262626', borderRadius: 6, color: '#eee', fontSize: movil ? 16 : 13, padding: '7px 9px' }
}
