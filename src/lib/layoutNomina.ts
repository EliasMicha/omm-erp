// Layouts de BBVA para pagar nómina (terceros BBVA de 108 posiciones y SPEI de
// 128). Mismo formato que usa Períodos (TabPeriodos.descargarLayoutBBVA/SPEI),
// que ya sube a Net Cash sin problema. Lo usan los pagos extraordinarios
// (aguinaldo y bonos). Si cambia el formato allá, cambiarlo aquí también.

export interface PagoNomina {
  nombre: string
  banco: string | null
  cuenta: string | null
  clabe: string | null
  monto: number
}

export interface ResultadoLayout {
  contenido: string
  incluidos: number
  total: number
  invalidos: string[]
}

const CUENTA_ORIGEN_BBVA = '0118270236' // BBVA MXN de OMM

function ascii(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/Ñ/g, 'N').replace(/ñ/g, 'n').toUpperCase()
}

export function esCuentaBbva(p: PagoNomina): boolean {
  const clabe = (p.clabe || '').replace(/\D/g, '')
  return /bbva/i.test(p.banco || '') || clabe.startsWith('012')
}

/** Terceros BBVA: consecutivo(9) + 16 esp + cuenta(12, '99'+10) + 10 esp + centavos(15) + nombre(40) + '001001'. */
export function layoutNominaBbva(pagos: PagoNomina[]): ResultadoLayout {
  const invalidos: string[] = []
  const lineas: string[] = []
  let total = 0
  pagos.filter(p => p.monto > 0 && esCuentaBbva(p)).forEach(p => {
    const dig = (((p.cuenta || '').replace(/\s+/g, '')).match(/\d+/) || [''])[0]
    if (dig.length !== 10 && dig.length !== 12) { invalidos.push(`${p.nombre} (${p.cuenta || 'sin cuenta'})`); return }
    const cuenta = dig.length === 10 ? '99' + dig : dig
    const seq = String(lineas.length + 1).padStart(9, '0')
    const imp = String(Math.round(p.monto * 100)).padStart(15, '0').slice(-15)
    const nom = ascii(p.nombre).padEnd(40, ' ').slice(0, 40)
    lineas.push(seq + ' '.repeat(16) + cuenta + ' '.repeat(10) + imp + nom + '001001')
    total += p.monto
  })
  return { contenido: lineas.length ? lineas.join('\r\n') + '\r\n' : '', incluidos: lineas.length, total, invalidos }
}

/** SPEI a otros bancos: CLABE(18) + origen(18) + MXN + importe(16) + titular(30) + '40' + banco(3) + concepto(30) + ref(7) + 'H'. */
export function layoutNominaSpei(pagos: PagoNomina[], concepto: string): ResultadoLayout {
  const origen18 = ('00000000' + CUENTA_ORIGEN_BBVA).slice(-18)
  const concepto30 = ascii(concepto).padEnd(30, ' ').slice(0, 30)
  const invalidos: string[] = []
  const lineas: string[] = []
  let total = 0
  pagos.filter(p => p.monto > 0 && !esCuentaBbva(p)).forEach(p => {
    const clabe = (p.clabe || '').replace(/\D/g, '')
    if (clabe.length !== 18) { invalidos.push(`${p.nombre} (CLABE: ${p.clabe || 'falta'})`); return }
    const importe = p.monto.toFixed(2).padStart(16, '0').slice(-16)
    const titular = ascii(p.nombre).padEnd(30, ' ').slice(0, 30)
    const ref = String(lineas.length + 1).padStart(7, '0').slice(-7)
    lineas.push(clabe + origen18 + 'MXN' + importe + titular + '40' + clabe.slice(0, 3) + concepto30 + ref + 'H')
    total += p.monto
  })
  return { contenido: lineas.length ? lineas.join('\r\n') + '\r\n' : '', incluidos: lineas.length, total, invalidos }
}
