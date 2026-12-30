// TC fijo (default) guardado en erp_ajustes. Lo usan las pantallas que tienen un TC
// editable a mano: si el TC en pantalla difiere del guardado, se ofrece fijarlo.
// Solo Administración/DG pueden escribir (RLS de erp_ajustes).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export function useTcFijo(clave: string, alCargar: (v: number) => void) {
  const [tcDefault, setTcDefault] = useState<number | null>(null)
  useEffect(() => {
    let vivo = true
    supabase.from('erp_ajustes').select('valor').eq('clave', clave).maybeSingle().then(({ data }) => {
      const v = Number((data as any)?.valor)
      if (vivo && v > 0) { setTcDefault(v); alCargar(v) }
    })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave])
  return { tcDefault, setTcDefault }
}

interface BotonProps {
  clave: string
  tc: number
  tcDefault: number
  onGuardado: (v: number) => void
  onVolver: () => void
}

export function BotonTcFijo({ clave, tc, tcDefault, onGuardado, onVolver }: BotonProps) {
  const [guardando, setGuardando] = useState(false)
  const [msg, setMsg] = useState('')
  async function fijar() {
    if (!(tc > 0)) return
    setGuardando(true); setMsg('')
    const { error } = await supabase.from('erp_ajustes').upsert({ clave, valor: tc, updated_at: new Date().toISOString() }, { onConflict: 'clave' })
    setGuardando(false)
    if (error) { setMsg(/row-level|permission/i.test(error.message) ? 'Solo Administración o DG pueden cambiar el TC fijo' : 'No se guardó: ' + error.message); return }
    onGuardado(tc); setMsg('TC fijo actualizado')
    setTimeout(() => setMsg(''), 2500)
  }
  const distinto = Math.abs(tc - tcDefault) > 0.00001
  return (
    <>
      {distinto ? (<>
        <button onClick={fijar} disabled={guardando}
          style={{ background: '#57FF9A', color: '#0a0a0a', border: 'none', borderRadius: 6, fontSize: 11, fontWeight: 600, padding: '4px 10px', cursor: 'pointer', fontFamily: 'inherit', opacity: guardando ? 0.6 : 1 }}>
          {guardando ? 'Guardando…' : `Fijar ${tc} como TC default`}
        </button>
        <button onClick={() => { onVolver(); setMsg('') }}
          style={{ background: 'none', border: 'none', color: '#888', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline' }}>
          volver a {tcDefault}
        </button>
      </>) : (
        <span style={{ fontSize: 10, color: '#555' }}>default</span>
      )}
      {msg && <span style={{ fontSize: 11, color: msg.startsWith('TC fijo') ? '#57FF9A' : '#EF4444' }}>{msg}</span>}
    </>
  )
}
