import React, { useState, useRef, useEffect, useMemo } from 'react'
import { leerHojaBBVA, aTsvDelPortal, resumir, cuentaCoincide } from '../lib/bbvaExcel'
import type { MovimientoBBVA } from '../lib/bbvaExcel'
import { itemsDePdf, matrizDesdePdf } from '../lib/bbvaPdf'
import { clasificar } from '../lib/bbvaDedup'
import { loadPdfJs } from '../lib/nominaPdfParser'
import type { Dudoso, MovExistente } from '../lib/bbvaDedup'
import { MOCK_CLIENTES } from './Clientes'
import type { ClienteFiscal } from './Clientes'
import { supabase, supabaseAll } from '../lib/supabase'
import { traerTodo } from '../lib/paginado'
import { headersApi } from '../lib/sesionToken'
import EstadoCuentaProveedor from '../components/EstadoCuentaProveedor'
import SearchSelect from '../components/SearchSelect'
import { paraConciliar, etiquetaElegible, noArchivada, soloVigentes } from '../lib/versionesCotizacion'
import { folioRecibo, construirReciboHTML, abrirRecibo } from '../lib/reciboEfectivo'
// supabaseAll = ve también leads/cotizaciones archivados: aquí los movimientos y
// facturas ya asignados deben seguir mostrando su nombre y sumando para cuadrar.
import { SectionHeader, KpiCard, Table, Th, Td, ThFilter, useColumnFilters, Badge, Btn, EmptyState } from '../components/layout/UI'
import TabComplementosPPD from '../components/TabComplementosPPD'
import ExpedientesAnticipo from '../components/ExpedientesAnticipo'
import { F, formatDate, PHASE_CONFIG } from '../lib/utils'
import { folioOC } from '../lib/folios'
import { useIsMobile } from '../lib/useIsMobile'
import NavegadorMes from '../components/layout/NavegadorMes'
import { guardarDesdeUrl, urlFacturaApi, nombreSeguro } from '../lib/guardarArchivo'
import { DEFAULT_TC } from '../lib/fx'
import {
  FileText, Building2, ArrowLeftRight, ShieldCheck,
  Banknote, Users, TrendingUp, Plus, Upload, Search,
  ChevronRight, AlertTriangle, CheckCircle, Clock,
  DollarSign, X, Loader2, Download, Pencil, Trash2, Receipt, Paperclip, Link2
} from 'lucide-react'

/* --------- Types ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ */

type Tab = 'facturacion' | 'conciliacion' | 'costos_obra' | 'supervision' | 'efectivo' | 'cobranza' | 'flujo' | 'anticipos' | 'ppd'

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORÍAS ESTRUCTURADAS PARA REPORTE DE COSTOS POR OBRA
// ═══════════════════════════════════════════════════════════════════════════
// El user usa keywords consistentes en el concepto de los movs bancarios:
//   "Material - Obra X" → costo de material eléctrico (cable, tubo, apagadores)
//   "Lumin - Obra X"    → luminarias
//   "Bocinas/Audio/Redes/Cámaras/CCTV/Lutron/Somfy/BMS" → instalaciones especiales
//   "Amazon/Google/Claude/Adobe/Spotify" → gasto general (overhead)
//   "Nómina/Sueldo" → nómina
//   "SAT/IMSS/INFONAVIT" → impuestos
//
// classifyConcepto() devuelve la categoría granular usando estos keywords.
// Las categorías van en categoria_sugerida (campo existente).
// ═══════════════════════════════════════════════════════════════════════════

type CategoriaGranular =
  | 'material_electrico'
  | 'luminarias'
  | 'instalaciones_especiales'
  | 'nomina_directa'           // nómina vinculada a obra
  | 'nomina_admin'             // nómina sin obra (admin, proyecto)
  | 'gasto_general'            // overhead (Amazon, oficina, suscripciones)
  | 'impuestos'
  | 'comision_bancaria'
  | 'traspaso_interno'
  | 'cobro_cliente'
  | 'anticipo_proveedor'
  | 'pago_proveedor'          // naturaleza: pago a proveedor (nivel 1)
  | 'cortinas_persianas'      // tipo de gasto (nivel 2)
  | 'insumos_generales'       // tipo de gasto (nivel 2)
  | 'herramienta'             // tipo de gasto (nivel 2)
  | 'pago_tdc'
  | 'prestamo'
  | 'otro'

const CATEGORIA_COLORS: Record<CategoriaGranular | string, string> = {
  material_electrico: '#FFB347',
  luminarias: '#A78BFA',
  instalaciones_especiales: '#10B981',
  nomina_directa: '#06B6D4',
  nomina_admin: '#8B5CF6',
  gasto_general: '#EC4899',
  impuestos: '#DC2626',
  comision_bancaria: '#6B7280',
  traspaso_interno: '#2563EB',
  cobro_cliente: '#10B981',
  anticipo_proveedor: '#D97706',
  pago_proveedor: '#D97706',
  cortinas_persianas: '#67E8F9',
  insumos_generales: '#F59E0B',
  herramienta: '#94A3B8',
  pago_tdc: '#A78BFA',
  prestamo: '#06B6D4',
  otro: '#555',
}

const CATEGORIA_LABELS: Record<CategoriaGranular | string, string> = {
  material_electrico: 'Material eléctrico',
  luminarias: 'Luminarias',
  instalaciones_especiales: 'Inst. especiales',
  nomina_directa: 'Nómina directa',
  nomina_admin: 'Nómina admin',
  gasto_general: 'Gasto general',
  impuestos: 'Impuestos',
  comision_bancaria: 'Comisión banco',
  traspaso_interno: 'Traspaso interno',
  cobro_cliente: 'Cobro cliente',
  anticipo_proveedor: 'Anticipo proveedor',
  pago_proveedor: 'Pago a proveedor',
  cortinas_persianas: 'Cortinas / persianas',
  insumos_generales: 'Insumos generales',
  herramienta: 'Herramienta',
  pago_tdc: 'Pago TDC',
  prestamo: 'Préstamo',
  otro: 'Otro',
  // Compat con categorías legacy
  proveedor: 'Proveedor',
  proveedor_obra: 'Proveedor obra',
  nomina: 'Nómina',
}

// NIVEL 1 — Naturaleza del movimiento (siempre aplica).
const NATURALEZA_OPTIONS: string[] = [
  'cobro_cliente', 'pago_proveedor', 'anticipo_proveedor',
  'nomina_directa', 'nomina_admin', 'gasto_general',
  'impuestos', 'comision_bancaria', 'traspaso_interno',
  'pago_tdc', 'prestamo', 'otro',
]

// NIVEL 2 — Tipo de gasto (solo egresos de material/proveedor).
const TIPO_GASTO_OPTIONS: CategoriaGranular[] = [
  'material_electrico', 'luminarias', 'instalaciones_especiales',
  'cortinas_persianas', 'insumos_generales', 'herramienta', 'otro',
]

// El clasificador devuelve categorías granulares; las de material son en realidad
// "tipo de gasto" cuya naturaleza implícita es pago a proveedor.
const MATERIAL_GRANULAR = new Set(['material_electrico', 'luminarias', 'instalaciones_especiales'])
const granularToNaturaleza = (g: string): string => MATERIAL_GRANULAR.has(g) ? 'pago_proveedor' : (NATURALEZA_OPTIONS.includes(g) ? g : 'otro')
const granularToTipoGasto = (g: string): string => MATERIAL_GRANULAR.has(g) ? g : ''
// El tipo de gasto solo se pregunta en egresos a proveedor.
const naturalezaTieneGasto = (nat: string): boolean => nat === 'pago_proveedor' || nat === 'anticipo_proveedor'

// Keywords ordenadas por especificidad. La primera que matchee gana.
const CATEGORIA_KEYWORDS: { cat: CategoriaGranular; patterns: RegExp[] }[] = [
  // Instalaciones especiales — equipos de audio/video/seguridad/control
  { cat: 'instalaciones_especiales', patterns: [
    // Proveedores específicos cuyos conceptos NO siempre describen el producto.
    // Syscom (también aparece como "SISTEMAS Y SERVICIOS" o "STR*SYSCOM MX") vende
    // siempre equipo de instalaciones especiales → forzar categoría.
    /\bSYSCOM\b/i, /\bSISTEMAS\s+Y\s+SERVICIOS\b/i, /\bSTR\*?SYSCOM\b/i,
    // Keywords genéricos por tipo de equipo
    /\bbocinas?\b/i, /\baudio\b/i, /\bparlantes?\b/i, /\baltavoces?\b/i,
    /\bredes?\b/i, /\bswitch\b/i, /\brouters?\b/i, /\baccess\s*point/i, /\bAP\b/,
    /\bc[aá]maras?\b/i, /\bCCTV\b/i, /\bvideo\s*vigilancia/i, /\bNVR\b/i, /\bDVR\b/i,
    /\blutron\b/i, /\bsomfy\b/i, /\bcortinas?\b/i, /\bpersianas?\b/i,
    /\bBMS\b/i, /\bdomotic[ao]\b/i, /\bcontrol\b/i, /\bautomatizaci[oó]n\b/i,
    /\bproyectores?\b/i, /\bpantallas?\b/i, /\binstal\.?\s*espec/i,
    /\bcrestron\b/i, /\bsavant\b/i, /\bcontrol4\b/i, /\bsonos\b/i,
    /\bhoneywell\b/i, /\baltronic/i, /\binteruptor\s*int/i,
  ]},
  // Luminarias
  { cat: 'luminarias', patterns: [
    /\blumin/i, /\bilumin/i, /\bLED\b/i, /\bfocos?\b/i, /\bplafones?\b/i,
    /\bdriver\b/i, /\bspot\s*light/i, /\blamparas?\b/i, /\bl[aá]mparas?\b/i,
    /\bdownlight/i, /\briel\b/i,
  ]},
  // Material eléctrico (general construcción / instalación)
  { cat: 'material_electrico', patterns: [
    /\bmaterial\b/i, /\bcable[s]?\b/i, /\btubo\s*conduit/i, /\bpvc\b/i,
    /\bapagador/i, /\bcontacto/i, /\benchufe/i, /\btablero/i, /\bbreaker/i,
    /\binterruptor\b/i, /\bclavija/i, /\bcaja\s*de\s*registro/i, /\bsoporte/i,
    /\bmufa\b/i, /\bcondulet/i, /\bchalupa/i, /\bmedidor/i,
    /\beléctrico/i, /\belectrico/i,
  ]},
  // Gasto general — overhead recurrente
  { cat: 'gasto_general', patterns: [
    /\bamazon\b/i, /\bgoogle\b/i, /\bclaude\b/i, /\banthropic\b/i,
    /\badobe\b/i, /\bspotify\b/i, /\bnetflix\b/i, /\bdropbox\b/i,
    /\bmicrosoft\b/i, /\bzoom\b/i, /\bfigma\b/i, /\bnotion\b/i,
    /\bstripe\b/i, /\bopenai\b/i, /\bchatgpt\b/i,
    /\bgodaddy\b/i, /\bvercel\b/i, /\bgithub\b/i,
    /\btelmex\b/i, /\bizzi\b/i, /\btotalplay\b/i, /\bmega\s*cable/i,
    /\baxtel\b/i, /\bat&?t\b/i,
    /\buber\b/i, /\bdidi\b/i, /\brappi\b/i,
    /\bclaro\b/i, /\bsuscripci/i, /\brenovaci[oó]n/i,
    /\boficina\b/i, /\bpapeler[ií]a/i, /\binternet\b/i,
    /\brenta\s*oficina/i, /\bservicios?\s*p[uú]blicos/i,
    /\bgasolina\b/i, /\bcfe\b/i, /\bcomex\b/i,
  ]},
  // Impuestos
  { cat: 'impuestos', patterns: [
    /\bSAT\b/i, /\bIMSS\b/i, /\bINFONAVIT\b/i, /\bAFORE\b/i,
    /\bISR\b/i, /\bIVA\s*PROVISION/i, /\bimpuestos?\b/i,
    /\bSHCP\b/i, /\bRENATIPS\b/i,
  ]},
  // Comisión bancaria
  { cat: 'comision_bancaria', patterns: [
    /\bSERV\s*BANCA/i, /\bIVA\s*COM/i, /\bADMON\s*RENTA/i,
    /\bCOMPENSACION\b/i, /\bIVA\s*REP\s*TARJ/i, /\bREP\s*TARJ\s*TIT/i,
    /\bcomisi[oó]n/i, /\bcomision\b/i,
  ]},
  // Traspaso interno
  { cat: 'traspaso_interno', patterns: [
    /\bTRASPASO\s*ENTRE\s*CUENTAS/i, /\btraspaso\s*interno/i,
    /\bGEMA\b/i, /\btraspaso\b/i,
  ]},
  // Cobro cliente
  { cat: 'cobro_cliente', patterns: [
    /\bDEPOSITO\s*DE\s*TERCERO/i, /\bSPEI\s*RECIBIDO/i, /\bDEP\.?\s*CHEQUES/i,
    /\bcobro\b/i, /\bdep[oó]sito\s*cliente/i, /\bBMRCASH\b/i,
  ]},
  // Nómina (sin determinar si directa o admin todavía — se resuelve después)
  { cat: 'nomina_directa', patterns: [
    /\bn[oó]mina\b/i, /\bsueldo\b/i, /\bsalario\b/i,
    /\bfiniquito\b/i, /\baguinaldo\b/i, /\bvacacion/i,
  ]},
  // Anticipo a proveedor
  { cat: 'anticipo_proveedor', patterns: [
    /\banticipo\b/i,
  ]},
  // Pago TDC
  { cat: 'pago_tdc', patterns: [
    /\bPAGO\s*TARJETA\s*DE\s*CREDITO/i, /\bTDC\b/i, /\btarjeta\s*cr[eé]dito/i,
  ]},
  // Préstamo
  { cat: 'prestamo', patterns: [
    /\bpr[eé]stamo/i,
  ]},
]

// Clasificador principal — devuelve la categoría granular para un concepto
function classifyConcepto(concepto: string, tipo: 'cargo' | 'abono'): CategoriaGranular {
  if (!concepto) return 'otro'
  for (const { cat, patterns } of CATEGORIA_KEYWORDS) {
    for (const p of patterns) {
      if (p.test(concepto)) {
        // Heurística: si es nómina pero hay proyecto en concepto, mantenerla en nomina_directa
        // (se ajusta a admin después si no tiene proyecto)
        return cat
      }
    }
  }
  // Default por tipo
  return tipo === 'abono' ? 'cobro_cliente' : 'otro'
}

// Refina categoría: nómina sin proyecto → nomina_admin
function refineNominaCategory(cat: CategoriaGranular, hasProyecto: boolean): CategoriaGranular {
  if (cat === 'nomina_directa' && !hasProyecto) return 'nomina_admin'
  return cat
}

type InvoiceDirection = 'emitida' | 'recibida'
type InvoiceStatus = 'borrador' | 'timbrada' | 'enviada' | 'pagada' | 'cancelada' | 'error'
type CfdiType = 'I' | 'E' | 'T' | 'P' | 'N'

interface Concepto {
  clave_prod_serv: string
  cantidad: number
  clave_unidad: string
  unidad: string
  descripcion: string
  valor_unitario: number
  importe: number
}

interface Invoice {
  id: string
  direccion: InvoiceDirection
  serie: string
  folio: string
  tipo_comprobante: CfdiType
  receptor_nombre: string
  emisor_nombre: string
  total: number
  estado: InvoiceStatus
  fecha_emision: string
  proyecto_nombre?: string
  conciliada: boolean
  metodo_pago?: string
  uuid?: string
  uuid_relacionado?: string
  subtotal?: number
  iva?: number
  moneda?: string
  forma_pago?: string
  emisor_rfc?: string
  emisor_regimen?: string
  receptor_rfc?: string
  receptor_regimen?: string
  receptor_uso_cfdi?: string
  receptor_cp?: string
  conceptos?: Concepto[]
  tipo_relacion?: string
  uuids_relacionados?: string[]
  facturapi_id?: string
  sandbox?: boolean
}

interface CashMovement {
  id: string
  tipo: 'cobro_cliente' | 'pago_proveedor' | 'nomina_efectivo'
  direccion: 'ingreso' | 'egreso'
  persona: string
  concepto: string
  monto: number
  fecha: string
  proyecto_nombre?: string
  lead_id?: string | null
  quotation_id?: string | null
  moneda?: 'MXN' | 'USD'
  // Cobro cruzado: pago en una moneda distinta a la de la cotización
  tc_aplicado?: number | null
  monto_cotizacion?: number | null
  moneda_cotizacion?: string | null
  lead_name?: string  // hydrated from leads table
  quotation_name?: string  // hydrated from quotations table
  // Respaldo del movimiento: el recibo que emite OMM y el comprobante que
  // devuelve la contraparte (hoja firmada, ticket, foto de la transferencia).
  folio_recibo?: string | null
  recibo_emitido_at?: string | null
  comprobante_path?: string | null
  comprobante_nombre?: string | null
  comprobante_subido_at?: string | null
}


interface BankMovement {
  id: string; fecha: string; concepto: string; referencia: string
  /** Texto tal cual del estado de cuenta, antes de que la IA lo reescriba. */
  texto_banco?: string
  monto: number; tipo: 'cargo' | 'abono'; saldo: number
  categoria_sugerida?: string; proyecto_sugerido?: string; conciliado: boolean
  categoria_manual?: boolean
  tipo_gasto?: string
  beneficiario?: string; factura_match_id?: string; factura_match_info?: string
  rfc_contraparte?: string; proyecto_codigo?: string; banco?: string; cuenta?: string
  // Separación Beneficiario REAL vs concepto/categoría detectada por IA
  concepto_detectado?: string  // valor histórico que el extractor IA ponía en beneficiario
  beneficiario_id?: string  // FK a suppliers/clientes/employees
  beneficiario_tipo?: 'proveedor' | 'cliente' | 'empleado' | 'manual'
  // Conciliación v2 - campos nuevos
  moneda?: 'MXN' | 'USD'
  saldo_posterior?: number
  proveedor?: string; cliente?: string
  uuid_factura?: string; folio_serie?: string; uso_cfdi?: string; observaciones?: string
  confianza_autodetect?: 'alta' | 'media' | 'baja' | 'manual'
  /** Folio OMM hallado en el concepto y asignacion hecha por el sistema. */
  folio_detectado?: string | null
  asignacion_auto?: boolean
  traspaso_usd_monto?: number; traspaso_pair_id?: string
  folio_spei?: string; clabe_contraparte?: string
  source?: 'pdf-monthly' | 'txt-tabular' | 'manual' | 'excel-import'
  // Asignacion en cascada Lead -> Cotizacion -> OC
  lead_id?: string
  quotation_id?: string
  purchase_order_id?: string
  // Datos detectados del concepto bancario para auto-conciliacion por cuenta
  cuenta_destino_detectada?: string
  bnet_codigo_detectado?: string
}

/* --------- Config --------------------------------------------------------------------------------------------------------------------------------------------------------------------- */

const TABS: { key: Tab; label: string; icon: typeof FileText }[] = [
  { key: 'facturacion', label: 'Facturacion', icon: FileText },
  { key: 'conciliacion', label: 'Conciliacion', icon: ArrowLeftRight },
  { key: 'costos_obra', label: 'Costos por obra', icon: TrendingUp },
  { key: 'supervision', label: 'Supervision', icon: ShieldCheck },
  { key: 'efectivo', label: 'Efectivo', icon: Banknote },
  { key: 'cobranza', label: 'Cobranza', icon: DollarSign },
  { key: 'flujo', label: 'Flujo de efectivo', icon: TrendingUp },
  { key: 'anticipos', label: 'Anticipos', icon: AlertTriangle },
  { key: 'ppd', label: 'Complementos PPD', icon: Link2 },
]

const INVOICE_STATUS_CONFIG: Record<InvoiceStatus, { label: string; color: string }> = {
  borrador: { label: 'Borrador', color: '#6B7280' },
  timbrada: { label: 'Timbrada', color: '#2563EB' },
  enviada: { label: 'Enviada', color: '#8B5CF6' },
  pagada: { label: 'Pagada', color: '#10B981' },
  cancelada: { label: 'Cancelada', color: '#DC2626' },
  error: { label: 'Error', color: '#D97706' },
}

const CFDI_TYPE_LABELS: Record<CfdiType, string> = {
  I: 'Ingreso', E: 'Egreso', T: 'Traslado', P: 'Pago', N: 'Nomina'
}


// ═══════════════════════════════════════════════════════════════════════════
// BeneficiarioCell — celda editable para asignar beneficiario REAL (proveedor/
// cliente/empleado) o texto manual a un movimiento bancario. Distinta del
// "concepto detectado" que es la descripción/categoría que la IA infiere.
// ═══════════════════════════════════════════════════════════════════════════
function BeneficiarioCell({
  mov, suggest, suppliers, clientes, empleados, onAssign
}: {
  mov: { beneficiario?: string; beneficiario_id?: string; beneficiario_tipo?: string; concepto_detectado?: string; concepto: string }
  suggest: { id: string; tipo: 'proveedor' | 'cliente' | 'empleado'; nombre: string; razon: string } | null
  suppliers: { id: string; name: string; rfc?: string }[]
  clientes: { id: string; razon_social: string; nombre_comercial?: string; rfc?: string }[]
  empleados: { id: string; name: string; rfc?: string }[]
  onAssign: (id: string | null, tipo: 'proveedor' | 'cliente' | 'empleado' | 'manual' | null, nombre: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [manualText, setManualText] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Estado actual del beneficiario
  const hasReal = !!mov.beneficiario_id
  const hasManual = !mov.beneficiario_id && !!mov.beneficiario
  const hasDetected = !mov.beneficiario_id && !mov.beneficiario && !!mov.concepto_detectado

  const tipoColor: Record<string, string> = {
    proveedor: '#D97706',
    cliente: '#10B981',
    empleado: '#A78BFA',
    manual: '#9ca3af',
  }

  // Combinar catálogos en una lista unificada de candidatos
  const candidates = [
    ...suppliers.map(s => ({ id: s.id, tipo: 'proveedor' as const, nombre: s.name, sub: s.rfc || '' })),
    ...clientes.map(c => ({ id: c.id, tipo: 'cliente' as const, nombre: c.nombre_comercial || c.razon_social, sub: c.rfc || '' })),
    ...empleados.map(e => ({ id: e.id, tipo: 'empleado' as const, nombre: e.name, sub: e.rfc || '' })),
  ]
  const q = query.trim().toLowerCase()
  const filtered = q
    ? candidates.filter(c => c.nombre.toLowerCase().includes(q) || (c.sub && c.sub.toLowerCase().includes(q)))
    : candidates.slice(0, 30)

  const renderDisplay = () => {
    if (hasReal) {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{
            fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3,
            background: (tipoColor[mov.beneficiario_tipo || 'manual'] || '#555') + '22',
            color: tipoColor[mov.beneficiario_tipo || 'manual'] || '#555',
            textTransform: 'uppercase' as const, letterSpacing: 0.3,
          }}>{mov.beneficiario_tipo?.substring(0, 3)}</span>
          <span style={{ color: '#ddd', fontSize: 12 }}>{mov.beneficiario}</span>
        </span>
      )
    }
    if (hasManual) {
      return <span style={{ color: '#ddd', fontSize: 12 }}>{mov.beneficiario}</span>
    }
    if (hasDetected) {
      return (
        <span style={{ color: '#555', fontSize: 11, fontStyle: 'italic' }}>
          {mov.concepto_detectado} <span style={{ color: '#2563EB', fontSize: 10 }}>+ asignar</span>
        </span>
      )
    }
    return <span style={{ color: '#444', fontSize: 11 }}>+ asignar</span>
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div onClick={() => setOpen(o => !o)} style={{ cursor: 'pointer', padding: '2px 0' }}>
        {renderDisplay()}
      </div>
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, zIndex: 100,
          background: '#111', border: '1px solid #333', borderRadius: 6,
          minWidth: 280, maxWidth: 360, marginTop: 4,
          boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
        }}>
          {/* Sugerencia automática */}
          {suggest && (
            <div
              onClick={() => { onAssign(suggest.id, suggest.tipo, suggest.nombre); setOpen(false); setQuery('') }}
              style={{
                padding: '8px 10px', cursor: 'pointer',
                background: 'rgba(87,255,154,0.06)',
                borderBottom: '1px solid #222',
              }}
            >
              <div style={{ fontSize: 10, color: '#10B981', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>
                ⚡ Sugerido — {suggest.razon}
              </div>
              <div style={{ fontSize: 12, color: '#fff' }}>
                <span style={{
                  fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, marginRight: 6,
                  background: (tipoColor[suggest.tipo] || '#555') + '22',
                  color: tipoColor[suggest.tipo] || '#555',
                  textTransform: 'uppercase' as const,
                }}>{suggest.tipo.substring(0, 3)}</span>
                {suggest.nombre}
              </div>
            </div>
          )}
          {/* Search */}
          <div style={{ padding: 8, borderBottom: '1px solid #222' }}>
            <input
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Buscar proveedor/cliente/empleado..."
              style={{
                width: '100%', padding: '5px 8px', fontSize: 11,
                background: '#0a0a0a', border: '1px solid #333', borderRadius: 4,
                color: '#fff', fontFamily: 'inherit', boxSizing: 'border-box',
              }}
            />
          </div>
          {/* Lista filtrada */}
          <div style={{ maxHeight: 200, overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div style={{ padding: 10, fontSize: 11, color: '#555', textAlign: 'center' as const }}>Sin coincidencias</div>
            ) : filtered.slice(0, 50).map(c => (
              <div
                key={`${c.tipo}-${c.id}`}
                onClick={() => { onAssign(c.id, c.tipo, c.nombre); setOpen(false); setQuery('') }}
                style={{
                  padding: '5px 10px', fontSize: 11, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: 6,
                  borderBottom: '1px solid #1a1a1a',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.04)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              >
                <span style={{
                  fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 3,
                  background: (tipoColor[c.tipo] || '#555') + '22',
                  color: tipoColor[c.tipo] || '#555',
                  textTransform: 'uppercase' as const,
                }}>{c.tipo.substring(0, 3)}</span>
                <span style={{ color: '#ddd', flex: 1 }}>{c.nombre}</span>
                {c.sub && <span style={{ color: '#555', fontSize: 10 }}>{c.sub}</span>}
              </div>
            ))}
          </div>
          {/* Manual + clear */}
          <div style={{ padding: 8, borderTop: '1px solid #222', display: 'flex', gap: 4 }}>
            <input
              value={manualText}
              onChange={e => setManualText(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && manualText.trim()) {
                  onAssign(null, 'manual', manualText.trim())
                  setManualText(''); setOpen(false); setQuery('')
                }
              }}
              placeholder="Texto manual..."
              style={{
                flex: 1, padding: '4px 6px', fontSize: 10,
                background: '#0a0a0a', border: '1px solid #333', borderRadius: 4,
                color: '#fff', fontFamily: 'inherit',
              }}
            />
            {(mov.beneficiario_id || mov.beneficiario) && (
              <button
                onClick={() => { onAssign(null, null, null); setOpen(false); setQuery('') }}
                style={{
                  padding: '3px 8px', fontSize: 10, cursor: 'pointer',
                  background: 'transparent', color: '#DC2626',
                  border: '1px solid #DC2626', borderRadius: 4, fontFamily: 'inherit',
                }}
              >Quitar</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const isMobile = useIsMobile()
  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: isMobile ? 1150 : 1000 }} onClick={onClose}>
      <div style={{ background: '#1a1a1a', border: isMobile ? 'none' : '1px solid #333', borderRadius: isMobile ? 0 : 16, padding: isMobile ? 'max(16px, env(safe-area-inset-top)) 16px 24px' : 24, boxSizing: 'border-box' as const, width: isMobile ? '100vw' : 'auto', minWidth: isMobile ? '100vw' : 500, maxWidth: isMobile ? '100vw' : 700, height: isMobile ? '100vh' : 'auto', maxHeight: isMobile ? '100vh' : '80vh', overflowY: 'auto' as const }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>{title}</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer' }}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 11, color: '#888', marginBottom: 4, fontWeight: 500 }}>{label}</div>
      {children}
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '8px 12px', background: '#111', border: '1px solid #333',
  borderRadius: 8, color: '#fff', fontSize: 13, fontFamily: 'inherit', outline: 'none',
  boxSizing: 'border-box' as const,
}
const selectStyle: React.CSSProperties = { ...inputStyle }

/* --------- Mock Data ------------------------------------------------------------------------------------------------------------------------------------------------------------ */


/* --------- Main Page ------------------------------------------------------------------------------------------------------------------------------------------------------------ */

export default function Contabilidad() {
  const isMobile = useIsMobile()
  const [activeTab, setActiveTab] = useState<Tab>('facturacion')
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [bankMovements, setBankMovements] = useState<BankMovement[]>([])
  const [projectNames, setProjectNames] = useState<string[]>([])

  // Load bank movements from Supabase (reutilizable para refrescar)
  // Paginado: Supabase/PostgREST limita a 1000 filas por request, así que hay que
  // traer todas las páginas o se pierden los movimientos más viejos (ej. enero).
  const loadBankMovements = async () => {
    const PAGE = 1000
    let from = 0
    let all: any[] = []
    while (true) {
      const { data, error } = await supabase.from('bank_movements').select('*').order('fecha', { ascending: false }).order('id', { ascending: true }).range(from, from + PAGE - 1)
      if (error || !data || data.length === 0) break
      all = all.concat(data)
      if (data.length < PAGE) break
      from += PAGE
    }
    {
      const data = all
      if (data && data.length > 0) {
        setBankMovements(data.map((m: any) => {
          // Aplicar clasificador granular (en memoria). Si nuestro clasificador
          // devuelve 'otro' pero el legacy tenía algo más específico, conservamos.
          const proyecto = m.proyecto || m.proyecto_codigo || ''
          const rawCat = classifyConcepto(m.concepto || '', m.tipo || 'cargo')
          const finalCat = refineNominaCategory(rawCat, !!proyecto)
          // NIVEL 1 (naturaleza): si el usuario la fijó a mano, se respeta; si no, el clasificador.
          const naturalezaAuto = granularToNaturaleza(finalCat !== 'otro' ? finalCat : (m.categoria || 'otro'))
          // Un cargo ligado a una OC lo categoriza la base (trigger tg_movimiento_oc:
          // pago a proveedor + tipo de gasto por especialidad). Las palabras del
          // concepto no deben pisar lo que ya dice la orden de compra.
          const porOC = !!m.purchase_order_id && (m.tipo || 'cargo') === 'cargo' && (m.categoria === 'pago_proveedor' || m.categoria === 'anticipo_proveedor')
          const categoria = (m.categoria_manual || porOC) ? (m.categoria || 'otro') : naturalezaAuto
          // NIVEL 2 (tipo de gasto): valor guardado gana; si no, autosugerido por el clasificador.
          const tipoGasto = m.tipo_gasto || granularToTipoGasto(finalCat) || ''
          return {
          id: m.id,
          fecha: m.fecha || '',
          concepto: m.concepto || '',
          referencia: m.referencia || '',
          monto: Number(m.monto) || 0,
          tipo: m.tipo || 'cargo',
          saldo: Number(m.saldo) || 0,
          categoria_sugerida: categoria,
          categoria_manual: m.categoria_manual || false,
          tipo_gasto: tipoGasto || undefined,
          proyecto_sugerido: m.proyecto || '',
          beneficiario: m.beneficiario || '',
          conciliado: m.conciliado || false,
          factura_match_id: m.factura_match_id || undefined,
          factura_match_info: m.factura_match_info || '',
          rfc_contraparte: m.rfc_contraparte || '',
          proyecto_codigo: m.proyecto_codigo || '',
          banco: m.banco || '',
          cuenta: m.cuenta || '',
          lead_id: m.lead_id || undefined,
          quotation_id: m.quotation_id || undefined,
          purchase_order_id: m.purchase_order_id || undefined,
          moneda: m.moneda || 'MXN',
          cuenta_destino_detectada: m.cuenta_destino_detectada || undefined,
          bnet_codigo_detectado: m.bnet_codigo_detectado || undefined,
          folio_detectado: m.folio_detectado || undefined,
          asignacion_auto: m.asignacion_auto || false,
          concepto_detectado: m.concepto_detectado || undefined,
          beneficiario_id: m.beneficiario_id || undefined,
          beneficiario_tipo: m.beneficiario_tipo || undefined,
          // Comentarios: SÍ se guardaban en bank_movements.observaciones, pero
          // este mapeo no los traía de vuelta, así que al recargar la caja salía
          // vacía y parecía que no se había guardado nada (22-oct-2026).
          observaciones: m.observaciones || undefined,
          texto_banco: m.texto_banco || undefined,
          saldo_posterior: m.saldo_posterior ?? undefined,
          proveedor: m.proveedor || undefined,
          cliente: m.cliente || undefined,
          uuid_factura: m.uuid_factura || undefined,
          folio_serie: m.folio_serie || undefined,
          uso_cfdi: m.uso_cfdi || undefined,
          confianza_autodetect: m.confianza_autodetect || undefined,
          }
        }))
      }
    }
  }
  useEffect(() => { loadBankMovements() }, [])

  // Load real project names from Supabase (para el dropdown de manual entry)
  useEffect(() => {
    supabase.from('projects').select('name').order('name').then(({ data }) => {
      if (data && data.length > 0) {
        setProjectNames(data.map((p: any) => p.name).filter(Boolean))
      }
    })
  }, [])

  // Load facturas from Supabase (sin conceptos para evitar payload enorme)
  // Conceptos se cargan bajo demanda al abrir el detalle
  useEffect(() => {
    const loadFacturas = async () => {
      // Paginar para traer todas las facturas (Supabase default = 1000)
      let all: any[] = []
      let from = 0
      const PAGE = 1000
      while (true) {
        const { data } = await supabase.from('facturas').select('*').order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, from + PAGE - 1)
        if (!data || data.length === 0) break
        all = all.concat(data)
        if (data.length < PAGE) break
        from += PAGE
      }
      if (all.length > 0) {
        // Deduplicar por uuid_fiscal: si hay duplicados, quedarse con el que tenga facturapi_id o mejor estado
        const seen = new Map<string, any>()
        for (const f of all) {
          const uuid = f.uuid_fiscal
          if (uuid && seen.has(uuid)) {
            const existing = seen.get(uuid)
            // Preferir el que tenga facturapi_id, o el de mejor estado
            const existingScore = (existing.facturapi_id ? 10 : 0) + (existing.estado === 'timbrada' || existing.status === 'timbrada' ? 5 : 0)
            const newScore = (f.facturapi_id ? 10 : 0) + (f.estado === 'timbrada' || f.status === 'timbrada' ? 5 : 0)
            if (newScore > existingScore) seen.set(uuid, f)
          } else {
            seen.set(uuid || f.id, f)
          }
        }
        const deduped = Array.from(seen.values()).filter((f: any) => !f.sandbox)
        setInvoices(deduped.map((f: any) => ({
          id: f.id,
          direccion: f.direccion || 'emitida',
          serie: f.serie || '',
          folio: f.folio || '',
          tipo_comprobante: f.tipo_comprobante || 'I',
          receptor_nombre: f.receptor_nombre || '',
          emisor_nombre: f.emisor_nombre || '',
          total: Number(f.total) || 0,
          estado: (f.estado && f.estado !== 'borrador' ? f.estado : f.status) || 'borrador',
          fecha_emision: f.fecha_emision ? (() => { const dt = new Date(f.fecha_emision); return isNaN(dt.getTime()) ? '' : `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}` })() : '',
          proyecto_nombre: f.proyecto_nombre || '',
          conciliada: f.conciliada || false,
          metodo_pago: f.metodo_pago || '',
          uuid: f.uuid_fiscal || '',
          subtotal: Number(f.subtotal) || 0,
          iva: Number(f.iva) || 0,
          moneda: f.moneda || 'MXN',
          forma_pago: f.forma_pago || '',
          emisor_rfc: f.emisor_rfc || '',
          emisor_regimen: f.emisor_regimen_fiscal || '',
          receptor_rfc: f.receptor_rfc || '',
          receptor_regimen: f.receptor_regimen_fiscal || '',
          receptor_uso_cfdi: f.receptor_uso_cfdi || '',
          receptor_cp: f.receptor_domicilio_fiscal || '',
          tipo_relacion: f.tipo_relacion || null,
          uuids_relacionados: f.uuids_relacionados || null,
          facturapi_id: f.facturapi_id || undefined,
          sandbox: f.sandbox ?? undefined,
          conceptos: [], // se cargan bajo demanda
        })))
      }
      // Cargar conceptos en segundo plano
      // range(0, 9999) NO trae 9999: el servidor corta en 1000 igual. Hay +7,000.
      const conceptos = await traerTodo(() => supabase.from('factura_conceptos').select('*')).catch(() => [] as any[])
      if (conceptos && conceptos.length > 0) {
        const byFactura: Record<string, Concepto[]> = {}
        conceptos.forEach((cp: any) => {
          const fid = cp.factura_id
          if (!byFactura[fid]) byFactura[fid] = []
          byFactura[fid].push({
            clave_prod_serv: cp.clave_prod_serv || '',
            cantidad: Number(cp.cantidad) || 0,
            clave_unidad: cp.clave_unidad || '',
            unidad: cp.unidad || '',
            descripcion: cp.descripcion || '',
            valor_unitario: Number(cp.valor_unitario) || 0,
            importe: Number(cp.importe) || 0,
          })
        })
        setInvoices(prev => prev.map(inv => ({ ...inv, conceptos: byFactura[inv.id] || [] })))
      }
    }
    loadFacturas()
  }, [])

  return (
    <div style={{ padding: isMobile ? '12px 16px' : '24px 28px', maxWidth: isMobile ? '100%' : 1200 }}>
      <SectionHeader
        title="Contabilidad"
        subtitle="Facturacion, conciliacion, cobranza y flujo de efectivo"
      />

      {/* Tab bar */}
      <div style={{
        display: 'flex', gap: 4, marginBottom: 24,
        borderBottom: '1px solid #222', paddingBottom: 0,
        overflowX: 'auto', flexWrap: 'nowrap',
      }}>
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = activeTab === key
          return (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '8px 14px', fontSize: 12, fontWeight: active ? 600 : 400,
                color: active ? '#10B981' : '#666',
                background: active ? 'rgba(87,255,154,0.08)' : 'transparent',
                border: 'none', borderBottom: active ? '2px solid #10B981' : '2px solid transparent',
                cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', flexShrink: 0,
                transition: 'all 0.12s', borderRadius: '8px 8px 0 0',
              }}
            >
              <Icon size={13} />
              {label}
            </button>
          )
        })}
      </div>

      {/* Tab content */}
      {activeTab === 'facturacion' && <TabFacturacion invoices={invoices} setInvoices={setInvoices} bankMovements={bankMovements} projectNames={projectNames} />}
      {activeTab === 'conciliacion' && <TabConciliacion bankMovements={bankMovements} setBankMovements={setBankMovements} invoices={invoices} projectNames={projectNames} reloadMovements={loadBankMovements} />}
      {activeTab === 'costos_obra' && <TabCostosObra bankMovements={bankMovements} setBankMovements={setBankMovements} />}
      {activeTab === 'supervision' && <TabSupervision invoices={invoices} bankMovements={bankMovements} />}
      {activeTab === 'efectivo' && <TabEfectivo />}
      {activeTab === 'cobranza' && <TabCobranza />}
      {activeTab === 'flujo' && <TabFlujo />}
      {activeTab === 'anticipos' && <TabAnticipos invoices={invoices} />}
      {activeTab === 'ppd' && <TabComplementosPPD />}
    </div>
  )
}

/* --------- Tab 1: Facturaci--n --------------------------------------------------------------------------------------------------------------------------------- */

function TabFacturacion({ invoices, setInvoices, bankMovements, projectNames }: { invoices: Invoice[]; setInvoices: (i: Invoice[]) => void; bankMovements: BankMovement[]; projectNames: string[] }) {
  const isMobile = useIsMobile()
  const [filter, setFilter] = useState<'todas' | 'emitidas' | 'recibidas'>('todas')
  const [search, setSearch] = useState('')
  const [monthOffset, setMonthOffset] = useState(0) // 0 = mes actual, -1 = mes pasado, +1 = siguiente
  const colFilters = useColumnFilters()
  // FacturAPI mode (Sesion B)
  const [facturapiMode, setFacturapiMode] = useState<'test' | 'live'>('test')
  const [facturapiConfig, setFacturapiConfig] = useState<{ hasLive: boolean; hasTest: boolean; defaultMode: 'test' | 'live' | null } | null>(null)
  const [facturapiPing, setFacturapiPing] = useState<{ ok: boolean; livemode: boolean; message: string } | null>(null)
  // Clientes desde Supabase (Sesion B)
  const [clientesDB, setClientesDB] = useState<any[]>([])
  // Estado de timbrado
  const [timbrando, setTimbrando] = useState(false)
  const [timbradoError, setTimbradoError] = useState<string | null>(null)
  // Modal de cancelacion
  const [cancelInvoice, setCancelInvoice] = useState<any | null>(null)
  const [cancelMotive, setCancelMotive] = useState<'01' | '02' | '03' | '04'>('02')
  const [cancelando, setCancelando] = useState(false)
  const [showNewForm, setShowNewForm] = useState(false)
  const [xmlProcessing, setXmlProcessing] = useState(false)
  const [xmlResult, setXmlResult] = useState<string | null>(null)
  const xmlInputRef = useRef<HTMLInputElement>(null)
  const [newConceptos, setNewConceptos] = useState<Concepto[]>([])
  const addConcepto = () => setNewConceptos([...newConceptos, { clave_prod_serv: '', cantidad: 1, clave_unidad: 'E48', unidad: 'Servicio', descripcion: '', valor_unitario: 0, importe: 0 }])
  const updateConcepto = (i: number, field: string, val: string | number) => {
    const updated = [...newConceptos]
    const cp = { ...updated[i], [field]: val } as Concepto
    if (field === 'cantidad' || field === 'valor_unitario') cp.importe = Math.round(cp.cantidad * cp.valor_unitario * 100) / 100
    updated[i] = cp
    setNewConceptos(updated)
  }
  const removeConcepto = (i: number) => setNewConceptos(newConceptos.filter((_, idx) => idx !== i))

  // FacturAPI: cargar config + ping al montar (Sesion B)
  const loadFacturapiPing = async (mode: 'test' | 'live') => {
    try {
      const r = await fetch('/api/facturapi?action=ping&mode=' + mode, { headers: await headersApi() })
      const data = await r.json()
      setFacturapiPing({ ok: !!data.ok, livemode: !!data.livemode, message: data.message || '' })
    } catch (e: any) {
      setFacturapiPing({ ok: false, livemode: false, message: 'Error: ' + (e.message || 'desconocido') })
    }
  }
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const r = await fetch('/api/facturapi?action=get_config', { headers: await headersApi() })
        const cfg = await r.json()
        if (cancelled) return
        setFacturapiConfig(cfg)
        const initialMode: 'test' | 'live' = cfg.hasTest ? 'test' : (cfg.hasLive ? 'live' : 'test')
        setFacturapiMode(initialMode)
        loadFacturapiPing(initialMode)
      } catch (e) {
        if (!cancelled) setFacturapiConfig({ hasLive: false, hasTest: false, defaultMode: null })
      }
      // Cargar clientes desde Supabase
      try {
        const { data: cls } = await supabase.from('clientes').select('*').eq('activo', true).order('razon_social')
        if (!cancelled && cls) setClientesDB(cls)
      } catch (e) {
        // Ignorar - el modal usara mock como fallback
      }
    })()
    return () => { cancelled = true }
  }, [])
  // Cuando cambia el modo, re-pinguear
  const switchFacturapiMode = (newMode: 'test' | 'live') => {
    setFacturapiMode(newMode)
    setFacturapiPing(null)
    loadFacturapiPing(newMode)
  }
  const conceptosSubtotal = newConceptos.reduce((s, cp) => s + cp.importe, 0)
  const conceptosIva = Math.round(conceptosSubtotal * 0.16 * 100) / 100
  const conceptosTotal = conceptosSubtotal + conceptosIva
  const [selectedInv, setSelectedInv] = useState<Invoice | null>(null)
  const [newInv, setNewInv] = useState({ direccion: 'emitida' as InvoiceDirection, serie: 'FAC', folio: '', tipo_comprobante: 'I' as CfdiType, receptor_nombre: '', emisor_nombre: 'OMM Technologies SA de CV', cliente_id: '', rfc_receptor: '', regimen_receptor: '', cp_receptor: '', uso_cfdi: '', total: '', fecha_emision: new Date().toISOString().split('T')[0], proyecto_nombre: '', metodo_pago: 'PUE' })

  const handleXml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    setXmlProcessing(true)
    try {
      const text = await file.text()
      const parser = new DOMParser()
      const xml = parser.parseFromString(text, 'text/xml')
      const ns = 'http://www.sat.gob.mx/cfd/4'
      const tfdNs = 'http://www.sat.gob.mx/TimbreFiscalDigital'
      const comp = xml.getElementsByTagNameNS(ns, 'Comprobante')[0] || xml.documentElement
      const emisor = xml.getElementsByTagNameNS(ns, 'Emisor')[0]
      const receptor = xml.getElementsByTagNameNS(ns, 'Receptor')[0]
      const timbre = xml.getElementsByTagNameNS(tfdNs, 'TimbreFiscalDigital')[0]
      const conceptosNodes = xml.getElementsByTagNameNS(ns, 'Concepto')
      const conceptos: any[] = []
      for (let i = 0; i < conceptosNodes.length; i++) {
        const cn = conceptosNodes[i]
        conceptos.push({
          clave_prod_serv: cn.getAttribute('ClaveProdServ') || '',
          cantidad: parseFloat(cn.getAttribute('Cantidad') || '0'),
          clave_unidad: cn.getAttribute('ClaveUnidad') || '',
          unidad: cn.getAttribute('Unidad') || '',
          descripcion: cn.getAttribute('Descripcion') || '',
          valor_unitario: parseFloat(cn.getAttribute('ValorUnitario') || '0'),
          importe: parseFloat(cn.getAttribute('Importe') || '0'),
        })
      }
      const parsed = {
        uuid: timbre?.getAttribute('UUID') || '',
        serie: comp.getAttribute('Serie') || '',
        folio: comp.getAttribute('Folio') || '',
        fecha: (comp.getAttribute('Fecha') || '').substring(0, 10),
        tipo_comprobante: comp.getAttribute('TipoDeComprobante') || 'I',
        subtotal: parseFloat(comp.getAttribute('SubTotal') || '0'),
        total: parseFloat(comp.getAttribute('Total') || '0'),
        moneda: comp.getAttribute('Moneda') || 'MXN',
        forma_pago: comp.getAttribute('FormaPago') || '',
        metodo_pago: comp.getAttribute('MetodoPago') || '',
        emisor_rfc: emisor?.getAttribute('Rfc') || '',
        emisor_nombre: emisor?.getAttribute('Nombre') || '',
        emisor_regimen: emisor?.getAttribute('RegimenFiscal') || '',
        receptor_rfc: receptor?.getAttribute('Rfc') || '',
        receptor_nombre: receptor?.getAttribute('Nombre') || '',
        receptor_regimen: receptor?.getAttribute('RegimenFiscalReceptor') || '',
        receptor_uso_cfdi: receptor?.getAttribute('UsoCFDI') || '',
        receptor_cp: receptor?.getAttribute('DomicilioFiscalReceptor') || '',
        conceptos,
      }
      const iva = parsed.total - parsed.subtotal
      setXmlResult(JSON.stringify({...parsed, iva: Math.round(iva*100)/100}, null, 2))
      const newInvoice: Invoice = {
        id: String(Date.now()),
        direccion: parsed.emisor_rfc.includes('OMM') || parsed.emisor_nombre.includes('OMM') ? 'emitida' : 'recibida',
        serie: parsed.serie, folio: parsed.folio,
        tipo_comprobante: (parsed.tipo_comprobante || 'I') as CfdiType,
        receptor_nombre: parsed.receptor_nombre,
        emisor_nombre: parsed.emisor_nombre,
        total: parsed.total,
        estado: 'timbrada',
        fecha_emision: parsed.fecha,
        proyecto_nombre: '',
        conciliada: false,
        metodo_pago: parsed.metodo_pago,
        uuid: parsed.uuid,
        subtotal: parsed.subtotal,
        iva: Math.round((parsed.total - parsed.subtotal) * 100) / 100,
        moneda: parsed.moneda,
        forma_pago: parsed.forma_pago,
        emisor_rfc: parsed.emisor_rfc,
        emisor_regimen: parsed.emisor_regimen,
        receptor_rfc: parsed.receptor_rfc,
        receptor_regimen: parsed.receptor_regimen,
        receptor_uso_cfdi: parsed.receptor_uso_cfdi,
        receptor_cp: parsed.receptor_cp,
        conceptos: parsed.conceptos,
      }
      // Save to Supabase
      const { data: savedFact } = await supabase.from('facturas').insert({
        direccion: newInvoice.direccion,
        uuid_fiscal: parsed.uuid || null,
        serie: newInvoice.serie,
        folio: newInvoice.folio,
        tipo_comprobante: newInvoice.tipo_comprobante,
        receptor_nombre: newInvoice.receptor_nombre,
        emisor_nombre: newInvoice.emisor_nombre,
        total: newInvoice.total,
        subtotal: parsed.subtotal,
        iva: Math.round((parsed.total - parsed.subtotal) * 100) / 100,
        estado: 'timbrada',
        fecha_emision: newInvoice.fecha_emision,
        metodo_pago: newInvoice.metodo_pago,
        forma_pago: parsed.forma_pago,
        moneda: parsed.moneda,
        emisor_rfc: parsed.emisor_rfc,
        emisor_regimen_fiscal: parsed.emisor_regimen,
        receptor_rfc: parsed.receptor_rfc,
        receptor_regimen_fiscal: parsed.receptor_regimen,
        receptor_uso_cfdi: parsed.receptor_uso_cfdi,
        receptor_domicilio_fiscal: parsed.receptor_cp,
      }).select().single()
      // Save conceptos
      if (savedFact && parsed.conceptos.length > 0) {
        await supabase.from('factura_conceptos').insert(
          parsed.conceptos.map((cp: any) => ({
            factura_id: savedFact.id,
            clave_prod_serv: cp.clave_prod_serv,
            cantidad: cp.cantidad,
            clave_unidad: cp.clave_unidad,
            unidad: cp.unidad,
            descripcion: cp.descripcion,
            valor_unitario: cp.valor_unitario,
            importe: cp.importe,
          }))
        )
      }
      setInvoices([{...newInvoice, id: savedFact?.id || newInvoice.id}, ...invoices])
    } catch (err) {
      setXmlResult('Error al parsear XML: ' + (err as Error).message)
    }
    setXmlProcessing(false)
    if (xmlInputRef.current) xmlInputRef.current.value = ''
  }

  const handleNew = async () => {
    setTimbradoError(null)
    // Validaciones previas al timbrado
    if (!newInv.rfc_receptor) { setTimbradoError('Debes seleccionar un cliente con RFC fiscal'); return }
    if (!newInv.regimen_receptor) { setTimbradoError('Cliente sin regimen fiscal — actualiza en Clientes'); return }
    if (!newInv.cp_receptor) { setTimbradoError('Cliente sin codigo postal — actualiza en Clientes'); return }
    if (!newInv.uso_cfdi) { setTimbradoError('Cliente sin uso CFDI — actualiza en Clientes'); return }
    if (newConceptos.length === 0) { setTimbradoError('Agrega al menos un concepto a la factura'); return }
    if (newConceptos.some(cp => !cp.clave_prod_serv || !cp.descripcion || cp.cantidad <= 0 || cp.valor_unitario <= 0)) {
      setTimbradoError('Todos los conceptos requieren clave SAT, descripcion, cantidad y precio')
      return
    }

    setTimbrando(true)
    const finalTotal = conceptosTotal
    const finalSubtotal = conceptosSubtotal
    const finalIva = conceptosIva
    const livemodeFlag = facturapiMode === 'live'
    const sandboxFlag = !livemodeFlag

    // Step 1: Insert a Supabase como borrador (con todos los datos fiscales)
    const { data: saved, error: insertErr } = await supabase.from('facturas').insert({
      direccion: newInv.direccion,
      serie: newInv.serie || 'F',
      folio: newInv.folio,
      tipo_comprobante: newInv.tipo_comprobante,
      emisor_rfc: 'OTE210910PW5',
      emisor_nombre: 'OMM Technologies SA de CV',
      emisor_regimen_fiscal: '601',
      receptor_rfc: newInv.rfc_receptor,
      receptor_nombre: newInv.receptor_nombre,
      receptor_regimen_fiscal: newInv.regimen_receptor,
      receptor_codigo_postal: newInv.cp_receptor,
      receptor_uso_cfdi: newInv.uso_cfdi,
      total: finalTotal,
      subtotal: finalSubtotal,
      iva: finalIva,
      estado: 'borrador',
      status: 'borrador',
      sandbox: sandboxFlag,
      fecha_emision: newInv.fecha_emision,
      metodo_pago: newInv.metodo_pago,
      forma_pago: '03',
      moneda: 'MXN',
      cliente_id: newInv.cliente_id || null,
    }).select().single()

    if (insertErr || !saved) {
      setTimbradoError('Error guardando borrador: ' + (insertErr?.message || 'desconocido'))
      setTimbrando(false)
      return
    }

    // Insert conceptos
    if (newConceptos.length > 0) {
      await supabase.from('factura_conceptos').insert(
        newConceptos.map(cp => ({ factura_id: saved.id, clave_prod_serv: cp.clave_prod_serv, cantidad: cp.cantidad, clave_unidad: cp.clave_unidad, unidad: cp.unidad, descripcion: cp.descripcion, valor_unitario: cp.valor_unitario, importe: cp.importe }))
      )
    }

    // Step 2: Construir payload de FacturAPI y timbrar
    const payload = {
      customer: {
        legal_name: newInv.receptor_nombre,
        tax_id: newInv.rfc_receptor,
        tax_system: newInv.regimen_receptor,
        address: { zip: newInv.cp_receptor },
      },
      items: newConceptos.map(cp => ({
        quantity: cp.cantidad,
        product: {
          description: cp.descripcion,
          product_key: cp.clave_prod_serv,
          price: cp.valor_unitario,
          unit_key: cp.clave_unidad || 'E48',
          unit_name: cp.unidad || 'Servicio',
          taxes: [{ type: 'IVA', rate: 0.16 }],
        },
      })),
      payment_form: '03',
      payment_method: newInv.metodo_pago || 'PUE',
      use: newInv.uso_cfdi,
      type: newInv.tipo_comprobante,
      currency: 'MXN',
    }

    try {
      const r = await fetch('/api/facturapi?action=create_invoice&mode=' + facturapiMode, {
        method: 'POST',
        headers: await headersApi({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ payload }),
      })
      const result = await r.json()

      if (r.ok && result.id && result.uuid) {
        // Timbrado exitoso - update fila
        await supabase.from('facturas').update({
          facturapi_id: result.id,
          uuid_fiscal: result.uuid,
          fecha_timbrado: result.date || new Date().toISOString(),
          serie: result.series || newInv.serie || 'F',
          folio: result.folio_number?.toString() || newInv.folio,
          xml_url: '/api/facturapi?action=download_xml&mode=' + facturapiMode + '&id=' + result.id,
          pdf_url: '/api/facturapi?action=download_pdf&mode=' + facturapiMode + '&id=' + result.id,
          estado: 'timbrada',
          status: 'timbrada',
          facturapi_status: result.status || 'valid',
        }).eq('id', saved.id)

        // Actualizar state local
        setInvoices([
          { id: saved.id, ...newInv, total: finalTotal, subtotal: finalSubtotal, iva: finalIva, estado: 'timbrada', uuid: result.uuid, facturapi_id: result.id, sandbox: sandboxFlag, conciliada: false, conceptos: newConceptos } as any,
          ...invoices,
        ])
        setNewConceptos([])
        setShowNewForm(false)
        setTimbrando(false)
      } else {
        // Error de timbrado - update fila con error
        const errMsg = result.message || result.error || JSON.stringify(result).slice(0, 200)
        await supabase.from('facturas').update({
          estado: 'error',
          status: 'error',
          error_mensaje: errMsg,
        }).eq('id', saved.id)
        setTimbradoError('FacturAPI rechazo el timbrado: ' + errMsg)
        setTimbrando(false)
      }
    } catch (e: any) {
      await supabase.from('facturas').update({
        estado: 'error',
        status: 'error',
        error_mensaje: e.message || 'Network error',
      }).eq('id', saved.id)
      setTimbradoError('Error de red al timbrar: ' + (e.message || 'desconocido'))
      setTimbrando(false)
    }
  }

  // Cancelar factura (Sesion B Fase 5)
  const handleCancel = async () => {
    if (!cancelInvoice) return
    setCancelando(true)
    // El mode hereda del flag sandbox de la factura, NO del toggle
    const facturaMode: 'test' | 'live' = cancelInvoice.sandbox ? 'test' : 'live'
    try {
      const r = await fetch('/api/facturapi?action=cancel_invoice&mode=' + facturaMode, {
        method: 'POST',
        headers: await headersApi({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: cancelInvoice.facturapi_id, motive: cancelMotive }),
      })
      const result = await r.json()
      if (r.ok && (result.status === 'canceled' || result.id)) {
        await supabase.from('facturas').update({
          estado: 'cancelada',
          status: 'cancelada',
          fecha_cancelacion: new Date().toISOString(),
          motivo_cancelacion: cancelMotive,
          facturapi_status: result.status || 'canceled',
        }).eq('id', cancelInvoice.id)
        setInvoices(invoices.map(inv => inv.id === cancelInvoice.id ? { ...inv, estado: 'cancelada' } as any : inv))
        setCancelInvoice(null)
      } else {
        alert('Error cancelando: ' + (result.message || result.error || JSON.stringify(result).slice(0, 200)))
      }
    } catch (e: any) {
      alert('Error de red: ' + (e.message || 'desconocido'))
    } finally {
      setCancelando(false)
    }
  }

  // Mes seleccionado por navegación
  const now = new Date()
  const monthDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
  const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1)
  const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0, 23, 59, 59, 999)
  const monthLabel = monthDate.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' })
  const monthLabelCapitalized = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)

  // Filtra por si una fecha cae en el mes seleccionado
  const inSelectedMonth = (fechaStr: string | undefined) => {
    if (!fechaStr) return false
    // Forzar interpretación local: "2026-04-01" → "2026-04-01T00:00:00" (evita UTC shift)
    const s = fechaStr.length === 10 ? fechaStr + 'T00:00:00' : fechaStr.includes('T') ? fechaStr : fechaStr + 'T00:00:00'
    const d = new Date(s)
    if (isNaN(d.getTime())) return false
    return d >= monthStart && d <= monthEnd
  }

  // Facturas y movimientos del mes seleccionado
  const monthInvoices = invoices.filter(inv => inSelectedMonth(inv.fecha_emision))
  const monthMovements = bankMovements.filter(m => inSelectedMonth(m.fecha))

  // KPIs del mes (separados por moneda MXN / USD)
  // Nómina se emite pero contablemente es egreso, así que va con "recibidas" para KPIs
  const isEgresoContable = (i: Invoice) => i.direccion === 'recibida' || i.tipo_comprobante === 'N'
  const monthEmitidas = monthInvoices.filter(i => i.direccion === 'emitida' && i.tipo_comprobante !== 'N')
  const monthRecibidas = monthInvoices.filter(i => isEgresoContable(i))
  const isMxn = (i: any) => (i.moneda || 'MXN') === 'MXN'
  const isUsd = (i: any) => (i.moneda || 'MXN') === 'USD'
  const totalFacturadoMxn = monthEmitidas.filter(isMxn).reduce((s, i) => s + (i.total || 0), 0)
  const totalFacturadoUsd = monthEmitidas.filter(isUsd).reduce((s, i) => s + (i.total || 0), 0)
  const totalRecibidoMxn = monthRecibidas.filter(isMxn).reduce((s, i) => s + (i.total || 0), 0)
  const totalRecibidoUsd = monthRecibidas.filter(isUsd).reduce((s, i) => s + (i.total || 0), 0)

  // IVA por pagar = IVA cobrado (emitidas conciliadas) - IVA pagado (recibidas conciliadas)
  // Solo cuenta facturas conciliadas porque el IVA se causa con el flujo de efectivo.
  const ivaCobradoMxn = monthEmitidas.filter(i => i.conciliada && isMxn(i)).reduce((s, i) => s + (i.iva || 0), 0)
  const ivaPagadoMxn = monthRecibidas.filter(i => i.conciliada && isMxn(i)).reduce((s, i) => s + (i.iva || 0), 0)
  const ivaPorPagarMxn = ivaCobradoMxn - ivaPagadoMxn
  const ivaCobradoUsd = monthEmitidas.filter(i => i.conciliada && isUsd(i)).reduce((s, i) => s + (i.iva || 0), 0)
  const ivaPagadoUsd = monthRecibidas.filter(i => i.conciliada && isUsd(i)).reduce((s, i) => s + (i.iva || 0), 0)
  const ivaPorPagarUsd = ivaCobradoUsd - ivaPagadoUsd

  // Ingresos sin factura: abonos del mes categorizados como cobro_cliente (o sin categoría clara)
  // que NO tienen factura_match_id asociado.
  const movimientosSinFactura = monthMovements.filter(m =>
    m.tipo === 'abono' &&
    (m.categoria_sugerida === 'cobro_cliente' || !m.categoria_sugerida || m.categoria_sugerida === 'otro') &&
    !m.factura_match_id
  )
  const ingresosSinFactura = movimientosSinFactura.reduce((s, m) => s + (m.monto || 0), 0)

  // Filtros aplicados a las facturas del mes: dirección + búsqueda
  const searchLower = search.trim().toLowerCase()
  // Helper para obtener valor de columna para filtrado
  const getInvColValue = (inv: Invoice, col: string): string => {
    switch (col) {
      case 'dir': return inv.direccion === 'emitida' ? (inv.tipo_comprobante === 'N' ? 'Nómina' : 'Emitida') : 'Recibida'
      case 'tipo': return CFDI_TYPE_LABELS[inv.tipo_comprobante] || inv.tipo_comprobante
      case 'moneda': return inv.moneda || 'MXN'
      case 'cliente': return inv.direccion === 'emitida' ? (inv.receptor_nombre || '') : (inv.emisor_nombre || '')
      case 'uso_cfdi': return inv.receptor_uso_cfdi || ''
      case 'proyecto': return inv.proyecto_nombre || ''
      case 'estado': return INVOICE_STATUS_CONFIG[inv.estado]?.label || inv.estado
      default: return ''
    }
  }

  const filtered = colFilters.applyFilters(
    monthInvoices
      .filter(i =>
        filter === 'todas' ? true : filter === 'emitidas' ? i.direccion === 'emitida' : i.direccion === 'recibida'
      )
      .filter(i => {
        if (!searchLower) return true
        const haystack = [
          i.serie, i.folio, i.receptor_nombre, i.emisor_nombre,
          i.emisor_rfc, i.receptor_rfc, i.proyecto_nombre, i.uuid,
          i.receptor_uso_cfdi, i.metodo_pago,
        ].filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(searchLower)
      })
      // Más nuevas primero
      .sort((a, b) => (b.fecha_emision || '').localeCompare(a.fecha_emision || '')),
    getInvColValue
  )

  // Valores para los filtros de columna (basados en las facturas del mes, pre-filtrado de columna)
  const preFilteredInvoices = monthInvoices
    .filter(i => filter === 'todas' ? true : filter === 'emitidas' ? i.direccion === 'emitida' : i.direccion === 'recibida')
    .filter(i => { if (!searchLower) return true; const h = [i.serie,i.folio,i.receptor_nombre,i.emisor_nombre,i.emisor_rfc,i.receptor_rfc,i.proyecto_nombre].filter(Boolean).join(' ').toLowerCase(); return h.includes(searchLower) })

  return (
    <div>
      {/* FacturAPI mode banner (Sesion B) */}
      {facturapiConfig && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, padding: '10px 14px', borderRadius: 10, background: facturapiMode === 'live' ? 'rgba(239,68,68,0.1)' : 'rgba(251,191,36,0.08)', border: '1px solid ' + (facturapiMode === 'live' ? 'rgba(239,68,68,0.4)' : 'rgba(251,191,36,0.3)') }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 16 }}>{facturapiMode === 'live' ? '⚠️' : '🧪'}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: facturapiMode === 'live' ? '#fca5a5' : '#fcd34d', letterSpacing: '0.5px' }}>
                FacturAPI: {facturapiMode === 'live' ? 'MODO LIVE (timbra CFDIs reales)' : 'MODO TEST (no timbra)'}
              </span>
            </div>
            {facturapiPing && (
              <span style={{ fontSize: 11, color: facturapiPing.ok ? '#86efac' : '#fca5a5' }}>
                {facturapiPing.ok ? '✓ ' + facturapiPing.message : '✗ ' + facturapiPing.message}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 4, background: '#0a0a0a', borderRadius: 6, padding: 3, border: '1px solid #2a2a2a' }}>
            <button
              onClick={() => switchFacturapiMode('test')}
              disabled={!facturapiConfig.hasTest}
              style={{
                padding: '5px 12px',
                fontSize: 11,
                fontWeight: 700,
                background: facturapiMode === 'test' ? 'rgba(251,191,36,0.2)' : 'transparent',
                border: 'none',
                borderRadius: 4,
                color: facturapiMode === 'test' ? '#fcd34d' : '#666',
                cursor: facturapiConfig.hasTest ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit',
              }}
            >TEST</button>
            <button
              onClick={() => {
                if (window.confirm('Cambiar a modo LIVE? Las facturas que crees se TIMBRARAN realmente con efectos fiscales.')) {
                  switchFacturapiMode('live')
                }
              }}
              disabled={!facturapiConfig.hasLive}
              style={{
                padding: '5px 12px',
                fontSize: 11,
                fontWeight: 700,
                background: facturapiMode === 'live' ? 'rgba(239,68,68,0.2)' : 'transparent',
                border: 'none',
                borderRadius: 4,
                color: facturapiMode === 'live' ? '#fca5a5' : '#666',
                cursor: facturapiConfig.hasLive ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit',
              }}
            >LIVE</button>
          </div>
        </div>
      )}

      {/* Month navigation */}
      <NavegadorMes etiqueta={monthLabelCapitalized} offset={monthOffset} onCambiar={setMonthOffset} resumen={<>{monthInvoices.length} factura{monthInvoices.length !== 1 ? 's' : ''} · {monthMovements.length} movimiento{monthMovements.length !== 1 ? 's' : ''} bancario{monthMovements.length !== 1 ? 's' : ''}</>} />

      {/* KPIs - Fila MXN */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 12, marginBottom: 12 }}>
        <KpiCard label="Total Facturado MXN" value={F(totalFacturadoMxn) + ' MXN'} color="#2563EB" icon={<DollarSign size={16} />} />
        <KpiCard label="Total Recibido MXN" value={F(totalRecibidoMxn) + ' MXN'} color="#D97706" icon={<DollarSign size={16} />} />
        <KpiCard
          label="IVA por pagar MXN"
          value={F(ivaPorPagarMxn) + ' MXN'}
          color={ivaPorPagarMxn >= 0 ? '#DC2626' : '#10B981'}
          icon={<ShieldCheck size={16} />}
        />
        <KpiCard
          label="Ingresos sin factura"
          value={F(ingresosSinFactura) + ' MXN'}
          color={ingresosSinFactura > 0 ? '#D97706' : '#10B981'}
          icon={<AlertTriangle size={16} />}
        />
      </div>
      {/* KPIs - Fila USD */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 12, marginBottom: 20 }}>
        <KpiCard label="Total Facturado USD" value={F(totalFacturadoUsd) + ' USD'} color="#10B981" icon={<DollarSign size={16} />} />
        <KpiCard label="Total Recibido USD" value={F(totalRecibidoUsd) + ' USD'} color="#10B981" icon={<DollarSign size={16} />} />
        <KpiCard
          label="IVA por pagar USD"
          value={F(ivaPorPagarUsd) + ' USD'}
          color={ivaPorPagarUsd >= 0 ? '#DC2626' : '#10B981'}
          icon={<ShieldCheck size={16} />}
        />
        <KpiCard
          label="(Solo MXN aplica)"
          value="—"
          color="#444"
          icon={<AlertTriangle size={16} />}
        />
      </div>

      {/* Toolbar: filtros + busqueda + acciones */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['todas', 'emitidas', 'recibidas'] as const).map(f => (
            <Btn key={f} size="sm" variant={filter === f ? 'primary' : 'default'} onClick={() => setFilter(f)}>
              {f === 'todas' ? 'Todas' : f === 'emitidas' ? 'Emitidas' : 'Recibidas'}
            </Btn>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 260px', maxWidth: 400, minWidth: 200 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={12} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#555' }} />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar folio, cliente, RFC, proyecto, UUID..."
              style={{
                width: '100%', padding: '7px 10px 7px 30px', fontSize: 12,
                background: '#0a0a0a', border: '1px solid #333', borderRadius: 8,
                color: '#fff', fontFamily: 'inherit',
              }}
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#555', cursor: 'pointer', padding: 0, display: 'flex' }}
              ><X size={12} /></button>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn size="sm" variant="default" onClick={() => xmlInputRef.current?.click()}>{xmlProcessing ? 'Procesando...' : <><Upload size={12} /> Subir XML</>}</Btn>
          <Btn size="sm" variant="primary" onClick={() => setShowNewForm(true)}><Plus size={12} /> Nueva factura</Btn>
        </div>
      </div>

      {/* Tabla con scroll */}
      <div style={{ maxHeight: 'calc(100vh - 360px)', minHeight: 300, overflowY: 'auto', border: '1px solid #222', borderRadius: 10, background: '#0d0d0d' }}>
        <Table>
          <thead style={{ position: 'sticky', top: 0, background: '#141414', zIndex: 10 }}>
            <tr>
              <Th>Folio</Th>
              <ThFilter label="Dir." values={preFilteredInvoices.map(i => getInvColValue(i, 'dir'))} activeFilters={colFilters.getFilter('dir')} onFilterChange={s => colFilters.setFilter('dir', s)} />
              <ThFilter label="Tipo" values={preFilteredInvoices.map(i => getInvColValue(i, 'tipo'))} activeFilters={colFilters.getFilter('tipo')} onFilterChange={s => colFilters.setFilter('tipo', s)} />
              <ThFilter label="Mon." values={preFilteredInvoices.map(i => getInvColValue(i, 'moneda'))} activeFilters={colFilters.getFilter('moneda')} onFilterChange={s => colFilters.setFilter('moneda', s)} />
              <ThFilter label="Cliente / Proveedor" values={preFilteredInvoices.map(i => getInvColValue(i, 'cliente'))} activeFilters={colFilters.getFilter('cliente')} onFilterChange={s => colFilters.setFilter('cliente', s)} />
              <ThFilter label="Uso CFDI" values={preFilteredInvoices.map(i => getInvColValue(i, 'uso_cfdi'))} activeFilters={colFilters.getFilter('uso_cfdi')} onFilterChange={s => colFilters.setFilter('uso_cfdi', s)} />
              <ThFilter label="Proyecto" values={preFilteredInvoices.map(i => getInvColValue(i, 'proyecto'))} activeFilters={colFilters.getFilter('proyecto')} onFilterChange={s => colFilters.setFilter('proyecto', s)} />
              <Th right>Ingreso</Th>
              <Th right>Egreso</Th>
              <ThFilter label="Estado" values={preFilteredInvoices.map(i => getInvColValue(i, 'estado'))} activeFilters={colFilters.getFilter('estado')} onFilterChange={s => colFilters.setFilter('estado', s)} />
              <Th>Fecha</Th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><Td colSpan={11} muted>
                {monthInvoices.length === 0
                  ? `Sin facturas en ${monthLabelCapitalized}`
                  : 'Sin resultados para los filtros aplicados'}
              </Td></tr>
            )}
            {filtered.map(inv => {
              const cfg = INVOICE_STATUS_CONFIG[inv.estado]
              // Nómina se emite pero es egreso contable
              const isIngreso = inv.direccion === 'emitida' && inv.tipo_comprobante !== 'N'
              return (
                <tr key={inv.id} style={{cursor:'pointer'}} onClick={() => setSelectedInv(inv)}>
                  <Td>
                    <span style={{ fontWeight: 600, color: '#fff' }}>
                      {inv.serie ? `${inv.serie}-${inv.folio}` : inv.folio}
                    </span>
                  </Td>
                  <Td>
                    {(() => {
                      const isEmitida = inv.direccion === 'emitida'
                      const isNom = inv.tipo_comprobante === 'N'
                      return (
                        <span style={{
                          fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4,
                          background: isNom ? '#7C3AED22' : isEmitida ? '#2563EB22' : '#D9770622',
                          color: isNom ? '#7C3AED' : isEmitida ? '#2563EB' : '#D97706',
                        }}>
                          {isEmitida ? 'EMI' : 'REC'}
                        </span>
                      )
                    })()}
                  </Td>
                  <Td muted>{CFDI_TYPE_LABELS[inv.tipo_comprobante]}</Td>
                  <Td>
                    <span style={{
                      fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
                      background: (inv.moneda || 'MXN') === 'USD' ? '#10B98122' : '#2563EB22',
                      color: (inv.moneda || 'MXN') === 'USD' ? '#10B981' : '#2563EB',
                      fontFamily: 'monospace',
                    }}>{inv.moneda || 'MXN'}</span>
                  </Td>
                  <Td>
                    <span style={{ color: '#ccc' }}>
                      {inv.direccion === 'emitida' ? inv.receptor_nombre : inv.emisor_nombre}
                    </span>
                  </Td>
                  <Td>
                    {inv.receptor_uso_cfdi ? (
                      <span style={{
                        fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4,
                        background: '#1a1a1a', border: '1px solid #333',
                        color: '#aaa', fontFamily: 'monospace',
                      }}>{inv.receptor_uso_cfdi}</span>
                    ) : <span style={{ color: '#444' }}>—</span>}
                  </Td>
                  <Td muted>{inv.proyecto_nombre || '—'}</Td>
                  <Td right>
                    {isIngreso
                      ? <span style={{ color: '#10B981', fontWeight: 600 }}>{F(inv.total)}</span>
                      : <span style={{ color: '#444' }}>—</span>}
                  </Td>
                  <Td right>
                    {!isIngreso
                      ? <span style={{ color: '#DC2626', fontWeight: 600 }}>{F(inv.total)}</span>
                      : <span style={{ color: '#444' }}>—</span>}
                  </Td>
                  <Td><Badge label={cfg.label} color={cfg.color} /></Td>
                  <Td muted>{formatDate(inv.fecha_emision)}</Td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      </div>

      <input type="file" ref={xmlInputRef} accept=".xml" style={{ display: 'none' }} onChange={handleXml} />

      {showNewForm && (
        <Modal title="Nueva Factura" onClose={() => setShowNewForm(false)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Cliente *">
              <select style={selectStyle} onChange={e => {
                const list = clientesDB.length > 0 ? clientesDB : MOCK_CLIENTES
                const cl: any = list.find((c: any) => c.id === e.target.value)
                if (cl) setNewInv({...newInv, receptor_nombre: cl.razon_social, emisor_nombre: 'OMM Technologies SA de CV', cliente_id: cl.id, rfc_receptor: cl.rfc, regimen_receptor: cl.regimen_fiscal_clave, cp_receptor: cl.codigo_postal, uso_cfdi: cl.uso_cfdi_clave})
              }}>
                <option value="">-- Seleccionar cliente --</option>
                {(clientesDB.length > 0 ? clientesDB : MOCK_CLIENTES.filter((cl: any) => cl.activo)).map((cl: any) => <option key={cl.id} value={cl.id}>{cl.rfc} - {cl.razon_social}</option>)}
              </select>
            </Field>
            {newInv.receptor_nombre && (
              <div style={{ background: '#0a0a0a', border: '1px solid #222', borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>
                <div style={{ fontSize: 11, color: '#10B981', fontWeight: 600, marginBottom: 6 }}>Datos fiscales del cliente (solo lectura)</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 16px', fontSize: 11 }}>
                  <div><span style={{color:'#555'}}>RFC:</span> <span style={{color:'#fff', fontFamily:'monospace'}}>{newInv.rfc_receptor}</span></div>
                  <div><span style={{color:'#555'}}>Regimen:</span> <span style={{color:'#ccc'}}>{newInv.regimen_receptor}</span></div>
                  <div style={{gridColumn:'1/-1'}}><span style={{color:'#555'}}>Razon Social:</span> <span style={{color:'#fff'}}>{newInv.receptor_nombre}</span></div>
                  <div><span style={{color:'#555'}}>C.P.:</span> <span style={{color:'#ccc'}}>{newInv.cp_receptor}</span></div>
                  <div><span style={{color:'#555'}}>Uso CFDI:</span> <span style={{color:'#ccc'}}>{newInv.uso_cfdi}</span></div>
                </div>
                <div style={{ fontSize: 10, color: '#444', marginTop: 6 }}>Para modificar datos fiscales, ve a Clientes</div>
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Direccion">
              <select style={selectStyle} value={newInv.direccion} onChange={e => setNewInv({...newInv, direccion: e.target.value as InvoiceDirection})}><option value="emitida">Emitida</option><option value="recibida">Recibida</option></select>
            </Field>
            <Field label="Tipo CFDI">
              <select style={selectStyle} value={newInv.tipo_comprobante} onChange={e => setNewInv({...newInv, tipo_comprobante: e.target.value as CfdiType})}><option value="I">Ingreso</option><option value="E">Egreso</option><option value="P">Pago</option></select>
            </Field>
            <Field label="Serie"><input style={inputStyle} value={newInv.serie} onChange={e => setNewInv({...newInv, serie: e.target.value})} placeholder="FAC" /></Field>
            <Field label="Folio *"><input style={inputStyle} value={newInv.folio} onChange={e => setNewInv({...newInv, folio: e.target.value})} placeholder="003" /></Field>
            <Field label="Total *"><input style={inputStyle} type="number" value={newInv.total} onChange={e => setNewInv({...newInv, total: e.target.value})} placeholder="0.00" /></Field>
            <Field label="Fecha"><input style={inputStyle} type="date" value={newInv.fecha_emision} onChange={e => setNewInv({...newInv, fecha_emision: e.target.value})} /></Field>
            <Field label="Proyecto"><select style={selectStyle} value={newInv.proyecto_nombre} onChange={e => setNewInv({...newInv, proyecto_nombre: e.target.value})}><option value="">Sin proyecto</option>{projectNames.map(p => <option key={p} value={p}>{p}</option>)}</select></Field>
            <Field label="Metodo pago"><select style={selectStyle} value={newInv.metodo_pago} onChange={e => setNewInv({...newInv, metodo_pago: e.target.value})}><option value="PUE">PUE</option><option value="PPD">PPD</option></select></Field>
          </div>
          <div style={{ borderTop: '1px solid #222', paddingTop: 16, marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>Conceptos / Productos</div>
              <Btn size="sm" variant="default" onClick={addConcepto}><Plus size={12} /> Agregar linea</Btn>
            </div>
            {newConceptos.length === 0 ? (
              <div style={{ fontSize: 11, color: '#444', textAlign: 'center', padding: '16px 0' }}>Agrega al menos un concepto para la factura</div>
            ) : (
              <>
                {newConceptos.map((cp, i) => (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '100px 1fr 60px 90px 90px 30px', gap: 6, marginBottom: 8, alignItems: 'end' }}>
                    <div>
                      <div style={{ fontSize: 9, color: '#555', marginBottom: 2 }}>Clave SAT</div>
                      <input style={inputStyle} value={cp.clave_prod_serv} onChange={e => updateConcepto(i, 'clave_prod_serv', e.target.value)} placeholder="84111506" />
                    </div>
                    <div>
                      <div style={{ fontSize: 9, color: '#555', marginBottom: 2 }}>Descripcion</div>
                      <input style={inputStyle} value={cp.descripcion} onChange={e => updateConcepto(i, 'descripcion', e.target.value)} placeholder="Servicio de instalacion electrica" />
                    </div>
                    <div>
                      <div style={{ fontSize: 9, color: '#555', marginBottom: 2 }}>Cant.</div>
                      <input style={inputStyle} type="number" value={cp.cantidad} onChange={e => updateConcepto(i, 'cantidad', parseFloat(e.target.value) || 0)} />
                    </div>
                    <div>
                      <div style={{ fontSize: 9, color: '#555', marginBottom: 2 }}>P. Unitario</div>
                      <input style={inputStyle} type="number" value={cp.valor_unitario} onChange={e => updateConcepto(i, 'valor_unitario', parseFloat(e.target.value) || 0)} />
                    </div>
                    <div>
                      <div style={{ fontSize: 9, color: '#555', marginBottom: 2 }}>Importe</div>
                      <div style={{ padding: '8px 12px', background: '#0a0a0a', border: '1px solid #222', borderRadius: 8, color: '#10B981', fontSize: 13, fontWeight: 600 }}>{F(cp.importe)}</div>
                    </div>
                    <button onClick={() => removeConcepto(i)} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', padding: '8px 0' }}><X size={14} /></button>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 16, marginTop: 12, fontSize: 12, borderTop: '1px solid #1a1a1a', paddingTop: 8 }}>
                  <div><span style={{color:'#555'}}>Subtotal:</span> <span style={{color:'#ccc'}}>{F(conceptosSubtotal)}</span></div>
                  <div><span style={{color:'#555'}}>IVA 16%:</span> <span style={{color:'#ccc'}}>{F(conceptosIva)}</span></div>
                  <div><span style={{color:'#fff', fontWeight: 700}}>Total: {F(conceptosTotal)}</span></div>
                </div>
              </>
            )}
          </div>
          {timbradoError && (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.4)', borderRadius: 8, color: '#fca5a5', fontSize: 11 }}>
              ⚠ {timbradoError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 16 }}>
            <div style={{ fontSize: 11, color: facturapiMode === 'live' ? '#fca5a5' : '#fcd34d' }}>
              {facturapiMode === 'live' ? '⚠️ Modo LIVE: timbra real' : '🧪 Modo TEST: no timbra real'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn size="sm" variant="default" onClick={() => { setShowNewForm(false); setTimbradoError(null) }} disabled={timbrando}>Cancelar</Btn>
              <Btn size="sm" variant="primary" onClick={handleNew} disabled={timbrando}>
                {timbrando ? '⏳ Timbrando...' : 'Crear y timbrar factura'}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {selectedInv && (
        <Modal title={selectedInv.serie ? selectedInv.serie + '-' + selectedInv.folio : selectedInv.folio} onClose={() => setSelectedInv(null)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 20px', fontSize: 12 }}>
            <div><span style={{color:'#555'}}>Direccion:</span> <Badge label={selectedInv.direccion === 'emitida' ? 'Emitida' : 'Recibida'} color={selectedInv.direccion === 'emitida' ? '#2563EB' : '#D97706'} /></div>
            <div><span style={{color:'#555'}}>Tipo CFDI:</span> <span style={{color:'#fff'}}>{CFDI_TYPE_LABELS[selectedInv.tipo_comprobante]}</span></div>
            <div><span style={{color:'#555'}}>Emisor:</span> <span style={{color:'#ccc'}}>{selectedInv.emisor_nombre}</span></div>
            <div><span style={{color:'#555'}}>Receptor:</span> <span style={{color:'#ccc'}}>{selectedInv.receptor_nombre}</span></div>
            <div><span style={{color:'#555'}}>Fecha:</span> <span style={{color:'#ccc'}}>{formatDate(selectedInv.fecha_emision)}</span></div>
            <div><span style={{color:'#555'}}>Estado:</span> <Badge label={INVOICE_STATUS_CONFIG[selectedInv.estado].label} color={INVOICE_STATUS_CONFIG[selectedInv.estado].color} /></div>
            <div><span style={{color:'#555'}}>Metodo pago:</span> <span style={{color:'#ccc'}}>{selectedInv.metodo_pago || '--'}</span></div>
            <div><span style={{color:'#555'}}>Proyecto:</span> <span style={{color:'#ccc'}}>{selectedInv.proyecto_nombre || '--'}</span></div>
            <div><span style={{color:'#555'}}>Conciliada:</span> <span style={{color: selectedInv.conciliada ? '#10B981' : '#D97706'}}>{selectedInv.conciliada ? 'Si' : 'No'}</span></div>
            <div><span style={{color:'#555'}}>Total:</span> <span style={{color:'#fff', fontWeight: 700, fontSize: 16}}>{F(selectedInv.total)}</span></div>
          </div>
          <div style={{ marginTop: 16, padding: '12px 0', borderTop: '1px solid #222' }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#888', marginBottom: 10 }}>Conceptos</div>
            <div style={{ fontSize: 11, color: '#555', textAlign: 'center', padding: 20 }}>Los conceptos se mostraran al cargar desde XML o generar via Facturapi</div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 12, borderTop: '1px solid #222' }}>
            <div style={{ display: 'flex', gap: 6 }}>
              {selectedInv.facturapi_id && (
                <>
                  {(['pdf', 'xml'] as const).map(ext => (
                    <Btn key={ext} size="sm" variant="default" onClick={() => {
                      // Se baja y se guarda (en iPhone abre "Guardar en Archivos");
                      // window.open lo mostraba sin forma de guardarlo.
                      const m = (selectedInv as any).sandbox === false ? 'live' : 'test'
                      const quien = selectedInv.direccion === 'recibida' ? selectedInv.emisor_nombre : selectedInv.receptor_nombre
                      guardarDesdeUrl(urlFacturaApi(String((selectedInv as any).facturapi_id), m, ext), nombreSeguro('Factura ' + (selectedInv.serie || '') + (selectedInv.folio || '') + ' ' + (quien || '')) + '.' + ext)
                        .catch((e: any) => alert('No se pudo descargar: ' + (e?.message || e)))
                    }}>{ext === 'pdf' ? '📄 PDF' : '⬇ XML'}</Btn>
                  ))}
                  {selectedInv.estado === 'timbrada' && (
                    <Btn size="sm" variant="default" onClick={() => { setCancelInvoice(selectedInv); setCancelMotive('02') }}>
                      <span style={{ color: '#fca5a5' }}>✗ Cancelar</span>
                    </Btn>
                  )}
                </>
              )}
            </div>
            <Btn size="sm" variant="default" onClick={() => setSelectedInv(null)}>Cerrar</Btn>
          </div>
        </Modal>
      )}

      {selectedInv && (
        <Modal title={(selectedInv.serie ? selectedInv.serie + '-' + selectedInv.folio : selectedInv.folio) + ' - Detalle'} onClose={() => setSelectedInv(null)}>
          <div style={{ fontSize: 11, color: '#444', marginBottom: 12 }}>{selectedInv.uuid ? 'UUID: ' + selectedInv.uuid : 'Sin UUID (factura no timbrada)'}</div>
          
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px 16px', fontSize: 12, marginBottom: 16 }}>
            <div><span style={{color:'#555'}}>Direccion:</span> <Badge label={selectedInv.direccion === 'emitida' ? 'Emitida' : 'Recibida'} color={selectedInv.direccion === 'emitida' ? '#2563EB' : '#D97706'} /></div>
            <div><span style={{color:'#555'}}>Tipo:</span> <span style={{color:'#fff'}}>{CFDI_TYPE_LABELS[selectedInv.tipo_comprobante]}</span></div>
            <div><span style={{color:'#555'}}>Estado:</span> <Badge label={INVOICE_STATUS_CONFIG[selectedInv.estado].label} color={INVOICE_STATUS_CONFIG[selectedInv.estado].color} /></div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 20px', fontSize: 12, marginBottom: 16 }}>
            <div style={{borderBottom:'1px solid #1a1a1a', paddingBottom: 4}}>
              <div style={{color:'#10B981', fontWeight: 600, fontSize: 11, marginBottom: 4}}>Emisor</div>
              <div><span style={{color:'#555'}}>RFC:</span> <span style={{color:'#fff', fontFamily:'monospace'}}>{selectedInv.emisor_rfc || '--'}</span></div>
              <div><span style={{color:'#555'}}>Nombre:</span> <span style={{color:'#ccc'}}>{selectedInv.emisor_nombre}</span></div>
              <div><span style={{color:'#555'}}>Regimen:</span> <span style={{color:'#888'}}>{selectedInv.emisor_regimen || '--'}</span></div>
            </div>
            <div style={{borderBottom:'1px solid #1a1a1a', paddingBottom: 4}}>
              <div style={{color:'#2563EB', fontWeight: 600, fontSize: 11, marginBottom: 4}}>Receptor</div>
              <div><span style={{color:'#555'}}>RFC:</span> <span style={{color:'#fff', fontFamily:'monospace'}}>{selectedInv.receptor_rfc || '--'}</span></div>
              <div><span style={{color:'#555'}}>Nombre:</span> <span style={{color:'#ccc'}}>{selectedInv.receptor_nombre}</span></div>
              <div><span style={{color:'#555'}}>Regimen:</span> <span style={{color:'#888'}}>{selectedInv.receptor_regimen || '--'}</span></div>
              <div><span style={{color:'#555'}}>Uso CFDI:</span> <span style={{color:'#888'}}>{selectedInv.receptor_uso_cfdi || '--'}</span></div>
              <div><span style={{color:'#555'}}>C.P.:</span> <span style={{color:'#888'}}>{selectedInv.receptor_cp || '--'}</span></div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '6px 16px', fontSize: 12, marginBottom: 16 }}>
            <div><span style={{color:'#555'}}>Fecha:</span> <span style={{color:'#ccc'}}>{formatDate(selectedInv.fecha_emision)}</span></div>
            <div><span style={{color:'#555'}}>Metodo:</span> <span style={{color:'#ccc'}}>{selectedInv.metodo_pago || '--'}</span></div>
            <div><span style={{color:'#555'}}>Forma:</span> <span style={{color:'#ccc'}}>{selectedInv.forma_pago || '--'}</span></div>
            <div><span style={{color:'#555'}}>Moneda:</span> <span style={{color:'#ccc'}}>{selectedInv.moneda || 'MXN'}</span></div>
          </div>

          <div style={{ borderTop: '1px solid #222', paddingTop: 12, marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#fff', marginBottom: 10 }}>Conceptos</div>
            {selectedInv.conceptos && selectedInv.conceptos.length > 0 ? (
              <Table>
                <thead><tr><Th>Clave SAT</Th><Th>Descripcion</Th><Th>Unidad</Th><Th right>Cant.</Th><Th right>P. Unit.</Th><Th right>Importe</Th></tr></thead>
                <tbody>
                  {selectedInv.conceptos.map((cp, i) => (
                    <tr key={i}>
                      <Td><span style={{fontFamily:'monospace', fontSize: 11, color:'#888'}}>{cp.clave_prod_serv}</span></Td>
                      <Td><span style={{color:'#ccc', fontSize: 11}}>{cp.descripcion}</span></Td>
                      <Td muted style={{fontSize: 11}}>{cp.clave_unidad} {cp.unidad ? '(' + cp.unidad + ')' : ''}</Td>
                      <Td right muted>{cp.cantidad}</Td>
                      <Td right muted>{F(cp.valor_unitario)}</Td>
                      <Td right style={{fontWeight: 600, color:'#fff'}}>{F(cp.importe)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <div style={{ fontSize: 11, color: '#444', textAlign: 'center', padding: '16px 0' }}>Sin conceptos. Sube el XML de la factura para ver el detalle.</div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 20, marginTop: 12, borderTop: '1px solid #222', paddingTop: 12 }}>
            <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
              <div><span style={{color:'#555'}}>Subtotal:</span> <span style={{color:'#ccc'}}>{F(selectedInv.subtotal || 0)}</span></div>
              <div><span style={{color:'#555'}}>IVA:</span> <span style={{color:'#ccc'}}>{F(selectedInv.iva || 0)}</span></div>
              <div><span style={{color:'#fff', fontWeight: 700, fontSize: 16}}>Total: {F(selectedInv.total)}</span></div>
            </div>
            <Btn size="sm" variant="default" onClick={() => setSelectedInv(null)}>Cerrar</Btn>
          </div>
        </Modal>
      )}
      {/* Modal de cancelacion de factura (Sesion B Fase 5) */}
      {cancelInvoice && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: isMobile ? 0 : 20 }} onClick={() => { if (!cancelando) setCancelInvoice(null) }}>
          <div style={{ background: '#141414', border: isMobile ? 'none' : '1px solid #2a2a2a', borderRadius: isMobile ? 0 : 14, padding: isMobile ? 16 : 24, width: isMobile ? '100vw' : '100%', height: isMobile ? '100vh' : 'auto', maxWidth: isMobile ? '100vw' : 540, maxHeight: isMobile ? '100vh' : 'auto', overflowY: isMobile ? 'auto' : 'visible' as const }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginBottom: 8 }}>Cancelar factura</div>
            <div style={{ fontSize: 12, color: '#888', marginBottom: 16 }}>
              {cancelInvoice.serie ? cancelInvoice.serie + '-' : ''}{cancelInvoice.folio} · {cancelInvoice.receptor_nombre}
              {(cancelInvoice as any).sandbox === false && <span style={{ color: '#fca5a5', marginLeft: 8 }}>· LIVE</span>}
              {(cancelInvoice as any).sandbox !== false && <span style={{ color: '#fcd34d', marginLeft: 8 }}>· TEST</span>}
            </div>
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, color: '#888', marginBottom: 6 }}>Motivo de cancelacion (catalogo SAT)</div>
              <select value={cancelMotive} onChange={e => setCancelMotive(e.target.value as any)} style={{ width: '100%', padding: '10px 12px', background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 8, color: '#fff', fontSize: 12, fontFamily: 'inherit' }}>
                <option value="01">01 - Comprobante emitido con errores con relacion</option>
                <option value="02">02 - Comprobante emitido con errores sin relacion</option>
                <option value="03">03 - No se llevo a cabo la operacion</option>
                <option value="04">04 - Operacion nominativa relacionada en factura global</option>
              </select>
            </div>
            <div style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: 10, marginBottom: 16, fontSize: 11, color: '#fca5a5' }}>
              ⚠ Esta accion enviara la cancelacion al SAT a traves de FacturAPI. La cancelacion puede ser inmediata o requerir aprobacion del receptor segun el motivo elegido.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Btn size="sm" variant="default" onClick={() => setCancelInvoice(null)} disabled={cancelando}>Cerrar</Btn>
              <Btn size="sm" variant="primary" onClick={handleCancel} disabled={cancelando}>
                {cancelando ? '⏳ Cancelando...' : 'Confirmar cancelacion'}
              </Btn>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

/* --------- Tab 2: Conciliaci--n Bancaria --------------------------------------------------------------------------------------------------- */

function TabConciliacion({ bankMovements, setBankMovements, invoices, projectNames, reloadMovements }: { bankMovements: BankMovement[]; setBankMovements: React.Dispatch<React.SetStateAction<BankMovement[]>>; invoices: Invoice[]; projectNames: string[]; reloadMovements?: () => void }) {
  const isMobile = useIsMobile()
  const [processing, setProcessing] = useState(false)
  const concColFilters = useColumnFilters()
  // ── Vista general de movimientos (todos los meses/años) para filtrar por
  //    proyecto y corregir/reasignar el vínculo lead+cotización ──
  const [showGeneral, setShowGeneral] = useState(false)
  const [genSearch, setGenSearch] = useState('')
  const [genProy, setGenProy] = useState('')            // '' = todos · '__none__' = sin proyecto · texto = contiene
  const [genTipo, setGenTipo] = useState<'todos' | 'abono' | 'cargo'>('todos')
  const [genSel, setGenSel] = useState<Set<string>>(new Set())
  const [genBulkLead, setGenBulkLead] = useState('')
  const [genBulkQuote, setGenBulkQuote] = useState('')
  // Beneficiario en la vista general. El autodetect falla seguido (a veces
  // Syscom, a veces 'sistemas', a veces nada) y sin beneficiario correcto no
  // hay estado de cuenta de proveedor que cuadre. Por eso se puede corregir
  // en masa y, de paso, enseñarle la cuenta al catálogo para que ya no falle.
  const [showEdoProv, setShowEdoProv] = useState(false)
  const [genBulkBenef, setGenBulkBenef] = useState('')
  const [genBenefFiltro, setGenBenefFiltro] = useState('')   // '' todos · '__none__' sin beneficiario · 'tipo:id'
  const [genAprender, setGenAprender] = useState(true)
  const [savingBenef, setSavingBenef] = useState(false)
  const [genRowLead, setGenRowLead] = useState<Record<string, string>>({})  // movId -> lead elegido (cascada)
  const [genRowQuote, setGenRowQuote] = useState<Record<string, string>>({})
  const [savingGen, setSavingGen] = useState(false)
  // ── Reporte de ingresos y egresos por proyecto (desglose por cotización) ──
  const [showReport, setShowReport] = useState(false)
  const [repLead, setRepLead] = useState('')
  const [repCash, setRepCash] = useState<any[]>([])
  const [repLoadingCash, setRepLoadingCash] = useState(false)
  const [repExporting, setRepExporting] = useState(false)
  const [repExpanded, setRepExpanded] = useState<Set<string>>(new Set())
  // Asignacion en cascada Lead -> Cotizacion -> OC
  const [assignLeads, setAssignLeads] = useState<{ id: string; name: string; company?: string }[]>([])
  const [assignQuotations, setAssignQuotations] = useState<{ id: string; name: string; lead_id: string; specialty?: string; total?: number; currency?: string; stage?: string | null; archived_at?: string | null; vigente?: boolean | null; version_group_id?: string | null }[]>([])
  const [assignPOs, setAssignPOs] = useState<{ id: string; po_number: string; folio?: string; quotation_id?: string; project_id?: string; supplier_id?: string; total?: number; currency?: string; purchase_phase?: string; status?: string }[]>([])
  const [assignSuppliers, setAssignSuppliers] = useState<{ id: string; name: string; rfc?: string; clabe?: string; cuenta_bancaria?: string; banco?: string; bnet_codigo?: string }[]>([])
  // Cuentas bancarias relacionadas — 1 supplier puede tener N cuentas con distinto BNET/CLABE
  const [supplierAccounts, setSupplierAccounts] = useState<{ id: string; supplier_id: string; etiqueta?: string; moneda?: string; clabe?: string; cuenta_bancaria?: string; banco?: string; bnet_codigo?: string }[]>([])
  const [assignClientes, setAssignClientes] = useState<{ id: string; razon_social: string; nombre_comercial?: string; rfc?: string; clabe?: string; cuenta_bancaria?: string; banco?: string }[]>([])
  const [assignEmpleados, setAssignEmpleados] = useState<{ id: string; name: string; rfc?: string; clabe?: string; cuenta?: string; banco?: string }[]>([])
  const [savingAssign, setSavingAssign] = useState<string | null>(null)
  const [savingMatch, setSavingMatch] = useState<string | null>(null)
  // Búsqueda manual de facturas por movimiento — solo aparece cuando NO hay matches exactos.
  // Key = movimiento.id; Value = {q (texto libre), minMonto, maxMonto, fechaDesde, fechaHasta}
  const [invSearchByMov, setInvSearchByMov] = useState<Record<string, { q: string; minMonto: string; maxMonto: string; fechaDesde: string; fechaHasta: string }>>({})
  const getInvSearch = (movId: string) => invSearchByMov[movId] || { q: '', minMonto: '', maxMonto: '', fechaDesde: '', fechaHasta: '' }
  const setInvSearch = (movId: string, patch: Partial<{ q: string; minMonto: string; maxMonto: string; fechaDesde: string; fechaHasta: string }>) => {
    setInvSearchByMov(prev => ({ ...prev, [movId]: { ...getInvSearch(movId), ...patch } }))
  }

  // Many-to-many conciliation links
  interface ConcLink {
    id: string
    bank_movement_id: string
    invoice_id: string
    monto_aplicado: number
    nota?: string
    // Multi-moneda: cuando moneda mov ≠ moneda factura, se guarda el TC del día
    // del pago + el monto equivalente en la moneda de la factura.
    tc_aplicado?: number
    monto_en_moneda_factura?: number
  }
  const [concLinks, setConcLinks] = useState<ConcLink[]>([])
  const getLinksForMov = (movId: string) => concLinks.filter(l => l.bank_movement_id === movId)
  const getLinksForInv = (invId: string) => concLinks.filter(l => l.invoice_id === invId)
  const totalLinkedForMov = (movId: string) => getLinksForMov(movId).reduce((s, l) => s + l.monto_aplicado, 0)
  const totalLinkedForInv = (invId: string) => getLinksForInv(invId).reduce((s, l) => s + l.monto_aplicado, 0)

  useEffect(() => {
    // PAGINADO: conciliacion_links cruzó los 1000 renglones (oct-2026) y los que
    // pasaban de mil no llegaban: el movimiento salía "$0 vinculado" aunque ya
    // tenía su factura, y al volver a vincularla tronaba con duplicate key.
    traerTodo(() => supabase.from('conciliacion_links').select('*'))
      .then(data => setConcLinks(data as ConcLink[]))
      .catch(e => console.error('[conc-links]', e))
  }, [])

  // ── Prorrateo de un pago entre varias cotizaciones (payment_allocations) ──
  // La tabla payment_allocations (bank_movement_id, quotation_id, monto) ya la lee
  // el CRM para el saldo por cotización. Aquí la poblamos desde conciliación.
  interface PayAlloc { id: string; bank_movement_id: string; quotation_id: string; monto: number; nota?: string; tc_aplicado?: number | null; monto_origen?: number | null; moneda_origen?: string | null }
  const [payAllocs, setPayAllocs] = useState<PayAlloc[]>([])
  // Borradores editables del prorrateo por movimiento: [{quotation_id, monto (en moneda del movimiento), tc}]
  const [allocDraft, setAllocDraft] = useState<Record<string, { quotation_id: string; monto: number; tc?: number }[]>>({})
  const [savingAlloc, setSavingAlloc] = useState<string | null>(null)
  useEffect(() => {
    traerTodo(() => supabase.from('payment_allocations').select('*'))
      .then(data => setPayAllocs(data as PayAlloc[]))
      .catch(e => console.error('[pay-allocs]', e))
  }, [])
  const getAllocsForMov = (movId: string) => payAllocs.filter(a => a.bank_movement_id === movId)
  // Inicializa el borrador del movimiento desde lo ya guardado (una sola vez)
  const ensureAllocDraft = (movId: string) => {
    setAllocDraft(prev => {
      if (prev[movId]) return prev
      const existing = payAllocs.filter(a => a.bank_movement_id === movId).map(a => ({ quotation_id: a.quotation_id, monto: Number(a.monto) || 0 }))
      return { ...prev, [movId]: existing }
    })
  }
  const setDraftRows = (movId: string, rows: { quotation_id: string; monto: number; tc?: number }[]) =>
    setAllocDraft(prev => ({ ...prev, [movId]: rows }))
  const curOf = (moneda: any): 'USD' | 'MXN' => (String(moneda || 'MXN').toUpperCase() === 'USD' ? 'USD' : 'MXN')
  // Convierte el monto (en moneda del movimiento) a la moneda de la cotización usando el TC
  const convertirAMonedaCot = (montoOrigen: number, movCur: 'USD' | 'MXN', qCur: 'USD' | 'MXN', tc: number): number => {
    if (qCur === movCur) return montoOrigen
    if (qCur === 'USD' && movCur === 'MXN') return tc > 0 ? Math.round((montoOrigen / tc) * 100) / 100 : 0
    if (qCur === 'MXN' && movCur === 'USD') return Math.round((montoOrigen * tc) * 100) / 100
    return montoOrigen
  }
  // Reparte el monto del movimiento proporcional al total de cada cotización seleccionada
  const prorratearAuto = (movId: string, montoMov: number, quotesById: Map<string, any>, rows: { quotation_id: string; monto: number }[]) => {
    if (rows.length === 0) return
    const pesos = rows.map(r => Math.max(0, Number(quotesById.get(r.quotation_id)?.total) || 0))
    const sumaPesos = pesos.reduce((s, p) => s + p, 0)
    let asignado = 0
    const nuevos = rows.map((r, i) => {
      let monto: number
      if (sumaPesos > 0) monto = Math.round(montoMov * (pesos[i] / sumaPesos) * 100) / 100
      else monto = Math.round((montoMov / rows.length) * 100) / 100 // sin totales → partes iguales
      asignado += monto
      return { ...r, monto }
    })
    // Ajustar el redondeo en el último renglón para que la suma cuadre exacto
    if (nuevos.length > 0) {
      const diff = Math.round((montoMov - asignado) * 100) / 100
      nuevos[nuevos.length - 1].monto = Math.round((nuevos[nuevos.length - 1].monto + diff) * 100) / 100
    }
    setDraftRows(movId, nuevos)
  }
  const guardarProrrateo = async (movId: string, mov: any, quotesById: Map<string, any>) => {
    const movCur = curOf(mov.moneda)
    const rows = (allocDraft[movId] || []).filter(r => r.quotation_id && (Number(r.monto) || 0) !== 0)
    // Validación: si el cobro se adjudica a una cotización en otra moneda, el TC es OBLIGATORIO
    for (const r of rows) {
      const q = quotesById.get(r.quotation_id)
      const qCur = curOf(q?.currency)
      if (qCur !== movCur && !(Number(r.tc) > 0)) {
        alert(`Captura el tipo de cambio para la cotización "${q?.name || ''}" — el cobro es en ${movCur} y la cotización en ${qCur}.`)
        return
      }
    }
    setSavingAlloc(movId)
    try {
      // Reemplazo total: borrar lo previo del movimiento e insertar el borrador
      await supabase.from('payment_allocations').delete().eq('bank_movement_id', movId)
      let inserted: PayAlloc[] = []
      if (rows.length > 0) {
        const payload = rows.map(r => {
          const q = quotesById.get(r.quotation_id)
          const qCur = curOf(q?.currency)
          const origen = Number(r.monto) || 0
          const tc = qCur !== movCur ? (Number(r.tc) || 0) : null
          const montoConv = convertirAMonedaCot(origen, movCur, qCur, tc || 0)
          return { bank_movement_id: movId, quotation_id: r.quotation_id, monto: montoConv, monto_origen: origen, moneda_origen: movCur, tc_aplicado: tc }
        })
        const { data, error } = await supabase.from('payment_allocations').insert(payload).select()
        if (error) { alert('Error al guardar prorrateo: ' + error.message); return }
        inserted = (data as PayAlloc[]) || []
      }
      // Sincroniza el state global de allocations
      setPayAllocs(prev => [...prev.filter(a => a.bank_movement_id !== movId), ...inserted])
      // Compat: si hay 1 cotización, deja quotation_id en el movimiento; si hay varias, null
      const primaryQuote = rows.length === 1 ? rows[0].quotation_id : null
      const bmUpdates: any = { quotation_id: primaryQuote }
      if (mov.lead_id) bmUpdates.lead_id = mov.lead_id
      await supabase.from('bank_movements').update(bmUpdates).eq('id', movId)
      setBankMovements(prev => prev.map(bm => bm.id === movId ? { ...bm, ...bmUpdates } : bm))
    } finally {
      setSavingAlloc(null)
    }
  }

  // Helper para extraer lead_id desde el JSON notes de una cotización
  function extractLeadId(q: any): string {
    let lead_id = ''
    try {
      const n = typeof q.notes === 'string' ? JSON.parse(q.notes) : q.notes
      if (n?.lead_id) lead_id = n.lead_id
    } catch {}
    return lead_id
  }

  function extractCurrency(q: any): string {
    try {
      const n = typeof q.notes === 'string' ? JSON.parse(q.notes) : q.notes
      if (n?.currency) return n.currency
    } catch {}
    return ''
  }

  // Cache de cotizaciones por lead — se llena bajo demanda con query directa
  // a Supabase. Es la fuente de verdad para el dropdown de conciliación
  // (más confiable que filtrar assignQuotations localmente).
  const [quotesByLead, setQuotesByLead] = useState<Record<string, any[]>>({})

  // Carga (o recarga) las cotizaciones de un lead específico desde Supabase.
  // Estrategia robusta:
  // 1. Buscar con ILIKE solo por el UUID del lead (sin comillas — el patrón
  //    `%"lead_id":"UUID"%` puede fallar al URL-encode las comillas dobles).
  // 2. Filtrar del lado cliente parseando notes JSON para confirmar match exacto
  //    de lead_id (evita falsos positivos por UUIDs similares en otros campos).
  async function loadQuotesForLead(leadId: string): Promise<any[]> {
    if (!leadId) return []
    const { data, error } = await supabaseAll
      .from('quotations')
      .select('id,name,notes,specialty,total,updated_at,stage,archived_at,vigente,version_group_id')
      .ilike('notes', `%${leadId}%`)
      .eq('vigente', true)
      .order('updated_at', { ascending: false })
    if (error) {
      console.error('loadQuotesForLead error:', error)
      return []
    }
    // Filtrar del lado cliente: parsear notes y confirmar lead_id exacto
    const list = ((data as any[]) || [])
      .map(q => ({ ...q, lead_id: extractLeadId(q), currency: extractCurrency(q) }))
      .filter(q => q.lead_id === leadId)
    console.log(`[loadQuotesForLead] lead=${leadId} → ${list.length} cotizaciones`)
    setQuotesByLead(prev => ({ ...prev, [leadId]: list }))
    // También actualizar assignQuotations con los items recién cargados
    setAssignQuotations(prev => {
      const existing = new Map(prev.map(q => [q.id, q]))
      for (const q of list) existing.set(q.id, q)
      return Array.from(existing.values())
    })
    return list
  }

  // Recarga global (legacy) — usado por focus listener y botón manual
  async function reloadQuotations() {
    const { data } = await supabaseAll
      .from('quotations')
      .select('id,name,notes,specialty,total,updated_at,stage,archived_at,vigente,version_group_id')
      .eq('vigente', true)
      .order('updated_at', { ascending: false })
    if (data) {
      setAssignQuotations((data as any[]).map(q => ({ ...q, lead_id: extractLeadId(q), currency: extractCurrency(q) })))
      // Limpiar cache por lead para que se vuelvan a consultar
      setQuotesByLead({})
    }
  }

  useEffect(() => {
    Promise.all([
      supabaseAll.from('leads').select('id,name,company').order('name'),
      supabaseAll.from('quotations').select('id,name,notes,specialty,total,updated_at,stage,archived_at,vigente,version_group_id').eq('vigente', true).order('updated_at', { ascending: false }),
      supabase.from('purchase_orders').select('id,po_number,folio,quotation_id,project_id,supplier_id,total,currency,purchase_phase,status').order('po_number', { ascending: false }),
      supabase.from('suppliers').select('id,name,rfc,clabe,cuenta_bancaria,banco,bnet_codigo').order('name'),
      supabase.from('clientes').select('id,razon_social,nombre_comercial,rfc,clabe,cuenta_bancaria,banco').eq('activo', true).order('razon_social'),
      supabase.from('employees').select('id,name,rfc,clabe,cuenta,banco').eq('is_active', true).order('name'),
      supabase.from('supplier_bank_accounts').select('id,supplier_id,etiqueta,moneda,clabe,cuenta_bancaria,banco,bnet_codigo'),
    ]).then(([lRes, qRes, pRes, sRes, cRes, eRes, sbaRes]) => {
      setAssignLeads((lRes.data as any[]) || [])
      setAssignQuotations(((qRes.data as any[]) || []).map(q => ({ ...q, lead_id: extractLeadId(q), currency: extractCurrency(q) })))
      setAssignPOs((pRes.data as any[]) || [])
      setAssignSuppliers((sRes.data as any[]) || [])
      setAssignClientes((cRes.data as any[]) || [])
      setAssignEmpleados((eRes.data as any[]) || [])
      setSupplierAccounts((sbaRes.data as any[]) || [])
    })

    // Recargar quotations y POs cuando la ventana vuelve al foco — útil si
    // se importaron cotizaciones nuevas en otra pestaña/sesión.
    const onFocus = () => { reloadQuotations() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // ── Vista general: helpers ──
  const proyOf = (m: BankMovement) => (((m as any).proyecto_sugerido || (m as any).proyecto_codigo || '') as string).trim()
  const leadNameOf = (id?: string | null) => assignLeads.find(l => l.id === id)?.name || ''
  const quoteNameOf = (id?: string | null) => assignQuotations.find(q => q.id === id)?.name || ''

  // Lista de proyectos-indicador distintos (todos los movimientos, sin filtro de fecha)
  const genProyectos = useMemo(() => {
    const map = new Map<string, { count: number; linked: number; total: number }>()
    for (const m of bankMovements) {
      const p = proyOf(m)
      if (!p) continue
      const e = map.get(p) || { count: 0, linked: 0, total: 0 }
      e.count++; if (m.quotation_id) e.linked++; e.total += m.monto || 0
      map.set(p, e)
    }
    return Array.from(map.entries()).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.count - a.count)
  }, [bankMovements, assignQuotations])

  // Catálogo unificado de beneficiarios. Un movimiento se liga a la FICHA
  // (proveedor / cliente / empleado), no a un texto suelto: es lo único que
  // permite después sumar "cuánto le he pagado a este proveedor".
  const benefOpciones = useMemo(() => ([
    ...assignSuppliers.map(x => ({ id: 'proveedor:' + x.id, label: 'Prov · ' + x.name, tipo: 'proveedor' as const, nombre: x.name })),
    ...assignClientes.map(x => ({ id: 'cliente:' + x.id, label: 'Cli · ' + (x.nombre_comercial || x.razon_social), tipo: 'cliente' as const, nombre: x.nombre_comercial || x.razon_social })),
    ...assignEmpleados.map(x => ({ id: 'empleado:' + x.id, label: 'Emp · ' + x.name, tipo: 'empleado' as const, nombre: x.name })),
  ]), [assignSuppliers, assignClientes, assignEmpleados])

  const benefKeyDeMov = (m: BankMovement) => m.beneficiario_id ? `${m.beneficiario_tipo || 'proveedor'}:${m.beneficiario_id}` : ''

  // Nombre a mostrar: la ficha manda; si no hay ficha, el texto que se haya
  // guardado; si tampoco, lo que el extractor creyó ver.
  const benefNombreDeMov = (m: BankMovement) => {
    const k = benefKeyDeMov(m)
    if (k) { const o = benefOpciones.find(x => x.id === k); if (o) return o.nombre }
    return m.beneficiario || ''
  }

  // Guarda el beneficiario de N movimientos y, si se pide, le enseña al catálogo
  // la cuenta/BNET que venía en esos conceptos para que el autodetect deje de
  // equivocarse la próxima vez.
  async function aplicarBeneficiario(ids: string[], opcionId: string) {
    if (ids.length === 0) { alert('Selecciona al menos un movimiento.'); return false }
    const opt = benefOpciones.find(o => o.id === opcionId)
    if (!opcionId) {
      if (!confirm(`Quitar el beneficiario de ${ids.length} movimiento(s)?`)) return false
    } else if (!opt) { alert('Elige un beneficiario del catálogo.'); return false }

    setSavingBenef(true)
    try {
      const upd = {
        beneficiario_id: opt ? opt.id.split(':')[1] : null,
        beneficiario_tipo: opt ? opt.tipo : null,
        beneficiario: opt ? opt.nombre : null,
      }
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await supabase.from('bank_movements').update(upd).in('id', ids.slice(i, i + 200))
        if (error) { alert('Error guardando beneficiario: ' + error.message); return false }
      }
      const idset = new Set(ids)
      setBankMovements(prev => prev.map(bm => idset.has(bm.id)
        ? ({ ...bm, beneficiario_id: upd.beneficiario_id || undefined, beneficiario_tipo: (upd.beneficiario_tipo as any) || undefined, beneficiario: upd.beneficiario || undefined })
        : bm))

      // Aprender: solo para proveedores y solo con cargos (a un proveedor se le paga).
      if (opt && opt.tipo === 'proveedor' && genAprender) {
        const movs = bankMovements.filter(m => idset.has(m.id) && m.tipo === 'cargo')
        const nuevas = new Map<string, { bnet?: string; cuenta?: string }>()
        for (const m of movs) {
          const bnet = extractBnetFromConcepto(m.concepto || '') || m.bnet_codigo_detectado || null
          const cuenta = extractCuentaTerceroFromConcepto(m.concepto || '') || m.cuenta_destino_detectada || m.clabe_contraparte || null
          if (!bnet && !cuenta) continue
          // Ya conocida por CUALQUIER proveedor: no se toca. Si está mal ligada,
          // eso se corrige en la ficha del proveedor, no a ciegas desde aquí.
          const yaExiste = supplierAccounts.some(a =>
            (bnet && a.bnet_codigo === bnet) || (cuenta && (a.clabe === cuenta || a.cuenta_bancaria === cuenta)))
          if (yaExiste) continue
          const clave = `${bnet || ''}|${cuenta || ''}`
          if (!nuevas.has(clave)) nuevas.set(clave, { bnet: bnet || undefined, cuenta: cuenta || undefined })
        }
        if (nuevas.size > 0) {
          const lista = Array.from(nuevas.values())
            .map(v => `· ${v.bnet ? 'BNET ' + v.bnet : ''}${v.bnet && v.cuenta ? ' / ' : ''}${v.cuenta ? 'cuenta ' + v.cuenta : ''}`).join('\n')
          if (confirm(`Guardar ${nuevas.size} dato(s) bancario(s) en la ficha de ${opt.nombre}?\n\n${lista}\n\nCon esto los próximos movimientos con esos datos se detectan solos.`)) {
            const filas = Array.from(nuevas.values()).map(v => ({
              supplier_id: opt.id.split(':')[1],
              etiqueta: v.bnet ? `BNET ${v.bnet}` : `Cuenta ${v.cuenta}`,
              moneda: 'MXN',
              bnet_codigo: v.bnet || null,
              cuenta_bancaria: v.cuenta || null,
            }))
            const { data, error } = await supabase.from('supplier_bank_accounts').insert(filas).select()
            if (error) alert('El beneficiario sí se guardó, pero no pude registrar la cuenta: ' + error.message)
            else if (data) setSupplierAccounts(prev => [...prev, ...(data as any[])])
          }
        }
      }
      return true
    } finally { setSavingBenef(false) }
  }

  // Movimientos filtrados para la vista general (todas las fechas)
  const genFiltered = useMemo(() => {
    if (!showGeneral) return [] as BankMovement[]
    const q = genSearch.trim().toLowerCase()
    const pf = genProy.trim().toLowerCase()
    return bankMovements.filter(m => {
      const p = proyOf(m)
      if (genProy === '__none__') { if (p) return false }
      else if (pf) { if (!p.toLowerCase().includes(pf)) return false }
      if (genTipo !== 'todos' && m.tipo !== genTipo) return false
      if (genBenefFiltro === '__none__') { if (m.beneficiario_id || m.beneficiario) return false }
      else if (genBenefFiltro) { if (benefKeyDeMov(m) !== genBenefFiltro) return false }
      if (q) {
        const h = `${m.concepto || ''} ${m.beneficiario || ''} ${p} ${m.referencia || ''} ${leadNameOf(m.lead_id)} ${quoteNameOf(m.quotation_id)} ${m.monto}`.toLowerCase()
        if (!h.includes(q)) return false
      }
      return true
    }).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
  }, [showGeneral, bankMovements, genSearch, genProy, genTipo, genBenefFiltro, benefOpciones, assignLeads, assignQuotations])

  // Asignar lead+cotización (y opcionalmente el indicador de proyecto) a UN movimiento
  async function asignarMovGeneral(movId: string, leadId: string, quoteId: string, proyectoNombre?: string) {
    const upd: any = { lead_id: leadId || null, quotation_id: quoteId || null }
    if (proyectoNombre) upd.proyecto = proyectoNombre
    const { error } = await supabase.from('bank_movements').update(upd).eq('id', movId)
    if (error) { alert('Error al asignar: ' + error.message); return false }
    setBankMovements(prev => prev.map(bm => bm.id === movId
      ? ({ ...bm, lead_id: leadId || undefined, quotation_id: quoteId || undefined, ...(proyectoNombre ? { proyecto_sugerido: proyectoNombre } : {}) } as any)
      : bm))
    return true
  }

  // Asignación masiva sobre los movimientos seleccionados
  async function bulkAsignarGeneral() {
    const ids = Array.from(genSel)
    if (ids.length === 0) { alert('Selecciona al menos un movimiento.'); return }
    if (!genBulkLead && !genBulkQuote) { alert('Elige el lead y/o la cotización destino.'); return }
    const proyNombre = genBulkQuote ? quoteNameOf(genBulkQuote) : ''
    if (!confirm(`Reasignar ${ids.length} movimiento(s) a:\n\nLead: ${leadNameOf(genBulkLead) || '—'}\nCotización: ${quoteNameOf(genBulkQuote) || '—'}\n${proyNombre ? `\nEl indicador de proyecto se actualizará a "${proyNombre}".` : ''}\n\n¿Continuar?`)) return
    setSavingGen(true)
    try {
      const upd: any = { lead_id: genBulkLead || null, quotation_id: genBulkQuote || null }
      if (proyNombre) upd.proyecto = proyNombre
      const { error } = await supabase.from('bank_movements').update(upd).in('id', ids)
      if (error) { alert('Error en asignación masiva: ' + error.message); return }
      const idset = new Set(ids)
      setBankMovements(prev => prev.map(bm => idset.has(bm.id)
        ? ({ ...bm, lead_id: genBulkLead || undefined, quotation_id: genBulkQuote || undefined, ...(proyNombre ? { proyecto_sugerido: proyNombre } : {}) } as any)
        : bm))
      setGenSel(new Set())
    } finally { setSavingGen(false) }
  }
  
  // Cargar movimientos de efectivo del proyecto seleccionado (para el reporte)
  useEffect(() => {
    if (!showReport || !repLead) { setRepCash([]); return }
    setRepLoadingCash(true)
    supabase.from('cash_movements').select('*').eq('lead_id', repLead).then(({ data }) => {
      setRepCash((data as any[]) || [])
      setRepLoadingCash(false)
    })
  }, [showReport, repLead])

  async function exportReporteExcel(groups: any[], leadName: string) {
    setRepExporting(true)
    try {
      if (!(window as any).XLSX) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script')
          s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
          s.onload = () => resolve(); s.onerror = () => reject(new Error('No se pudo cargar la librería XLSX'))
          document.head.appendChild(s)
        })
      }
      const XLSX = (window as any).XLSX
      const resumen = groups.map(g => ({
        'Cotización': g.name,
        'Ingresos MXN': g.ingMXN, 'Egresos MXN': g.egrMXN, 'Balance MXN': g.ingMXN - g.egrMXN,
        'Ingresos USD': g.ingUSD, 'Egresos USD': g.egrUSD, 'Balance USD': g.ingUSD - g.egrUSD,
        'Movimientos': g.items.length,
      }))
      resumen.push({
        'Cotización': 'TOTAL',
        'Ingresos MXN': groups.reduce((s, g) => s + g.ingMXN, 0), 'Egresos MXN': groups.reduce((s, g) => s + g.egrMXN, 0), 'Balance MXN': groups.reduce((s, g) => s + (g.ingMXN - g.egrMXN), 0),
        'Ingresos USD': groups.reduce((s, g) => s + g.ingUSD, 0), 'Egresos USD': groups.reduce((s, g) => s + g.egrUSD, 0), 'Balance USD': groups.reduce((s, g) => s + (g.ingUSD - g.egrUSD), 0),
        'Movimientos': groups.reduce((s, g) => s + g.items.length, 0),
      })
      const detalle = groups.flatMap((g: any) => g.items.map((r: any) => ({
        'Cotización': g.name, 'Fecha': r.fecha, 'Fuente': r.fuente,
        'Tipo': r.dir === 'ingreso' ? 'Ingreso' : 'Egreso', 'Concepto': r.concepto, 'Detalle': r.detalle,
        'Moneda': r.moneda, 'Ingreso': r.dir === 'ingreso' ? r.monto : '', 'Egreso': r.dir === 'egreso' ? r.monto : '',
      })))
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumen), 'Resumen')
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle.length ? detalle : [{ info: 'Sin movimientos' }]), 'Detalle')
      XLSX.writeFile(wb, `Reporte_${(leadName || 'proyecto').replace(/[^\w]+/g, '_')}.xlsx`)
    } finally { setRepExporting(false) }
  }

  // --- Many-to-many link helpers ---
  const addLink = async (mov: BankMovement, invId: string, montoAplicado?: number) => {
    setSavingMatch(mov.id)
    try {
      const inv = invoices.find(i => i.id === invId)
      if (!inv) return
      const monto = montoAplicado ?? Math.min(inv.total - totalLinkedForInv(invId), mov.monto - totalLinkedForMov(mov.id))
      const finalMonto = Math.max(0, Math.round(monto * 100) / 100)

      // Multi-moneda: si la moneda del mov ≠ moneda de la factura, pedir TC al user.
      // Default = último TC conocido en concLinks (o 18.5 fallback).
      const movMoneda = (mov.moneda || 'MXN').toUpperCase()
      const invMoneda = (inv.moneda || 'MXN').toUpperCase()
      let tcAplicado: number | null = null
      let montoEnMonedaFactura: number | null = null

      if (movMoneda !== invMoneda) {
        const ultimoTc = concLinks
          .filter(l => l.tc_aplicado && l.tc_aplicado > 0)
          .sort((a, b) => (b as any).id.localeCompare((a as any).id))
          .map(l => l.tc_aplicado)[0]
        const defaultTc = ultimoTc || DEFAULT_TC
        const promptMsg = `Las monedas no coinciden:\n\n  • Movimiento: ${finalMonto.toFixed(2)} ${movMoneda}\n  • Factura: ${invMoneda}\n\n¿Qué TC del día se usó? (BBVA venta del día del pago)`
        const input = window.prompt(promptMsg, String(defaultTc))
        if (input === null) return  // canceló
        const parsedTc = parseFloat(input.replace(',', '.'))
        if (!parsedTc || parsedTc <= 0) {
          alert('TC inválido. Operación cancelada.')
          return
        }
        tcAplicado = parsedTc
        // monto del mov convertido a moneda de la factura
        // Si mov MXN → inv USD: monto / tc
        // Si mov USD → inv MXN: monto * tc
        if (movMoneda === 'MXN' && invMoneda === 'USD') {
          montoEnMonedaFactura = Math.round((finalMonto / parsedTc) * 100) / 100
        } else if (movMoneda === 'USD' && invMoneda === 'MXN') {
          montoEnMonedaFactura = Math.round((finalMonto * parsedTc) * 100) / 100
        } else {
          montoEnMonedaFactura = finalMonto  // fallback
        }
      }

      const insertPayload: any = { bank_movement_id: mov.id, invoice_id: invId, monto_aplicado: finalMonto }
      if (tcAplicado !== null) {
        insertPayload.tc_aplicado = tcAplicado
        insertPayload.monto_en_moneda_factura = montoEnMonedaFactura
      }
      let { data, error } = await supabase.from('conciliacion_links').insert(insertPayload).select().single()
      // 23505 = esa factura YA estaba vinculada a este movimiento. No es un
      // error para quien concilia: se trae el vínculo existente y se muestra.
      if (error && (error as any).code === '23505') {
        const ya = await supabase.from('conciliacion_links').select('*').eq('bank_movement_id', mov.id).eq('invoice_id', invId).maybeSingle()
        if (ya.data) { data = ya.data; error = null }
      }
      if (error || !data) { console.error('[add-link]', error); alert('Error: ' + (error?.message || 'no se guardó el vínculo')); return }
      const nuevo = data as ConcLink
      const newLinks = [...concLinks.filter(l => l.id !== nuevo.id), nuevo]
      setConcLinks(prev => [...prev.filter(l => l.id !== nuevo.id), nuevo])
      // Auto-conciliar si el total vinculado cubre el movimiento
      const totalNow = newLinks.filter(l => l.bank_movement_id === mov.id).reduce((s, l) => s + l.monto_aplicado, 0)
      const shouldConc = totalNow >= mov.monto - 0.01
      if (shouldConc && !mov.conciliado) {
        await supabase.from('bank_movements').update({ conciliado: true }).eq('id', mov.id)
        setBankMovements(prev => prev.map(x => x.id === mov.id ? { ...x, conciliado: true } : x))
      }
    } finally { setSavingMatch(null) }
  }

  const removeLink = async (mov: BankMovement, linkId: string) => {
    setSavingMatch(mov.id)
    try {
      const { error } = await supabase.from('conciliacion_links').delete().eq('id', linkId)
      if (error) { console.error('[rm-link]', error); alert('Error: ' + error.message); return }
      const newLinks = concLinks.filter(l => l.id !== linkId)
      setConcLinks(prev => prev.filter(l => l.id !== linkId))
      // Si ya no cubre, desconciliar
      const totalNow = newLinks.filter(l => l.bank_movement_id === mov.id).reduce((s, l) => s + l.monto_aplicado, 0)
      if (totalNow < mov.monto - 0.01 && mov.conciliado) {
        await supabase.from('bank_movements').update({ conciliado: false }).eq('id', mov.id)
        setBankMovements(prev => prev.map(x => x.id === mov.id ? { ...x, conciliado: false } : x))
      }
    } finally { setSavingMatch(null) }
  }

  const updateLinkMonto = async (linkId: string, newMonto: number) => {
    const link = concLinks.find(l => l.id === linkId)
    if (!link) return
    const { error } = await supabase.from('conciliacion_links').update({ monto_aplicado: newMonto }).eq('id', linkId)
    if (error) { console.error('[upd-link]', error); return }
    setConcLinks(prev => prev.map(l => l.id === linkId ? { ...l, monto_aplicado: newMonto } : l))
  }

  // Guardar comentarios/observaciones del movimiento bancario.
  // Se llama al perder foco del textarea (onBlur). Persiste en bank_movements.observaciones.
  const saveObservaciones = async (movId: string, value: string) => {
    const clean = value.trim() || null
    const { error } = await supabase.from('bank_movements').update({ observaciones: clean }).eq('id', movId)
    if (error) { console.error('[upd-obs]', error); alert('No se pudo guardar el comentario: ' + error.message); return }
    setBankMovements(prev => prev.map(m => m.id === movId ? { ...m, observaciones: clean ?? undefined } : m))
  }

  // NIVEL 1 — cambiar la naturaleza a mano. Marca categoria_manual=true para que el
  // clasificador NO la sobreescriba. Si deja de ser egreso a proveedor, limpia tipo_gasto.
  const saveNaturaleza = async (movId: string, nat: string) => {
    const limpiaGasto = !naturalezaTieneGasto(nat)
    const patch: any = { categoria: nat, categoria_manual: true }
    if (limpiaGasto) patch.tipo_gasto = null
    const { error } = await supabase.from('bank_movements').update(patch).eq('id', movId)
    if (error) { console.error('[upd-cat]', error); alert('No se pudo cambiar la categoría: ' + error.message); return }
    setBankMovements(prev => prev.map(m => m.id === movId ? { ...m, categoria_sugerida: nat, categoria_manual: true, tipo_gasto: limpiaGasto ? undefined : m.tipo_gasto } : m))
  }

  // NIVEL 2 — tipo de gasto (material). Valor vacío = sin especificar.
  const saveTipoGasto = async (movId: string, tg: string) => {
    const val = tg || null
    const { error } = await supabase.from('bank_movements').update({ tipo_gasto: val }).eq('id', movId)
    if (error) { console.error('[upd-tg]', error); alert('No se pudo cambiar el tipo de gasto: ' + error.message); return }
    setBankMovements(prev => prev.map(m => m.id === movId ? { ...m, tipo_gasto: val ?? undefined } : m))
  }

  // Legacy compat: old applyManualMatch for single auto-match
  const applyManualMatch = async (mov: BankMovement, invId: string | null) => {
    if (invId === null) {
      // Remove all links for this movement
      setSavingMatch(mov.id)
      try {
        const movLinks = getLinksForMov(mov.id)
        if (movLinks.length > 0) {
          await supabase.from('conciliacion_links').delete().eq('bank_movement_id', mov.id)
          setConcLinks(prev => prev.filter(l => l.bank_movement_id !== mov.id))
        }
        await supabase.from('bank_movements').update({ conciliado: false, factura_match_id: null, factura_match_info: null }).eq('id', mov.id)
        setBankMovements(prev => prev.map(x => x.id === mov.id ? { ...x, conciliado: false, factura_match_id: undefined, factura_match_info: undefined } : x))
      } finally { setSavingMatch(null) }
    } else {
      await addLink(mov, invId)
    }
  }
  
  // Helper para asignar/actualizar lead/quotation/PO en un movimiento
  const updateAssignment = async (movId: string, field: 'lead_id' | 'quotation_id' | 'purchase_order_id', value: string | null) => {
    setSavingAssign(movId)
    try {
      // Si cambia el lead, limpiar quotation y PO. Si cambia quotation, limpiar PO.
      // Y se cae la marca de automatico: a partir de aqui la asignacion es de
      // una persona, y la auditoria tiene que poder distinguirlas.
      const updates: any = { [field]: value, asignacion_auto: false }
      if (field === 'lead_id') { updates.quotation_id = null; updates.purchase_order_id = null }
      if (field === 'quotation_id') { updates.purchase_order_id = null }
      // Cuando se asigna/cambia el lead, actualizar proyecto con el nombre del lead
      if (field === 'lead_id') {
        if (value) {
          const lead = assignLeads.find(l => l.id === value)
          if (lead) updates.proyecto = lead.name
          // Auto-cargar las cotizaciones del lead al asignarlo (no esperar al click ↻)
          loadQuotesForLead(value)
        } else {
          updates.proyecto = ''
        }
      }
      // Se pide de vuelta lo que la base completó: al ligar una OC, el trigger
      // tg_movimiento_oc llena cotización, lead, proyecto, categoría, tipo de
      // gasto y beneficiario desde la orden de compra.
      const { data: fila, error } = await supabase.from('bank_movements').update(updates).eq('id', movId)
        .select('categoria,categoria_manual,tipo_gasto,beneficiario,beneficiario_id,beneficiario_tipo,proyecto,lead_id,quotation_id,purchase_order_id').single()
      if (error) { console.error('[assign] error:', error); alert('Error al guardar: ' + error.message); return }
      // Actualizar el state local — sync proyecto_sugerido alias
      const localUpdates: any = { ...updates }
      if (field === 'purchase_order_id' && value && fila) {
        const f: any = fila
        localUpdates.lead_id = f.lead_id || undefined
        localUpdates.quotation_id = f.quotation_id || undefined
        localUpdates.proyecto = f.proyecto || ''
        localUpdates.beneficiario = f.beneficiario || ''
        localUpdates.beneficiario_id = f.beneficiario_id || undefined
        localUpdates.beneficiario_tipo = f.beneficiario_tipo || undefined
        localUpdates.tipo_gasto = f.tipo_gasto || undefined
        if (f.categoria) localUpdates.categoria_sugerida = f.categoria
      }
      if ('proyecto' in localUpdates) localUpdates.proyecto_sugerido = localUpdates.proyecto
      setBankMovements(prev => prev.map(bm => bm.id === movId ? { ...bm, ...localUpdates } : bm))
    } finally {
      setSavingAssign(null)
    }
  }
  const [status, setStatus] = useState('')
  const [lastCheck, setLastCheck] = useState<any>(null)
  const [filtro, setFiltro] = useState<'todos' | 'pendientes' | 'conciliados'>('todos')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // Drafts de comentarios pendientes de guardar (por movId)
  const [obsDrafts, setObsDrafts] = useState<Record<string, string>>({})
  const [showManual, setShowManual] = useState(false)
  const [manual, setManual] = useState({ fecha: new Date().toISOString().substring(0, 10), concepto: '', beneficiario: '', monto: '', tipo: 'cargo' as 'cargo' | 'abono', categoria: 'otro', lead_id: '', quotation_id: '' })
  const fileRef = useRef<HTMLInputElement>(null)
  const [monthOffset, setMonthOffset] = useState(0)
  // Conciliacion v2 - 3 cuentas
  const [activeAccount, setActiveAccount] = useState<'bbva-mxn' | 'bbva-usd' | 'banorte-mxn'>('bbva-mxn')
  const [showTxtModal, setShowTxtModal] = useState<null | 'bbva-mxn' | 'bbva-usd'>(null)
  const [txtPayload, setTxtPayload] = useState('')
  const [txtPreview, setTxtPreview] = useState<any[] | null>(null)
  const [txtSummary, setTxtSummary] = useState<any | null>(null)
  // Lectura del Excel del portal NUEVO de BBVA (ver src/lib/bbvaExcel.ts)
  const [xlsResumen, setXlsResumen] = useState<any | null>(null)
  const xlsInputRef = useRef<HTMLInputElement>(null)
  // El PDF es el MISMO documento que el Excel, solo que impreso. Ver src/lib/bbvaPdf.ts
  const pdfInputRef = useRef<HTMLInputElement>(null)
  /* Los movimientos tal como los dio el banco. Se guardan para poder
     escribir `texto_banco` al confirmar: ese texto es lo unico estable
     contra lo que deduplicar despues, porque el `concepto` lo reescribe la IA. */
  const [bbvaFuente, setBbvaFuente] = useState<MovimientoBBVA[]>([])
  /* Los que no se pudieron decidir solos. NO se importan sin que Elias los
     palomee: ni tirarlos ni meterlos en silencio es aceptable. */
  const [bbvaDudosos, setBbvaDudosos] = useState<Dudoso[]>([])
  const [dudososSi, setDudososSi] = useState<Set<number>>(new Set())
  const [bbvaNuevos, setBbvaNuevos] = useState<MovimientoBBVA[]>([])

  /* --- Supabase sync helpers --- */
  const toRow = (m: BankMovement) => ({
    id: m.id, fecha: m.fecha, concepto: m.concepto, referencia: m.referencia,
    monto: m.monto, tipo: m.tipo, saldo: m.saldo,
    categoria: m.categoria_sugerida || 'otro', proyecto: m.proyecto_sugerido || '',
    categoria_manual: m.categoria_manual || false, tipo_gasto: m.tipo_gasto || null,
    beneficiario: m.beneficiario || '', conciliado: m.conciliado,
    factura_match_id: m.factura_match_id || null, factura_match_info: m.factura_match_info || '',
    rfc_contraparte: m.rfc_contraparte || null, proyecto_codigo: m.proyecto_codigo || null,
    banco: m.banco || null, cuenta: m.cuenta || null,
    moneda: m.moneda || 'MXN',
    saldo_posterior: m.saldo_posterior ?? null,
    proveedor: m.proveedor || null, cliente: m.cliente || null,
    uuid_factura: m.uuid_factura || null, folio_serie: m.folio_serie || null,
    uso_cfdi: m.uso_cfdi || null, observaciones: m.observaciones || null,
    confianza_autodetect: m.confianza_autodetect || null,
    traspaso_usd_monto: m.traspaso_usd_monto ?? null,
    traspaso_pair_id: m.traspaso_pair_id || null,
    folio_spei: m.folio_spei || null, clabe_contraparte: m.clabe_contraparte || null,
    source: m.source || 'manual',
    concepto_detectado: m.concepto_detectado || null,
    beneficiario_id: m.beneficiario_id || null,
    beneficiario_tipo: m.beneficiario_tipo || null,
    texto_banco: m.texto_banco || null,
  })

  // Dedup key: cuenta+fecha+concepto+monto+tipo (matches DB unique index)
  const dedupKey = (m: { cuenta?: string; fecha: string; concepto: string; monto: number; tipo: string }) =>
    `${m.cuenta || ''}|${m.fecha}|${m.concepto}|${Math.round(m.monto * 100)}|${m.tipo}`

  const deduplicateAgainstExisting = (newMovs: BankMovement[]): BankMovement[] => {
    const existingKeys = new Set(bankMovements.map(m => dedupKey(m)))
    // Also dedup within the batch itself
    const seen = new Set<string>()
    return newMovs.filter(m => {
      const key = dedupKey(m)
      if (existingKeys.has(key) || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  const dbInsertMany = async (movements: BankMovement[]) => {
    if (movements.length === 0) return
    const rows = movements.map(toRow)
    // Batch in chunks of 50, use ignoreDuplicates to skip DB-level dupes
    for (let i = 0; i < rows.length; i += 50) {
      const chunk = rows.slice(i, i + 50)
      const { error } = await supabase.from('bank_movements').insert(chunk)
      // If unique constraint violation, fall back to one-by-one insert ignoring dupes
      if (error && error.code === '23505') {
        for (const row of chunk) {
          await supabase.from('bank_movements').insert(row).then(() => {}) // ignore individual dupe errors
        }
      }
    }
  }

  const dbDeleteMany = async (ids: string[]) => {
    if (ids.length === 0) return
    await supabase.from('bank_movements').delete().in('id', ids)
  }

  const dbUpdate = async (id: string, updates: Record<string, any>) => {
    await supabase.from('bank_movements').update(updates).eq('id', id)
  }

  const dbUpdateMany = async (ids: string[], updates: Record<string, any>) => {
    if (ids.length === 0) return
    await supabase.from('bank_movements').update(updates).in('id', ids)
  }

  const addManual = async () => {
    const monto = Math.abs(parseFloat(manual.monto) || 0)
    if (!manual.concepto.trim() || monto === 0) {
      alert('Llena concepto y monto antes de agregar.')
      return
    }
    // Ligar el movimiento a la cuenta activa (BBVA MXN/USD/Banorte) para que
    // aparezca en KPIs y tabla del tab actual.
    const acc = ACCOUNTS[activeAccount]
    // Si la fecha cae fuera del mes que se está viendo, avisar al user.
    // Usar monthDate (que sí existe en este scope) en vez de selectedMonth.
    const movMonth = manual.fecha.substring(0, 7)
    const viewingMonth = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`
    if (movMonth !== viewingMonth) {
      const proceed = confirm(
        `La fecha (${manual.fecha}) está en ${movMonth} pero estás viendo ${monthLabelCapitalized}.\n\n` +
        `El movimiento se va a guardar y aparecerá cuando navegues a ${movMonth}. ¿Continuar?`
      )
      if (!proceed) return
    }
    // Resolver nombre del proyecto desde la cotización vinculada (si hay)
    const linkedQuote = manual.quotation_id ? assignQuotations.find(q => q.id === manual.quotation_id) : null
    const linkedLead = manual.lead_id ? assignLeads.find(l => l.id === manual.lead_id) : null
    const newMov: BankMovement = {
      id: crypto.randomUUID(),
      fecha: manual.fecha,
      concepto: manual.concepto.trim(),
      referencia: '',
      monto,
      tipo: manual.tipo,
      saldo: 0,
      categoria_sugerida: manual.categoria,
      categoria_manual: true,
      proyecto_sugerido: linkedQuote?.name || linkedLead?.name || '',
      beneficiario: manual.beneficiario.trim(),
      conciliado: false,
      banco: acc.banco,
      cuenta: acc.cuenta,
      moneda: acc.moneda,
      source: 'manual',
      lead_id: manual.lead_id || undefined,
      quotation_id: manual.quotation_id || undefined,
    }
    setBankMovements(prev => [newMov, ...prev])
    dbInsertMany([newMov])
    setManual({ fecha: new Date().toISOString().substring(0, 10), concepto: '', beneficiario: '', monto: '', tipo: 'cargo', categoria: 'otro', lead_id: '', quotation_id: '' })
    setShowManual(false)
  }

  /* --- Auto-match movements with invoices ---
     Orden de prioridad:
     1. RFC exacto + monto con tolerancia 0.5%
     2. RFC exacto (sin importar monto — útil si es pago parcial)
     3. Monto exacto + dirección coherente (abono↔emitida, cargo↔recibida)
     4. Nombre similar + monto tolerancia 2%
     Devuelve el mejor match con un score del 0-100 para debugging. */
  const normalizeRfc = (s?: string) => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim()

  const findMatch = (m: BankMovement): { id: string; info: string; score: number } | null => {
    if (!invoices || invoices.length === 0) return null

    /* Filtro 1: dirección compatible. Excepción: recibos de nómina (tipo N) son emitidos pero el banco lo ve como cargo */
    const coherent = invoices.filter(inv => {
      if (inv.estado === 'cancelada') return false
      if (inv.conciliada) return false
      if (m.tipo === 'abono' && inv.direccion !== 'emitida') return false
      if (m.tipo === 'cargo' && inv.direccion !== 'recibida' && inv.tipo_comprobante !== 'N') return false
      return true
    })
    if (coherent.length === 0) return null

    /* HARD REQUIREMENT: monto exacto al centavo */
    const sameAmount = coherent.filter(inv => Math.abs(inv.total - m.monto) < 0.01)

    /* 1 candidato exacto: automatch directo */
    if (sameAmount.length === 1) {
      const inv = sameAmount[0]
      const who = inv.direccion === 'emitida' ? inv.receptor_nombre : inv.emisor_nombre
      const isNomina = inv.tipo_comprobante === 'N'
      return {
        id: inv.id,
        info: `${inv.serie}-${inv.folio} | ${who} | ${F(inv.total)}${isNomina ? ' | NOMINA' : ''}`,
        score: 100,
      }
    }

    /* 2+ candidatos exactos: ambigüedad - alertar al usuario */
    if (sameAmount.length > 1) {
      return {
        id: '',
        info: `${sameAmount.length} facturas con monto ${F(m.monto)} - elige una`,
        score: 50,
      }
    }

    /* 0 candidatos por monto: intentar match secundario por cuenta bancaria */
    const cuentaDetectada = m.cuenta_destino_detectada || m.clabe_contraparte || ''

    // Match por proveedor (cargos — pagos a proveedores)
    if (m.tipo === 'cargo' && assignSuppliers.length > 0 && (m.bnet_codigo_detectado || cuentaDetectada)) {
      const matchedSupplier = assignSuppliers.find(s => {
        if (m.bnet_codigo_detectado && s.bnet_codigo && s.bnet_codigo === m.bnet_codigo_detectado) return true
        if (cuentaDetectada && s.clabe && s.clabe === cuentaDetectada) return true
        if (cuentaDetectada && s.cuenta_bancaria && s.cuenta_bancaria === cuentaDetectada) return true
        return false
      })
      if (matchedSupplier) {
        const supplierInvs = matchedSupplier.rfc
          ? coherent.filter(inv => normalizeRfc(inv.emisor_rfc) === normalizeRfc(matchedSupplier.rfc!))
          : []
        return {
          id: '',
          info: `🏢 Proveedor: ${matchedSupplier.name}${supplierInvs.length > 0 ? ` (${supplierInvs.length} facturas)` : ''} - elige factura`,
          score: 30,
        }
      }
    }

    // Match por cliente (abonos — depósitos de clientes)
    if (m.tipo === 'abono' && assignClientes.length > 0 && cuentaDetectada) {
      const matchedCliente = assignClientes.find(c => {
        if (cuentaDetectada && c.clabe && c.clabe === cuentaDetectada) return true
        if (cuentaDetectada && c.cuenta_bancaria && c.cuenta_bancaria === cuentaDetectada) return true
        return false
      })
      if (matchedCliente) {
        const clienteName = matchedCliente.nombre_comercial || matchedCliente.razon_social
        const clienteInvs = matchedCliente.rfc
          ? coherent.filter(inv => normalizeRfc(inv.receptor_rfc) === normalizeRfc(matchedCliente.rfc!))
          : []
        return {
          id: '',
          info: `👤 Cliente: ${clienteName}${clienteInvs.length > 0 ? ` (${clienteInvs.length} facturas)` : ''} - elige factura`,
          score: 30,
        }
      }
    }

    // Match por empleado (cargos — transferencias de nómina)
    if (m.tipo === 'cargo' && assignEmpleados.length > 0 && cuentaDetectada) {
      const matchedEmp = assignEmpleados.find(e => {
        if (cuentaDetectada && e.clabe && e.clabe === cuentaDetectada) return true
        if (cuentaDetectada && e.cuenta && e.cuenta === cuentaDetectada) return true
        return false
      })
      if (matchedEmp) {
        // Check for nómina invoices matching this employee
        const nomInvs = invoices.filter(inv => inv.tipo_comprobante === 'N' && !inv.conciliada && Math.abs(inv.total - m.monto) < 0.01)
        if (nomInvs.length === 1) {
          const inv = nomInvs[0]
          return {
            id: inv.id,
            info: `💰 Nómina: ${matchedEmp.name} | ${inv.serie}-${inv.folio} | ${F(inv.total)}`,
            score: 90,
          }
        }
        return {
          id: '',
          info: `💰 Nómina: ${matchedEmp.name} | ${F(m.monto)}${nomInvs.length > 0 ? ` (${nomInvs.length} recibos)` : ''} - elige factura`,
          score: 40,
        }
      }
    }

    // Match genérico por concepto (busca nombre de proveedor/cliente/empleado en concepto del movimiento)
    if (m.concepto) {
      const conceptoLower = m.concepto.toLowerCase()
      // Buscar nombre de empleado en concepto (nómina por nombre)
      if (m.tipo === 'cargo') {
        const empByName = assignEmpleados.find(e => e.name && conceptoLower.includes(e.name.toLowerCase().split(' ')[0]))
        if (empByName) {
          return { id: '', info: `💰 Posible nómina: ${empByName.name} (por nombre en concepto)`, score: 20 }
        }
      }
    }

    return null
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * BENEFICIARIO — match contra catálogos suppliers/clientes/employees
   * ─────────────────────────────────────────────────────────────────────────
   * El extractor IA NO debe poner etiquetas tipo "SPEI nómina"/"Pagofactura"
   * en beneficiario. Ese campo es el actor REAL (persona/empresa). El concepto
   * descriptivo va en categoria_sugerida + concepto.
   */

  // Extrae código BNET (identificador del proveedor en BBVA) del concepto.
  // Formato típico BBVA: "PAGO CUENTA DE TERCERO/ 0006120240 BNET 0113569756 ..."
  //                                              ^^^^^^^^^^      ^^^^^^^^^^
  //                                              cuenta tercero   código BNET
  // El código BNET REAL es el número DESPUÉS de la palabra "BNET" — eso es lo
  // que coincide con suppliers.bnet_codigo (registrado en el alta de proveedor).
  const extractBnetFromConcepto = (concepto: string): string | null => {
    if (!concepto) return null
    // 1. PRIORIDAD: número DESPUÉS de "BNET" (el código BNET real del proveedor)
    const after = concepto.match(/\bBNET\s+(\d{8,12})\b/i)
    if (after) return after[1]
    // 2. Fallback: número en formato típico SPEI/traspaso
    const m2 = concepto.match(/\b(\d{10,18})\b/)
    if (m2) return m2[1]
    return null
  }

  // Extrae número de cuenta del tercero (el número ANTES de "BNET").
  // Coincide con suppliers.cuenta_bancaria o suppliers.clabe.
  const extractCuentaTerceroFromConcepto = (concepto: string): string | null => {
    if (!concepto) return null
    const before = concepto.match(/\b(\d{8,12})\s+BNET\b/i)
    if (before) return before[1]
    return null
  }

  // Auto-sugiere beneficiario para un movimiento — busca en catálogos
  const suggestBeneficiario = (m: BankMovement): { id: string; tipo: 'proveedor' | 'cliente' | 'empleado'; nombre: string; razon: string } | null => {
    // IMPORTANTE: re-extraer SIEMPRE del concepto. El campo bnet_codigo_detectado
    // del AI extractor histori puede tener la cuenta del tercero (número antes
    // de "BNET") confundida con el código BNET real (número después de "BNET").
    const bnetReal = extractBnetFromConcepto(m.concepto) || m.bnet_codigo_detectado || null
    const cuentaTercero = extractCuentaTerceroFromConcepto(m.concepto) || m.cuenta_destino_detectada || m.clabe_contraparte || null

    // 1. Si hay factura vinculada, usar su contraparte
    if (m.factura_match_id) {
      const inv = invoices.find(i => i.id === m.factura_match_id)
      if (inv) {
        if (m.tipo === 'cargo' && inv.emisor_rfc) {
          const sup = assignSuppliers.find(s => s.rfc && normalizeRfc(s.rfc) === normalizeRfc(inv.emisor_rfc!))
          if (sup) return { id: sup.id, tipo: 'proveedor', nombre: sup.name, razon: 'desde factura vinculada' }
        }
        if (m.tipo === 'abono' && inv.receptor_rfc) {
          const cli = assignClientes.find(c => c.rfc && normalizeRfc(c.rfc) === normalizeRfc(inv.receptor_rfc!))
          if (cli) return { id: cli.id, tipo: 'cliente', nombre: cli.nombre_comercial || cli.razon_social, razon: 'desde factura vinculada' }
        }
      }
    }

    // 2. Match por código BNET — primero en supplier_bank_accounts (tabla relacional
    //    donde están REALMENTE registrados los BNET — un supplier puede tener varias
    //    cuentas con distintos BNET). Después fallback a suppliers.bnet_codigo legacy.
    if (m.tipo === 'cargo' && bnetReal) {
      const acct = supplierAccounts.find(a => a.bnet_codigo && a.bnet_codigo === bnetReal)
      if (acct) {
        const sup = assignSuppliers.find(s => s.id === acct.supplier_id)
        if (sup) return { id: sup.id, tipo: 'proveedor', nombre: sup.name, razon: `código BNET ${bnetReal}${acct.etiqueta ? ` (${acct.etiqueta})` : ''}` }
      }
      const supLegacy = assignSuppliers.find(s => s.bnet_codigo && s.bnet_codigo === bnetReal)
      if (supLegacy) return { id: supLegacy.id, tipo: 'proveedor', nombre: supLegacy.name, razon: `código BNET ${bnetReal}` }
    }

    // 3. Match por cuenta bancaria (tercero — número ANTES de "BNET")
    //    Buscar tanto en supplier_bank_accounts como en suppliers directos
    if (cuentaTercero) {
      if (m.tipo === 'cargo') {
        const acct = supplierAccounts.find(a =>
          (a.clabe && a.clabe === cuentaTercero) || (a.cuenta_bancaria && a.cuenta_bancaria === cuentaTercero)
        )
        if (acct) {
          const sup = assignSuppliers.find(s => s.id === acct.supplier_id)
          if (sup) return { id: sup.id, tipo: 'proveedor', nombre: sup.name, razon: `cuenta ${cuentaTercero}` }
        }
        const sup = assignSuppliers.find(s => (s.clabe === cuentaTercero || s.cuenta_bancaria === cuentaTercero))
        if (sup) return { id: sup.id, tipo: 'proveedor', nombre: sup.name, razon: `cuenta ${cuentaTercero}` }
        const emp = assignEmpleados.find(e => (e.clabe === cuentaTercero || e.cuenta === cuentaTercero))
        if (emp) return { id: emp.id, tipo: 'empleado', nombre: emp.name, razon: `cuenta ${cuentaTercero}` }
      }
      if (m.tipo === 'abono') {
        const cli = assignClientes.find(c => (c.clabe === cuentaTercero || c.cuenta_bancaria === cuentaTercero))
        if (cli) return { id: cli.id, tipo: 'cliente', nombre: cli.nombre_comercial || cli.razon_social, razon: `cuenta ${cuentaTercero}` }
      }
    }

    // 4. Match por nombre en concepto (empleados nómina)
    if (m.tipo === 'cargo' && m.concepto) {
      const cl = m.concepto.toLowerCase()
      const emp = assignEmpleados.find(e => e.name && cl.includes(e.name.toLowerCase().split(' ')[0]) && e.name.toLowerCase().split(' ')[0].length > 3)
      if (emp) return { id: emp.id, tipo: 'empleado', nombre: emp.name, razon: 'nombre en concepto' }
    }

    return null
  }

  // Persiste asignación de beneficiario y actualiza state local
  const setBeneficiarioMov = async (movId: string, id: string | null, tipo: 'proveedor' | 'cliente' | 'empleado' | 'manual' | null, nombre: string | null) => {
    const upd: any = {
      beneficiario_id: id,
      beneficiario_tipo: tipo,
      beneficiario: nombre,  // siempre persistimos también el nombre para display rápido
    }
    const { error } = await supabase.from('bank_movements').update(upd).eq('id', movId)
    if (error) { console.error('[upd-benef]', error); alert('Error guardando beneficiario: ' + error.message); return }
    setBankMovements(prev => prev.map(x => x.id === movId
      ? { ...x, beneficiario_id: id || undefined, beneficiario_tipo: tipo || undefined, beneficiario: nombre || undefined }
      : x
    ))
  }

  // Auto-asignar beneficiarios masivamente — aplica suggestBeneficiario a todos
  // los movimientos sin beneficiario_id y persiste los matches.
  const [autoAsignando, setAutoAsignando] = useState(false)
  const autoAsignarBeneficiarios = async () => {
    const candidatos = bankMovements.filter(m => !m.beneficiario_id)
    if (candidatos.length === 0) { alert('No hay movimientos sin asignar.'); return }
    const matches: { mov: BankMovement; sug: NonNullable<ReturnType<typeof suggestBeneficiario>> }[] = []
    for (const m of candidatos) {
      const sug = suggestBeneficiario(m)
      if (sug && sug.id) matches.push({ mov: m, sug })
    }
    if (matches.length === 0) { alert(`Sin matches. ${candidatos.length} movimientos sin asignar pero ninguno coincide con el catálogo (BNET, cuenta, RFC o nombre).`); return }
    if (!confirm(`Auto-asignar ${matches.length} de ${candidatos.length} movimientos sin asignar?\n\nMatches por:\n- BNET/cuenta del catálogo\n- RFC desde factura vinculada\n- Nombre de empleado en concepto`)) return
    setAutoAsignando(true)
    try {
      // Persistir en batches de 50
      for (let i = 0; i < matches.length; i += 50) {
        const batch = matches.slice(i, i + 50)
        await Promise.all(batch.map(({ mov, sug }) =>
          supabase.from('bank_movements').update({
            beneficiario_id: sug.id,
            beneficiario_tipo: sug.tipo,
            beneficiario: sug.nombre,
          }).eq('id', mov.id)
        ))
      }
      // Refrescar state local
      const updatesById = new Map(matches.map(({ mov, sug }) => [mov.id, sug]))
      setBankMovements(prev => prev.map(m => {
        const sug = updatesById.get(m.id)
        return sug ? { ...m, beneficiario_id: sug.id, beneficiario_tipo: sug.tipo, beneficiario: sug.nombre } : m
      }))
      alert(`Listo. ${matches.length} beneficiarios asignados.`)
    } catch (err: any) {
      alert('Error: ' + (err.message || err))
    } finally {
      setAutoAsignando(false)
    }
  }

  /* --- Upload handler — usa edge function server-side /api/extract-bank-statement --- */
  const handleBankUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    setProcessing(true); setStatus('Leyendo archivo...')
    const ext = file.name.split('.').pop()?.toLowerCase()

    try {
      let kind: 'pdf' | 'text'
      let payload: string

      if (ext === 'pdf') {
        setStatus('Procesando PDF con AI...')
        kind = 'pdf'
        payload = await new Promise<string>((res, rej) => {
          const r = new FileReader()
          r.onload = () => res((r.result as string).split(',')[1])
          r.onerror = () => rej(new Error('Error leyendo PDF'))
          r.readAsDataURL(file)
        })
      } else {
        setStatus('Procesando archivo con AI...')
        kind = 'text'
        payload = await file.text()
      }

      const response = await fetch('/api/extract-bank-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, payload }),
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        const errMsg = errData.error || String(response.status)
        const isOverloaded = response.status === 529 || errMsg.toLowerCase().includes('overloaded') || errMsg.toLowerCase().includes('saturado')
        setStatus(isOverloaded
          ? '⚠ Claude API saturado. Espera 1-2 min y vuelve a subir el archivo.'
          : response.status === 504
            ? '⚠ El estado de cuenta es muy largo y se acabó el tiempo. Súbelo partido (por ejemplo, la mitad del mes en cada archivo).'
            : 'Error: ' + errMsg)
        setProcessing(false); return
      }

      const data = await response.json()
      if (!data.ok) {
        setStatus('Error: ' + (data.error || 'sin respuesta'))
        setProcessing(false); return
      }

      // Guarda el resultado del check de cuadre para mostrarlo al usuario
      setLastCheck(data.totals_check || null)

      const movements: any[] = Array.isArray(data.movements) ? data.movements : []
      if (movements.length === 0) {
        setStatus('No se encontraron movimientos')
        setProcessing(false); return
      }

      const banco = data.banco || ''
      const cuenta = data.cuenta || ''

      const newMovs: BankMovement[] = movements.map((m: any) => ({
        id: crypto.randomUUID(),
        fecha: m.fecha || '',
        concepto: m.concepto || '',
        referencia: m.referencia || '',
        monto: ((): number => { const v = m.monto; if (typeof v === 'number' && isFinite(v)) return Math.abs(v); if (typeof v === 'string') { let s = v.replace(/[\s$\u00a0]/g, ''); const lastDot = s.lastIndexOf('.'); const lastComma = s.lastIndexOf(','); if (lastDot >= 0 && lastComma >= 0) { if (lastDot > lastComma) { s = s.replace(/,/g, ''); } else { s = s.replace(/\./g, '').replace(',', '.'); } } else if (lastComma >= 0 && lastDot < 0) { const after = s.length - lastComma - 1; if (after === 2) { s = s.replace(',', '.'); } else { s = s.replace(/,/g, ''); } } const n = parseFloat(s); if (isFinite(n)) return Math.abs(n); } console.warn('[bank-parse] invalid monto:', v); return NaN; })(),
        tipo: m.tipo === 'abono' ? 'abono' : 'cargo',
        saldo: 0,
        categoria_sugerida: m.categoria || 'otro',
        proyecto_sugerido: m.proyecto_nombre || '',
        beneficiario: m.beneficiario || '',
        rfc_contraparte: m.rfc_contraparte || '',
        proyecto_codigo: m.proyecto_codigo || '',
        banco,
        cuenta,
        cuenta_destino_detectada: m.cuenta_destino_detectada || null,
        bnet_codigo_detectado: m.bnet_codigo_detectado || null,
        conciliado: false,
      }))

      // Validate amounts first
      const newMovs2 = newMovs.filter(n => isFinite(n.monto) && n.monto > 0)
      if (newMovs2.length < newMovs.length) { console.warn('[bank-parse] dropped', newMovs.length - newMovs2.length, 'movs with invalid monto') }

      // Deduplicate against DB: query bank_movements for THIS bank+account (ignore fecha to catch movements with shifted dates)
      let dbExisting: any[] = []
      if (newMovs2.length > 0) {
        const dbRes = await supabase
          .from('bank_movements')
          .select('id,fecha,monto,tipo,concepto,banco,cuenta')
          .eq('banco', banco)
          .eq('cuenta', cuenta)
        if (dbRes.error) { console.error('[bank-parse] dedupe query error:', dbRes.error) }
        dbExisting = (dbRes.data as any[]) || []
        console.log('[bank-parse] dedupe: querying DB returned', dbExisting.length, 'existing movs for', banco, cuenta)
      }

      // Helper: normalize concepto (collapse whitespace, uppercase) for safer comparison
      const normConcepto = (s: string) => (s || '').replace(/\s+/g, ' ').trim().toUpperCase()

      // Match key: monto + tipo + concepto normalizado (sin fecha, porque el TXT a veces cambia la fecha del mismo movimiento)
      const deduped = newMovs2.filter(n => {
        const nKey = normConcepto(n.concepto)
        return !dbExisting.some(e =>
          Math.abs(Number(e.monto) - n.monto) < 0.01 &&
          e.tipo === n.tipo &&
          normConcepto(e.concepto) === nKey
        )
      })

      const skipped = newMovs2.length - deduped.length
      if (skipped > 0) { console.warn('[bank-parse] skipped', skipped, 'duplicate movs already in DB') }
      const warningsMsg = (data.warnings && data.warnings.length > 0) ? ` · ${data.warnings.length} warning(s)` : ''
      if (deduped.length < newMovs.length) {
        setStatus(`✓ ${deduped.length} nuevos (${newMovs.length - deduped.length} duplicados)${warningsMsg}`)
      } else {
        setStatus(`✓ ${deduped.length} movimientos extraídos${warningsMsg}`)
      }
      setBankMovements([...deduped, ...dbExisting])
      dbInsertMany(deduped)
      setSelected(new Set())
    } catch (err) {
      setStatus('Error: ' + (err as Error).message)
    }
    setProcessing(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  /* --- Navegacion mensual (Conciliacion v2) --- */
  const now = new Date()
  const monthDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
  const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1)
  const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0, 23, 59, 59, 999)
  const monthLabel = monthDate.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' })
  const monthLabelCapitalized = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)
  const inSelectedMonth = (fechaStr: string | undefined) => {
    if (!fechaStr) return false
    // Forzar interpretación local: "2026-04-01" → "2026-04-01T00:00:00" (evita UTC shift)
    const s = fechaStr.length === 10 ? fechaStr + 'T00:00:00' : fechaStr.includes('T') ? fechaStr : fechaStr + 'T00:00:00'
    const d = new Date(s)
    if (isNaN(d.getTime())) return false
    return d >= monthStart && d <= monthEnd
  }

  /* --- Conciliacion v2: configuracion de cuentas --- */
  const ACCOUNTS = {
    'bbva-mxn':    { banco: 'BBVA',    moneda: 'MXN' as const, cuenta: '0118270236', label: 'BBVA MXN',    color: '#2563EB' },
    'bbva-usd':    { banco: 'BBVA',    moneda: 'USD' as const, cuenta: '0119196919', label: 'BBVA USD',    color: '#10B981' },
    'banorte-mxn': { banco: 'Banorte', moneda: 'MXN' as const, cuenta: '1263311182', label: 'Banorte MXN', color: '#DC2626' },
  }
  type AccountId = keyof typeof ACCOUNTS

  /* --- Helper: ultima fecha importada por cuenta --- */
  const getUltimaFechaCuenta = (accountId: AccountId): string | null => {
    const acc = ACCOUNTS[accountId]
    const movs = bankMovements.filter(m => m.banco === acc.banco && (m.moneda || 'MXN') === acc.moneda)
    if (movs.length === 0) return null
    const sorted = [...movs].sort((a, b) => b.fecha.localeCompare(a.fecha))
    return sorted[0].fecha
  }

  /* --- Conciliacion v2: cargar el Excel del portal NUEVO de BBVA ---
     BBVA cambió el portal: ya no da TXT, da .xlsx con otra forma (un solo
     Importe con signo en vez de columnas cargo/Abono, y sin saldo corrido).
     En vez de reescribir el importador, el Excel se traduce al mismo TSV de 5
     columnas que ya sabía procesar y de ahí todo sigue igual: la IA sigue
     sacando beneficiario, categoría, proyecto y RFC. Ver src/lib/bbvaExcel.ts */
  /* Lo que sigue despues de leer el archivo, sea Excel o PDF: son el MISMO
     documento de BBVA, asi que validan igual y deduplican igual. Una sola
     funcion para los dos — dos caminos con reglas distintas es como se empieza
     a diferir sin que nadie lo note. */
  const procesarLecturaBBVA = (
    lec: ReturnType<typeof leerHojaBBVA>,
    nombreArchivo: string,
    accountId: AccountId,
  ): boolean => {
    const acc = ACCOUNTS[accountId]
    if (lec.movimientos.length === 0) {
      setStatus('Error: ' + (lec.errores[0] || 'el archivo no trae movimientos'))
      return false
    }
    // Que no se importe el archivo de una cuenta en la pestana de otra.
    if (!cuentaCoincide(lec.meta.cuenta, acc.cuenta)) {
      setStatus(`Error: el archivo es de la cuenta ${lec.meta.cuenta}, y estas en ${acc.label} (${acc.cuenta}). Cambia de pestana o de archivo.`)
      return false
    }
    if (lec.meta.divisa && lec.meta.divisa.toUpperCase() !== acc.moneda) {
      setStatus(`Error: el archivo viene en ${lec.meta.divisa} y esta cuenta es ${acc.moneda}.`)
      return false
    }

    /* El dedup compara contra lo que YA esta en el ERP por la referencia del
       banco (AUT, BNET, numero de cuenta), no por el concepto — ese lo
       reescribe la IA y no es estable. Ver src/lib/bbvaDedup.ts: aflojar la
       llave a fecha+monto+tipo tiraria movimientos reales, porque en esta base
       hay 92 grupos que comparten esos tres datos y NO son duplicados. */
    const existentes: MovExistente[] = bankMovements
      .filter(m => m.banco === acc.banco && (m.moneda || 'MXN') === acc.moneda)
      .map(m => ({
        fecha: m.fecha, monto: m.monto, tipo: m.tipo, cuenta: m.cuenta,
        concepto: m.concepto, referencia: m.referencia, texto_banco: m.texto_banco,
      }))
    const c = clasificar(lec.movimientos, existentes, acc.cuenta)
    const resumen = resumir(lec.movimientos, c.nuevos)

    setBbvaFuente(lec.movimientos)
    setBbvaNuevos(c.nuevos)
    setBbvaDudosos(c.dudosos)
    setDudososSi(new Set())
    setXlsResumen({ ...resumen, meta: lec.meta, errores: lec.errores, archivo: nombreArchivo, dudosos: c.dudosos.length })

    if (c.nuevos.length === 0 && c.dudosos.length === 0) {
      setStatus(`El archivo trae ${resumen.total} movimientos y todos ya estan en el ERP: no hay nada nuevo que importar.`)
      setTxtPayload('')
      return false
    }
    // A partir de aqui es el mismo camino del TXT pegado.
    setTxtPayload(aTsvDelPortal(c.nuevos))
    setStatus(
      `${c.nuevos.length} movimientos nuevos de ${resumen.total} en el archivo` +
      (c.dudosos.length ? `, y ${c.dudosos.length} que no pude decidir solo (revisalos abajo)` : '') +
      '. Dale "Procesar con AI".')
    return true
  }

  /* --- Conciliacion v2: cargar el Excel del portal NUEVO de BBVA --- */
  const handleXlsBBVA = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !showTxtModal) return
    if (e.target) e.target.value = '' // permite volver a elegir el mismo archivo
    setProcessing(true)
    setStatus('Leyendo el Excel...')
    try {
      const XLSX: any = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs' as any)
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
      const hoja = wb.Sheets[wb.SheetNames[0]]
      const matriz: unknown[][] = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '', raw: false })
      procesarLecturaBBVA(leerHojaBBVA(matriz), file.name, showTxtModal as AccountId)
    } catch (err) {
      setStatus('Error leyendo el Excel: ' + (err as Error).message)
    }
    setProcessing(false)
  }

  /* --- Conciliacion v2: cargar el PDF "Listado de movimientos" de BBVA ---
     Es el mismo documento que el Excel, impreso. bbvaPdf.ts lo convierte en la
     misma matriz que entrega SheetJS y de ahi sigue el camino identico. */
  const handlePdfBBVA = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !showTxtModal) return
    if (e.target) e.target.value = ''
    setProcessing(true)
    setStatus('Leyendo el PDF...')
    try {
      const pdfjsLib = await loadPdfJs()
      const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise
      const matriz = matrizDesdePdf(await itemsDePdf(doc))
      procesarLecturaBBVA(leerHojaBBVA(matriz), file.name, showTxtModal as AccountId)
    } catch (err) {
      setStatus('Error leyendo el PDF: ' + (err as Error).message)
    }
    setProcessing(false)
  }

  /* Palomear un dudoso lo agrega al lote que se va a procesar. El TSV se
     vuelve a armar completo: asi lo que se manda a la IA es siempre lo que
     se ve en pantalla, sin un segundo camino que pueda desalinearse. */
  const alternarDudoso = (i: number) => {
    const sel = new Set(dudososSi)
    if (sel.has(i)) sel.delete(i); else sel.add(i)
    setDudososSi(sel)
    const extra = bbvaDudosos.filter((_, k) => sel.has(k)).map(d => d.mov)
    const lote = [...bbvaNuevos, ...extra].sort((a, b) => a.fecha.localeCompare(b.fecha))
    setTxtPayload(lote.length ? aTsvDelPortal(lote) : '')
    setStatus(`${lote.length} movimientos listos para procesar` + (sel.size ? ` (incluye ${sel.size} que marcaste a mano)` : ''))
  }

  /* --- Conciliacion v2: procesar TXT pegado (con chunking) --- */
  const handleTxtProcess = async () => {
    if (!showTxtModal) return
    if (!txtPayload.trim()) { setStatus('Pega el TXT antes de procesar'); return }
    const accountId = showTxtModal as AccountId
    const acc = ACCOUNTS[accountId]
    /* El corte por fecha es la proteccion del TXT pegado a mano, donde no hay
       nada contra lo que deduplicar. Si el lote vino del Excel o del PDF, NO
       se aplica: el dedup por referencia ya decidio uno por uno, y el corte
       volveria a tirar justo lo que aprobo — incluidos los dudosos que Elias
       palomeo, que por definicion caen en el rango ya importado. Un renglon
       que desaparece sin decirlo es el peor de los dos errores posibles.
       Lo que sigue protegiendo: deduplicateAgainstExisting y el indice unico. */
    const ultimaFecha = bbvaFuente.length ? null : getUltimaFechaCuenta(accountId)
    setProcessing(true)

    // Split into lines and chunk to avoid 504 timeouts
    const allLines = txtPayload.trim().split('\n')
    // Detect if first line is a header (contains "Día" or "Concepto" or "Saldo")
    const firstLine = allLines[0] || ''
    const hasHeader = /d[ií]a|concepto|saldo/i.test(firstLine)
    const header = hasHeader ? allLines[0] : ''
    const dataLines = hasHeader ? allLines.slice(1) : allLines

    const CHUNK_SIZE = 120 // lines per chunk — safe for <30s processing
    const chunks: string[][] = []
    for (let i = 0; i < dataLines.length; i += CHUNK_SIZE) {
      chunks.push(dataLines.slice(i, i + CHUNK_SIZE))
    }

    if (chunks.length === 0) { setStatus('No hay datos para procesar'); setProcessing(false); return }

    let allMovements: any[] = []
    let allWarnings: string[] = []
    let lastTotals: any = null
    let lastPeriodo: any = null

    for (let ci = 0; ci < chunks.length; ci++) {
      setStatus(`Procesando bloque ${ci + 1} de ${chunks.length}...`)
      const chunkText = (header ? header + '\n' : '') + chunks[ci].join('\n')
      try {
        const response = await fetch('/api/extract-bank-statement', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'txt-tabular',
            payload: chunkText,
            ultima_fecha_importada: ultimaFecha,
          }),
        })
        if (!response.ok) {
          const errData = await response.json().catch(() => ({}))
          setStatus(`Error en bloque ${ci + 1}: ` + (errData.error || String(response.status)))
          setProcessing(false); return
        }
        const data = await response.json()
        if (!data.ok) { setStatus(`Error en bloque ${ci + 1}: ` + (data.error || 'sin respuesta')); setProcessing(false); return }
        const movs: any[] = Array.isArray(data.movements) ? data.movements : []
        allMovements = allMovements.concat(movs)
        if (data.warnings) allWarnings = allWarnings.concat(data.warnings)
        if (data.totals_check) lastTotals = data.totals_check
        if (data.periodo) lastPeriodo = data.periodo
      } catch (err) {
        setStatus(`Error en bloque ${ci + 1}: ` + (err as Error).message)
        setProcessing(false); return
      }
    }

    if (allMovements.length === 0) { setStatus('No se encontraron movimientos nuevos'); setProcessing(false); return }
    setLastCheck(lastTotals)
    setTxtPreview(allMovements)
    setTxtSummary({ totals_check: lastTotals, warnings: allWarnings.length > 0 ? allWarnings : undefined, periodo: lastPeriodo })
    setStatus('Preview listo: ' + allMovements.length + ' movimientos (' + chunks.length + ' bloques procesados)')
    setProcessing(false)
  }

  /* --- Respaldo SIN IA para el Excel/PDF del portal nuevo ---
     El archivo de BBVA ya trae fecha, descripcion, concepto, importe y tipo
     separados: la IA solo agrega categoria, beneficiario y proyecto. Si la
     API de Claude no responde (o se acabo el limite mensual, como el
     31-oct-2026), se arma el preview directo del archivo:
       · concepto = "descripcion / concepto", igual al formato de siempre
       · categoria por las reglas de palabras clave (classifyConcepto)
       · lo demas lo completan los triggers al insertar: folio → OC/cotizacion
         → proyecto, categoria, tipo de gasto y beneficiario.
     Se marca confianza 'baja' para que se distingan en la revision. */
  const prepararSinIA = () => {
    if (!bbvaFuente.length) { setStatus('Error: el respaldo sin IA solo funciona con el Excel o PDF del portal nuevo.'); return }
    const extra = bbvaDudosos.filter((_, k) => dudososSi.has(k)).map(d => d.mov)
    const lote = [...bbvaNuevos, ...extra].sort((a, b) => a.fecha.localeCompare(b.fecha))
    if (lote.length === 0) { setStatus('No hay movimientos nuevos que importar.'); return }
    const movs = lote.map(f => {
      const concepto = [f.descripcion, f.concepto].map(x => (x || '').trim()).filter(Boolean).join(' / ')
      const cat = granularToNaturaleza(refineNominaCategory(classifyConcepto(concepto, f.tipo), false))
      return { fecha: f.fecha, concepto, monto: f.monto, tipo: f.tipo, categoria: cat, beneficiario: '', confianza_autodetect: 'baja' }
    })
    setTxtPreview(movs)
    setTxtSummary({ totals_check: null, warnings: ['Importado SIN IA: la categoria sale de las reglas por palabra clave y los folios de OC se ligan solos al guardar. Revisa beneficiario y proyecto de los que no traen folio.'], periodo: null })
    setStatus('Preview listo SIN IA: ' + movs.length + ' movimientos tomados directo del archivo de BBVA')
  }

  /* --- Conciliacion v2: confirmar importacion del TXT --- */
  const handleTxtConfirm = async () => {
    if (!showTxtModal || !txtPreview) return
    const accountId = showTxtModal as AccountId
    const acc = ACCOUNTS[accountId]
    const batchId = crypto.randomUUID()
    const newMovs: BankMovement[] = txtPreview.map((m: any) => ({
      id: crypto.randomUUID(),
      fecha: m.fecha || '',
      concepto: m.concepto || '',
      referencia: '',
      monto: ((): number => { const v = m.monto; if (typeof v === 'number' && isFinite(v)) return Math.abs(v); if (typeof v === 'string') { let s = v.replace(/[\s$\u00a0]/g, ''); const lastDot = s.lastIndexOf('.'); const lastComma = s.lastIndexOf(','); if (lastDot >= 0 && lastComma >= 0) { if (lastDot > lastComma) { s = s.replace(/,/g, ''); } else { s = s.replace(/\./g, '').replace(',', '.'); } } else if (lastComma >= 0 && lastDot < 0) { const after = s.length - lastComma - 1; if (after === 2) { s = s.replace(',', '.'); } else { s = s.replace(/,/g, ''); } } const n = parseFloat(s); if (isFinite(n)) return Math.abs(n); } console.warn('[bank-parse] invalid monto:', v); return NaN; })(),
      tipo: m.tipo === 'abono' ? 'abono' : 'cargo',
      saldo: 0,
      saldo_posterior: Number(m.saldo_posterior) || undefined,
      categoria_sugerida: m.categoria || 'otro',
      proyecto_sugerido: m.proyecto_nombre || '',
      beneficiario: m.beneficiario || '',
      rfc_contraparte: m.rfc_contraparte || '',
      proyecto_codigo: m.proyecto_codigo || '',
      banco: acc.banco,
      cuenta: acc.cuenta,
      moneda: acc.moneda,
      confianza_autodetect: m.confianza_autodetect || 'media',
      traspaso_usd_monto: Number(m.traspaso_usd_monto) || undefined,
      folio_spei: m.folio_spei || '',
      clabe_contraparte: m.clabe_contraparte || '',
      source: 'txt-tabular',
      conciliado: false,
    }))
    /* El texto del banco se pega al movimiento SOLO cuando no hay ambiguedad:
       si ese dia, por ese importe y de ese tipo hubo un solo movimiento en el
       archivo, es ese. Si hubo dos o mas, no se puede saber cual fue cual
       despues de que la IA los reescribio, y adivinar seria peor que dejarlo
       vacio: un texto crudo pegado al movimiento equivocado envenena el
       dedup de la proxima importacion. */
    if (bbvaFuente.length) {
      const porClave = new Map<string, MovimientoBBVA[]>()
      for (const f of bbvaFuente) {
        const k = `${f.fecha}|${Math.round(f.monto * 100)}|${f.tipo}`
        const a = porClave.get(k); if (a) a.push(f); else porClave.set(k, [f])
      }
      for (const m of newMovs) {
        const g = porClave.get(`${m.fecha}|${Math.round(m.monto * 100)}|${m.tipo}`)
        if (g && g.length === 1) m.texto_banco = `${g[0].descripcion} / ${g[0].concepto}`.trim()
      }
    }
    // Dedup against existing movements before inserting
    const deduped = deduplicateAgainstExisting(newMovs)
    const skipped = newMovs.length - deduped.length
    if (deduped.length === 0) {
      setStatus(`Todos los ${newMovs.length} movimientos ya existían — no se importó nada`)
      setShowTxtModal(null); setTxtPayload(''); setTxtPreview(null); setTxtSummary(null)
      return
    }
    setBankMovements(prev => [...deduped, ...prev])
    await dbInsertMany(deduped)
    setStatus(`Importados ${deduped.length} movimientos a ${acc.label}` + (skipped > 0 ? ` (${skipped} duplicados omitidos)` : ''))
    setShowTxtModal(null)
    setTxtPayload('')
    setTxtPreview(null)
    setTxtSummary(null)
  }

  /* --- Conciliacion v2: filtros y derivados por cuenta activa + mes seleccionado --- */
  const activeAcc = ACCOUNTS[activeAccount]
  // TOTAL por cuenta (sin filtro de mes, para el contador del tab selector)
  const movsCuentaTotal = bankMovements.filter(m => m.banco === activeAcc.banco && (m.moneda || 'MXN') === activeAcc.moneda)
  // FILTRADOS por cuenta + mes seleccionado (para KPIs y tabla)
  const movsCuenta = movsCuentaTotal.filter(m => inSelectedMonth(m.fecha))
  const cargosCuenta = movsCuenta.filter(m => m.tipo === 'cargo').reduce((s, m) => s + m.monto, 0)
  const abonosCuenta = movsCuenta.filter(m => m.tipo === 'abono').reduce((s, m) => s + m.monto, 0)
  const conciliadosCuenta = movsCuenta.filter(m => m.conciliado).length

  /* --- Excel export --- */
  const CFDI_LABELS: Record<string, string> = { I: 'Ingreso', E: 'Egreso', T: 'Traslado', P: 'Pago', N: 'Nómina' }
  const CAT_LABELS: Record<string, string> = { proveedor: 'Proveedor', proveedor_obra: 'Proveedor Obra', cobro_cliente: 'Cobro Cliente', nomina: 'Nómina', impuestos: 'Impuestos', comision: 'Comisión Bancaria', traspaso: 'Traspaso', traspaso_interno: 'Traspaso Interno', prestamo: 'Préstamo', suscripcion: 'Suscripción', gasto_operativo: 'Gasto Operativo', otro: 'Otro' }
  const [exporting, setExporting] = useState(false)

  async function exportExcel() {
    setExporting(true)
    try {
      // Load SheetJS from CDN if not already loaded
      if (!(window as any).XLSX) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script')
          s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
          s.onload = () => resolve()
          s.onerror = () => reject(new Error('No se pudo cargar la librería XLSX'))
          document.head.appendChild(s)
        })
      }
      const XLSX = (window as any).XLSX

      // Build lookup maps
      const supplierMap = new Map(assignSuppliers.map(s => [s.id, s.name]))
      const clienteMap = new Map(assignClientes.map(c => [c.id, c.razon_social || c.nombre_comercial || '']))
      const poMap = new Map(assignPOs.map(p => [p.id, p]))
      const leadMap = new Map(assignLeads.map(l => [l.id, l.name]))
      const quotMap = new Map(assignQuotations.map(q => [q.id, q.name]))

      // All movements for this month+account
      const rows = movsCuenta.map(m => {
        // Find linked invoices via conciliacion_links
        const links = concLinks.filter(l => l.bank_movement_id === m.id)
        const linkedInvs = links.map(l => invoices.find(i => i.id === l.invoice_id)).filter(Boolean) as Invoice[]
        const firstInv = linkedInvs[0] as Invoice | undefined
        // Un movimiento puede traer varias facturas: se listan TODAS, sin repetir
        const unicos = (xs: string[]) => Array.from(new Set(xs.map(x => (x || '').trim()).filter(x => !!x)))

        // Multi-moneda: si alguno de los links tiene tc_aplicado, mostrarlo
        const linkConTc = links.find(l => l.tc_aplicado && l.tc_aplicado > 0)
        const tcAplicado = linkConTc?.tc_aplicado || ''
        const montoEnMonedaFactura = linkConTc?.monto_en_moneda_factura || ''
        const monedaFactura = linkConTc ? (firstInv?.moneda || '') : ''

        // PO info
        const po = m.purchase_order_id ? poMap.get(m.purchase_order_id) : null

        // Proveedor: from movement field, or linked invoice emisor (if recibida), or PO supplier
        let proveedor = m.proveedor || ''
        if (!proveedor) proveedor = unicos(linkedInvs.filter(i => i.direccion === 'recibida').map(i => i.emisor_nombre || '')).join(', ')
        if (!proveedor && po?.supplier_id) proveedor = supplierMap.get(po.supplier_id) || ''

        // Cliente: from movement field, or linked invoice receptor (if emitida)
        let cliente = m.cliente || ''
        if (!cliente) cliente = unicos(linkedInvs.filter(i => i.direccion === 'emitida').map(i => i.receptor_nombre || '')).join(', ')

        // Proyecto: from lead or quotation assignment, or movement field
        let proyecto = ''
        if (m.lead_id) proyecto = leadMap.get(m.lead_id) || ''
        if (!proyecto && m.quotation_id) proyecto = quotMap.get(m.quotation_id) || ''
        if (!proyecto) proyecto = m.proyecto_sugerido || m.proyecto_codigo || ''

        // Factura number: from movement or linked invoice
        const numFactura = linkedInvs.length > 0
          ? unicos(linkedInvs.map(i => `${i.serie || ''}${i.folio || ''}`)).join(', ')
          : (m.folio_serie || '')

        // UUID: from movement or linked invoice
        const uuid = unicos([...linkedInvs.map(i => i.uuid || ''), m.uuid_factura || '']).join(', ')

        // UUID relacionado: from linked invoice
        const uuidRelacionado = unicos(linkedInvs.flatMap(i => (i.uuids_relacionados && i.uuids_relacionados.length > 0) ? i.uuids_relacionados : [i.uuid_relacionado || ''])).join(', ')

        // Tipo de factura
        const tipoFactura = unicos(linkedInvs.map(i => CFDI_LABELS[i.tipo_comprobante] || i.tipo_comprobante || '')).join(', ')

        // Uso CFDI
        const usoCfdi = m.uso_cfdi || unicos(linkedInvs.map(i => i.receptor_uso_cfdi || '')).join(', ')

        // Tipo de gasto
        const tipoGasto = CAT_LABELS[m.categoria_sugerida || ''] || m.categoria_sugerida || 'Otro'

        return {
          'Fecha': m.fecha || '',
          'Tipo': m.tipo === 'cargo' ? 'Egreso' : 'Ingreso',
          'Monto': m.monto || 0,
          'Moneda': m.moneda || 'MXN',
          'Descripción': m.concepto || '',
          'Proveedor': proveedor,
          'Cliente': cliente,
          'Proyecto': proyecto,
          'No. Factura': numFactura,
          'No. Orden de Compra': po ? folioOC(po) : '',
          'Facturas vinculadas': linkedInvs.length,
          'UUID': uuid,
          'UUID Relacionado': uuidRelacionado,
          'Tipo de Factura': tipoFactura,
          'Uso de CFDI': usoCfdi,
          'Tipo de Gasto': tipoGasto,
          'Conciliado': m.conciliado ? 'Sí' : 'No',
          'Banco': m.banco || '',
          'Cuenta': m.cuenta || '',
          'Beneficiario': m.beneficiario || '',
          'TC Aplicado': tcAplicado,
          'Monto Factura (mon. factura)': montoEnMonedaFactura,
          'Moneda Factura': monedaFactura,
          'Comentarios': m.observaciones || '',
        }
      })

      const ws = XLSX.utils.json_to_sheet(rows)

      // Column widths
      ws['!cols'] = [
        { wch: 12 }, // Fecha
        { wch: 8 },  // Tipo
        { wch: 14 }, // Monto
        { wch: 6 },  // Moneda
        { wch: 40 }, // Descripción
        { wch: 30 }, // Proveedor
        { wch: 30 }, // Cliente
        { wch: 25 }, // Proyecto
        { wch: 15 }, // No. Factura
        { wch: 18 }, // No. OC
        { wch: 10 }, // Facturas vinculadas
        { wch: 60 }, // UUID
        { wch: 60 }, // UUID Relacionado
        { wch: 12 }, // Tipo Factura
        { wch: 12 }, // Uso CFDI
        { wch: 18 }, // Tipo Gasto
        { wch: 10 }, // Conciliado
        { wch: 10 }, // Banco
        { wch: 14 }, // Cuenta
        { wch: 25 }, // Beneficiario
        { wch: 10 }, // TC Aplicado
        { wch: 18 }, // Monto Factura (mon. factura)
        { wch: 14 }, // Moneda Factura
        { wch: 50 }, // Comentarios
      ]

      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Conciliación')
      const yyyy = monthDate.getFullYear()
      const mm = String(monthDate.getMonth() + 1).padStart(2, '0')
      XLSX.writeFile(wb, `Conciliacion_${activeAcc.label.replace(/\s/g, '_')}_${yyyy}-${mm}.xlsx`)
    } catch (err) {
      console.error('Export error:', err)
      alert('Error al exportar: ' + (err as Error).message)
    } finally {
      setExporting(false)
    }
  }

  /* --- Selection helpers --- */
  // Conciliacion v2: filtrar PRIMERO por cuenta activa, luego por estado
  const getMovColValue = (m: BankMovement, col: string): string => {
    switch (col) {
      case 'beneficiario': return m.beneficiario || ''
      case 'proyecto': return m.proyecto_sugerido || m.proyecto_codigo || ''
      case 'categoria': return m.categoria_sugerida || 'otro'
      case 'tipo': return m.tipo === 'cargo' ? 'Cargo' : 'Abono'
      default: return ''
    }
  }

  const preFilteredMovs = bankMovements
    .filter(m => m.banco === activeAcc.banco && (m.moneda || 'MXN') === activeAcc.moneda)
    .filter(m => inSelectedMonth(m.fecha))
    .filter(m => filtro === 'todos' ? true : filtro === 'pendientes' ? !m.conciliado : m.conciliado)

  const filtered = concColFilters.applyFilters(preFilteredMovs, getMovColValue)
  const allSelected = filtered.length > 0 && filtered.every(m => selected.has(m.id))
  const toggleAll = () => {
    if (allSelected) { setSelected(new Set()) }
    else { setSelected(new Set(filtered.map(m => m.id))) }
  }
  const toggleOne = (id: string) => {
    const next = new Set(selected)
    next.has(id) ? next.delete(id) : next.add(id)
    setSelected(next)
  }
  const deleteSelected = () => {
    if (selected.size === 0) return
    const ids = Array.from(selected)
    setBankMovements(prev => prev.filter(m => !selected.has(m.id)))
    dbDeleteMany(ids)
    setSelected(new Set())
  }
  const conciliarSelected = () => {
    if (selected.size === 0) return
    const ids = Array.from(selected)
    setBankMovements(prev => prev.map(m => selected.has(m.id) ? { ...m, conciliado: true } : m))
    dbUpdateMany(ids, { conciliado: true })
    setSelected(new Set())
  }

  /* --- Toggle conciliar one --- */
  const toggleConciliar = (id: string) => {
    const mov = bankMovements.find(m => m.id === id)
    const newVal = !mov?.conciliado
    setBankMovements(prev => prev.map(m => m.id === id ? { ...m, conciliado: newVal } : m))
    dbUpdate(id, { conciliado: newVal })
  }



  /* --- KPIs --- */
  const totalCargos = bankMovements.filter(m => m.tipo === 'cargo').reduce((s, m) => s + m.monto, 0)
  const totalAbonos = bankMovements.filter(m => m.tipo === 'abono').reduce((s, m) => s + m.monto, 0)
  const conciliados = bankMovements.filter(m => m.conciliado).length

  /* --- Project summary --- */
  const projectMap = new Map<string, { cargos: number; abonos: number; count: number }>()
  bankMovements.forEach(m => {
    const proy = m.proyecto_sugerido || 'Sin proyecto'
    const cur = projectMap.get(proy) || { cargos: 0, abonos: 0, count: 0 }
    cur.count++
    if (m.tipo === 'cargo') cur.cargos += m.monto; else cur.abonos += m.monto
    projectMap.set(proy, cur)
  })

  const catColors: Record<string, string> = { ...CATEGORIA_COLORS, nomina: '#A78BFA', proveedor: '#D97706', cobro_cliente: '#10B981', impuestos: '#DC2626', comision: '#6B7280', traspaso: '#2563EB', prestamo: '#06B6D4', suscripcion: '#EC4899', otro: '#555' }
  const chkStyle: React.CSSProperties = { width: 15, height: 15, accentColor: '#10B981', cursor: 'pointer' }

  const genCell: React.CSSProperties = { padding: '5px 8px', borderBottom: '1px solid #1a1a1a', verticalAlign: 'middle' }
  return (
    <div>
      {/* ─── Vista general de movimientos por proyecto (todas las fechas) ─── */}
      {showGeneral && (
        <div onClick={() => setShowGeneral(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', zIndex: 9998, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: isMobile ? 0 : '20px', overflow: 'auto' }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#0f0f0f', border: '1px solid #222', borderRadius: isMobile ? 0 : 12, width: '100%', maxWidth: 1240, display: 'flex', flexDirection: 'column' }}>
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid #222', flexWrap: 'wrap' }}>
              <Search size={16} style={{ color: '#60A5FA' }} />
              <div style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>Movimientos por proyecto</div>
              <span style={{ fontSize: 11, color: '#666' }}>todas las cuentas · todos los meses y años</span>
              <button onClick={() => setShowGeneral(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#888', cursor: 'pointer' }}><X size={18} /></button>
            </div>

            {/* Filtros */}
            <div style={{ padding: '12px 16px', borderBottom: '1px solid #1e1e1e', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input value={genSearch} onChange={e => setGenSearch(e.target.value)} placeholder="Buscar concepto, beneficiario, monto…" style={{ flex: '1 1 220px', minWidth: 180, padding: '6px 10px', background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 6, color: '#ddd', fontSize: 12, fontFamily: 'inherit', outline: 'none' }} />
              <select value={genProy} onChange={e => setGenProy(e.target.value)} style={{ padding: '6px 10px', background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 6, color: '#ddd', fontSize: 11, fontFamily: 'inherit', maxWidth: 320 }}>
                <option value="">Todos los proyectos</option>
                <option value="__none__">— Sin proyecto —</option>
                {genProyectos.map(p => <option key={p.name} value={p.name}>{p.name} ({p.count}{p.linked < p.count ? ` · ${p.count - p.linked} sin ligar` : ' ✓'})</option>)}
              </select>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['todos', 'abono', 'cargo'] as const).map(t => (
                  <button key={t} onClick={() => setGenTipo(t)} style={{ padding: '5px 10px', fontSize: 11, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', borderRadius: 6, border: '1px solid ' + (genTipo === t ? '#3B82F6' : '#2a2a2a'), background: genTipo === t ? '#3B82F622' : 'transparent', color: genTipo === t ? '#60A5FA' : '#888' }}>{t === 'todos' ? 'Todos' : t === 'abono' ? 'Abonos' : 'Cargos'}</button>
                ))}
              </div>
              <div style={{ width: 220 }}>
                <SearchSelect
                  value={genBenefFiltro}
                  options={[{ id: '__none__', label: '— Sin beneficiario —' }, ...benefOpciones.map(o => ({ id: o.id, label: o.label }))]}
                  placeholder="Filtrar por beneficiario…"
                  onChange={v => setGenBenefFiltro(v)} />
              </div>
              <span style={{ marginLeft: 'auto', fontSize: 11, color: '#666' }}>{genFiltered.length} movimiento(s)</span>
            </div>

            {/* Barra de asignación masiva */}
            <div style={{ padding: '10px 16px', borderBottom: '1px solid #1e1e1e', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: '#121212' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#ccc', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={genFiltered.length > 0 && genFiltered.every(m => genSel.has(m.id))} onChange={e => setGenSel(e.target.checked ? new Set(genFiltered.map(m => m.id)) : new Set())} style={{ accentColor: '#10B981' }} />
                {genSel.size > 0 ? `${genSel.size} seleccionado(s)` : 'Seleccionar todos'}
              </label>
              <span style={{ fontSize: 11, color: '#555' }}>→ reasignar a:</span>
              <div style={{ width: 190 }}><SearchSelect value={genBulkLead} options={assignLeads.map(l => ({ id: l.id, label: l.name + (l.company ? ` · ${l.company}` : '') }))} placeholder="Lead destino…" onChange={v => { setGenBulkLead(v); setGenBulkQuote('') }} /></div>
              <div style={{ width: 220 }}><SearchSelect value={genBulkQuote} disabled={!genBulkLead} options={paraConciliar(assignQuotations.filter(q => q.lead_id === genBulkLead)).map(q => ({ id: q.id, label: q.name }))} placeholder={genBulkLead ? 'Contrato destino…' : 'Elige lead primero'} onChange={v => setGenBulkQuote(v)} /></div>
              <button disabled={savingGen || genSel.size === 0} onClick={bulkAsignarGeneral} style={{ padding: '6px 12px', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: (savingGen || genSel.size === 0) ? 'default' : 'pointer', borderRadius: 6, border: '1px solid #10B98155', background: genSel.size ? '#10B98122' : '#161616', color: genSel.size ? '#10B981' : '#555', whiteSpace: 'nowrap' }}>{savingGen ? 'Asignando…' : `Asignar ${genSel.size || ''}`}</button>
            </div>

            {/* Barra de beneficiario masivo — el autodetect se equivoca seguido y
                sin beneficiario correcto no hay estado de cuenta de proveedor. */}
            <div style={{ padding: '10px 16px', borderBottom: '1px solid #1e1e1e', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: '#121212' }}>
              <span style={{ fontSize: 11, color: '#555', whiteSpace: 'nowrap' }}>Beneficiario de los seleccionados:</span>
              <div style={{ width: 260 }}>
                <SearchSelect value={genBulkBenef} options={benefOpciones.map(o => ({ id: o.id, label: o.label }))} placeholder="Proveedor / cliente / empleado…" onChange={v => setGenBulkBenef(v)} />
              </div>
              <button disabled={savingBenef || genSel.size === 0 || !genBulkBenef} onClick={async () => {
                const opt = benefOpciones.find(o => o.id === genBulkBenef)
                if (!opt) return
                if (!confirm(`Poner a ${opt.nombre} como beneficiario de ${genSel.size} movimiento(s)?`)) return
                const ok = await aplicarBeneficiario(Array.from(genSel), genBulkBenef)
                if (ok) setGenSel(new Set())
              }} style={{ padding: '6px 12px', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: (savingBenef || !genSel.size || !genBulkBenef) ? 'default' : 'pointer', borderRadius: 6, border: '1px solid #D9A44155', background: (genSel.size && genBulkBenef) ? '#D9A44122' : '#161616', color: (genSel.size && genBulkBenef) ? '#D9A441' : '#555', whiteSpace: 'nowrap' }}>{savingBenef ? 'Guardando…' : `Asignar beneficiario ${genSel.size || ''}`}</button>
              <button disabled={savingBenef || genSel.size === 0} onClick={async () => {
                const ok = await aplicarBeneficiario(Array.from(genSel), '')
                if (ok) setGenSel(new Set())
              }} title="Dejar sin beneficiario los movimientos seleccionados" style={{ padding: '6px 10px', fontSize: 11, fontFamily: 'inherit', cursor: (savingBenef || !genSel.size) ? 'default' : 'pointer', borderRadius: 6, border: '1px solid #2a2a2a', background: 'transparent', color: genSel.size ? '#888' : '#444', whiteSpace: 'nowrap' }}>Quitar</button>
              <label title="Al corregir un proveedor, guarda en su ficha el BNET o la cuenta que traía el concepto, para que los próximos movimientos se detecten solos" style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: '#888', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={genAprender} onChange={e => setGenAprender(e.target.checked)} style={{ accentColor: '#D9A441' }} />
                Aprender la cuenta bancaria
              </label>
            </div>

            {/* Tabla */}
            <div style={{ overflow: 'auto', maxHeight: isMobile ? '70vh' : '60vh' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: '#161616', position: 'sticky', top: 0, zIndex: 1 }}>
                  {['', 'Fecha', 'Cuenta', 'Concepto', 'Monto', 'Beneficiario', 'Proyecto (indicador)', 'Lead', 'Cotización', 'Reasignar'].map((h, i) => (<th key={i} style={{ padding: '6px 8px', fontSize: 9, fontWeight: 600, color: '#555', textTransform: 'uppercase', textAlign: h === 'Monto' ? 'right' : 'left', borderBottom: '1px solid #222', whiteSpace: 'nowrap' }}>{h}</th>))}
                </tr></thead>
                <tbody>
                  {genFiltered.slice(0, 400).map(m => {
                    const rowLead = genRowLead[m.id] ?? m.lead_id ?? ''
                    const rowQuote = genRowQuote[m.id] ?? m.quotation_id ?? ''
                    return (
                      <tr key={m.id} style={{ background: genSel.has(m.id) ? '#12251d' : 'transparent' }}>
                        <td style={genCell}><input type="checkbox" checked={genSel.has(m.id)} onChange={() => setGenSel(prev => { const n = new Set(prev); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n })} style={{ accentColor: '#10B981' }} /></td>
                        <td style={{ ...genCell, whiteSpace: 'nowrap', color: '#999', fontSize: 10 }}>{formatDate(m.fecha)}</td>
                        <td style={{ ...genCell, fontSize: 10, color: '#888', whiteSpace: 'nowrap' }}>{m.banco || '—'}{m.moneda === 'USD' ? ' · USD' : ''}</td>
                        <td style={{ ...genCell, fontSize: 11, color: '#ccc', maxWidth: 240 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.concepto || '—'}</div>{m.concepto_detectado && !m.beneficiario_id ? <div style={{ fontSize: 9, color: '#555', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>detectado: {m.concepto_detectado}</div> : null}</td>
                        <td style={{ ...genCell, textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap', color: m.tipo === 'abono' ? '#10B981' : '#DC2626' }}>{m.tipo === 'abono' ? '+' : '−'}{F(m.monto)}</td>
                        <td style={{ ...genCell, minWidth: 190 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <div style={{ width: 180 }}>
                              <SearchSelect
                                value={benefKeyDeMov(m)}
                                options={benefOpciones.map(o => ({ id: o.id, label: o.label }))}
                                placeholder={m.beneficiario ? m.beneficiario : 'Sin beneficiario…'}
                                onChange={async v => { await aplicarBeneficiario([m.id], v) }} />
                            </div>
                            {/* Texto suelto sin ficha: sirve de pista pero NO suma en el
                                estado de cuenta, así que se marca en ámbar. */}
                            {!m.beneficiario_id && m.beneficiario && (
                              <div style={{ fontSize: 9, color: '#D9A441' }} title="Texto sin ficha de catálogo: no suma en el estado de cuenta del proveedor">⚠ {m.beneficiario} · sin ficha</div>
                            )}
                          </div>
                        </td>
                        <td style={{ ...genCell, fontSize: 10, color: proyOf(m) ? '#D9A441' : '#555', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{proyOf(m) || '—'}</td>
                        <td style={{ ...genCell, fontSize: 10, color: m.lead_id ? '#8FA9FF' : '#555', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{leadNameOf(m.lead_id) || (m.lead_id ? '(lead)' : '—')}</td>
                        <td style={{ ...genCell, fontSize: 10, color: m.quotation_id ? '#10B981' : '#555', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{quoteNameOf(m.quotation_id) || (m.quotation_id ? '(cotización)' : '—')}</td>
                        <td style={{ ...genCell, minWidth: 340 }}>
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            <div style={{ width: 130 }}><SearchSelect value={rowLead} options={assignLeads.map(l => ({ id: l.id, label: l.name }))} placeholder="Lead…" onChange={v => { setGenRowLead(p => ({ ...p, [m.id]: v })); setGenRowQuote(p => ({ ...p, [m.id]: '' })) }} /></div>
                            <div style={{ width: 145 }}><SearchSelect value={rowQuote} disabled={!rowLead} options={paraConciliar(assignQuotations.filter(q => q.lead_id === rowLead), rowQuote).map(q => ({ id: q.id, label: q.name + etiquetaElegible(q as any) }))} placeholder={rowLead ? 'Contrato…' : 'Lead primero'} onChange={v => setGenRowQuote(p => ({ ...p, [m.id]: v }))} /></div>
                            <button onClick={async () => { const ok = await asignarMovGeneral(m.id, rowLead, rowQuote, rowQuote ? quoteNameOf(rowQuote) : undefined); if (ok) { setGenRowLead(p => { const n = { ...p }; delete n[m.id]; return n }); setGenRowQuote(p => { const n = { ...p }; delete n[m.id]; return n }) } }} disabled={!rowLead && !rowQuote} title="Guardar el vínculo de este movimiento" style={{ padding: '4px 8px', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: (rowLead || rowQuote) ? 'pointer' : 'default', borderRadius: 5, border: '1px solid #10B98155', background: (rowLead || rowQuote) ? '#10B98122' : '#161616', color: (rowLead || rowQuote) ? '#10B981' : '#555' }}>✓</button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                  {genFiltered.length === 0 && <tr><td colSpan={10} style={{ padding: 30, textAlign: 'center', color: '#555', fontSize: 12 }}>No hay movimientos con esos filtros.</td></tr>}
                </tbody>
              </table>
              {genFiltered.length > 400 && <div style={{ padding: '8px 16px', fontSize: 10, color: '#666', textAlign: 'center' }}>Mostrando 400 de {genFiltered.length}. Afina el filtro para ver el resto.</div>}
            </div>
          </div>
        </div>
      )}
      {showEdoProv && <EstadoCuentaProveedor onClose={() => setShowEdoProv(false)} />}

      {/* ─── Reporte de ingresos y egresos por proyecto (desglose por cotización) ─── */}
      {showReport && (() => {
        const leadName = leadNameOf(repLead)
        const norm = (qid: any, fecha: any, concepto: any, detalle: any, monto: number, moneda: any, dir: 'ingreso' | 'egreso', fuente: string) =>
          ({ quotation_id: qid || '', fecha: fecha || '', concepto: concepto || '', detalle: detalle || '', monto: monto || 0, moneda: (moneda === 'USD' ? 'USD' : 'MXN'), dir, fuente })
        const repBank = repLead ? bankMovements.filter(m => m.lead_id === repLead).map(m => norm(m.quotation_id, m.fecha, m.beneficiario || m.concepto, m.concepto, m.monto || 0, m.moneda || 'MXN', m.tipo === 'abono' ? 'ingreso' : 'egreso', 'Banco')) : []
        const repEfec = repLead ? repCash.map((c: any) => norm(c.quotation_id, c.fecha, c.persona || c.concepto, c.concepto, Number(c.monto) || 0, c.moneda || 'MXN', c.direccion === 'ingreso' ? 'ingreso' : 'egreso', 'Efectivo')) : []
        const repAll = [...repBank, ...repEfec]
        const quotesLead = noArchivada(assignQuotations.filter(q => q.lead_id === repLead))
        const baseGroups = [...quotesLead.map(q => ({ id: q.id, name: q.name })), { id: '', name: 'Sin cotización asignada' }]
        const repGroups = baseGroups.map(g => {
          const items = repAll.filter(r => (r.quotation_id || '') === g.id).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
          const sum = (dir: string, cur: string) => items.filter(r => r.dir === dir && r.moneda === cur).reduce((s, r) => s + r.monto, 0)
          return { ...g, items, ingMXN: sum('ingreso', 'MXN'), egrMXN: sum('egreso', 'MXN'), ingUSD: sum('ingreso', 'USD'), egrUSD: sum('egreso', 'USD') }
        }).filter(g => g.items.length > 0)
        const T = { ingMXN: repGroups.reduce((s, g) => s + g.ingMXN, 0), egrMXN: repGroups.reduce((s, g) => s + g.egrMXN, 0), ingUSD: repGroups.reduce((s, g) => s + g.ingUSD, 0), egrUSD: repGroups.reduce((s, g) => s + g.egrUSD, 0) }
        const hasUSD = T.ingUSD > 0 || T.egrUSD > 0
        const money = (n: number, color: string) => <span style={{ color, fontWeight: 600 }}>{F(n)}</span>
        return (
          <div onClick={() => setShowReport(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', zIndex: 9998, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: isMobile ? 0 : '20px', overflow: 'auto' }}>
            <div onClick={e => e.stopPropagation()} style={{ background: '#0f0f0f', border: '1px solid #222', borderRadius: isMobile ? 0 : 12, width: '100%', maxWidth: 1180, display: 'flex', flexDirection: 'column' }}>
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid #222', flexWrap: 'wrap' }}>
                <TrendingUp size={16} style={{ color: '#C084FC' }} />
                <div style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>Reporte de ingresos y egresos por proyecto</div>
                <div style={{ width: 260, marginLeft: 8 }}>
                  <SearchSelect value={repLead} options={assignLeads.map(l => ({ id: l.id, label: l.name + (l.company ? ` · ${l.company}` : '') }))} placeholder="Elige un proyecto (lead)…" onChange={v => { setRepLead(v); setRepExpanded(new Set()) }} />
                </div>
                <button disabled={!repLead || repExporting || repGroups.length === 0} onClick={() => exportReporteExcel(repGroups, leadName)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 12px', fontSize: 11, fontWeight: 600, background: 'rgba(87,255,154,0.08)', border: '1px solid rgba(87,255,154,0.3)', borderRadius: 6, color: repLead && repGroups.length ? '#10B981' : '#555', cursor: repLead && repGroups.length ? 'pointer' : 'default', fontFamily: 'inherit' }}>{repExporting ? <Loader2 size={12} className="spin" /> : <Download size={12} />} Excel</button>
                <button onClick={() => setShowReport(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#888', cursor: 'pointer' }}><X size={18} /></button>
              </div>

              {!repLead ? (
                <div style={{ padding: 40, textAlign: 'center', color: '#666', fontSize: 13 }}>Elige un proyecto arriba para ver su reporte de ingresos y egresos por cotización.</div>
              ) : (
                <div style={{ padding: '14px 16px', overflow: 'auto', maxHeight: isMobile ? '78vh' : '68vh' }}>
                  {/* KPIs globales del proyecto */}
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2,1fr)' : 'repeat(3,1fr)', gap: 12, marginBottom: 16 }}>
                    <KpiCard label="Ingresos MXN" value={F(T.ingMXN)} color="#10B981" icon={<Banknote size={16} />} />
                    <KpiCard label="Egresos MXN" value={F(T.egrMXN)} color="#DC2626" icon={<TrendingUp size={16} />} />
                    <KpiCard label="Balance MXN" value={F(T.ingMXN - T.egrMXN)} color={T.ingMXN - T.egrMXN >= 0 ? '#10B981' : '#DC2626'} icon={<CheckCircle size={16} />} />
                    {hasUSD && <>
                      <KpiCard label="Ingresos USD" value={F(T.ingUSD)} color="#10B981" icon={<Banknote size={16} />} />
                      <KpiCard label="Egresos USD" value={F(T.egrUSD)} color="#DC2626" icon={<TrendingUp size={16} />} />
                      <KpiCard label="Balance USD" value={F(T.ingUSD - T.egrUSD)} color={T.ingUSD - T.egrUSD >= 0 ? '#10B981' : '#DC2626'} icon={<CheckCircle size={16} />} />
                    </>}
                  </div>
                  {repLoadingCash && <div style={{ fontSize: 11, color: '#666', marginBottom: 8 }}>Cargando movimientos de efectivo…</div>}

                  {/* Tabla resumen por cotización */}
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead><tr style={{ background: '#161616' }}>
                      {['Cotización', 'Ing. MXN', 'Egr. MXN', 'Bal. MXN', ...(hasUSD ? ['Ing. USD', 'Egr. USD', 'Bal. USD'] : []), 'Movs.'].map((h, i) => (
                        <th key={i} style={{ padding: '7px 8px', fontSize: 9, fontWeight: 600, color: '#555', textTransform: 'uppercase', textAlign: i === 0 ? 'left' : 'right', borderBottom: '1px solid #222', whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr></thead>
                    <tbody>
                      {repGroups.map(g => {
                        const open = repExpanded.has(g.id || '__none__')
                        const key = g.id || '__none__'
                        return (
                          <React.Fragment key={key}>
                            <tr onClick={() => setRepExpanded(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })} style={{ cursor: 'pointer', background: open ? '#141414' : 'transparent' }}>
                              <td style={{ padding: '7px 8px', fontSize: 12, color: g.id ? '#ddd' : '#999', borderBottom: '1px solid #1a1a1a', fontWeight: 600 }}>{open ? '▾ ' : '▸ '}{g.name}</td>
                              <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.ingMXN, '#10B981')}</td>
                              <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.egrMXN, '#DC2626')}</td>
                              <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.ingMXN - g.egrMXN, g.ingMXN - g.egrMXN >= 0 ? '#ddd' : '#DC2626')}</td>
                              {hasUSD && <>
                                <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.ingUSD, '#10B981')}</td>
                                <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.egrUSD, '#DC2626')}</td>
                                <td style={{ padding: '7px 8px', textAlign: 'right', borderBottom: '1px solid #1a1a1a' }}>{money(g.ingUSD - g.egrUSD, g.ingUSD - g.egrUSD >= 0 ? '#ddd' : '#DC2626')}</td>
                              </>}
                              <td style={{ padding: '7px 8px', textAlign: 'right', fontSize: 11, color: '#666', borderBottom: '1px solid #1a1a1a' }}>{g.items.length}</td>
                            </tr>
                            {open && g.items.map((r: any, ri: number) => (
                              <tr key={key + '-' + ri} style={{ background: '#0c0c0c' }}>
                                <td style={{ padding: '4px 8px 4px 22px', fontSize: 10, color: '#999', borderBottom: '1px solid #141414' }}>
                                  <span style={{ color: '#555' }}>{formatDate(r.fecha)}</span> · <span style={{ color: r.fuente === 'Efectivo' ? '#D9A441' : '#60A5FA' }}>{r.fuente}</span> · {r.concepto}
                                </td>
                                <td colSpan={hasUSD ? 7 : 4} style={{ padding: '4px 8px', textAlign: 'right', borderBottom: '1px solid #141414', whiteSpace: 'nowrap' }}>
                                  <span style={{ color: r.dir === 'ingreso' ? '#10B981' : '#DC2626', fontWeight: 600, fontSize: 11 }}>{r.dir === 'ingreso' ? '+' : '−'}{F(r.monto)} {r.moneda}</span>
                                </td>
                              </tr>
                            ))}
                          </React.Fragment>
                        )
                      })}
                      {repGroups.length === 0 && <tr><td colSpan={hasUSD ? 8 : 5} style={{ padding: 30, textAlign: 'center', color: '#555', fontSize: 12 }}>Este proyecto no tiene movimientos de banco ni efectivo ligados todavía. Usa "Vista general por proyecto" para relacionarlos.</td></tr>}
                      {repGroups.length > 0 && (
                        <tr style={{ background: '#141414', fontWeight: 700 }}>
                          <td style={{ padding: '8px', fontSize: 12, color: '#fff', borderTop: '1px solid #333' }}>TOTAL</td>
                          <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.ingMXN, '#10B981')}</td>
                          <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.egrMXN, '#DC2626')}</td>
                          <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.ingMXN - T.egrMXN, T.ingMXN - T.egrMXN >= 0 ? '#10B981' : '#DC2626')}</td>
                          {hasUSD && <>
                            <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.ingUSD, '#10B981')}</td>
                            <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.egrUSD, '#DC2626')}</td>
                            <td style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid #333' }}>{money(T.ingUSD - T.egrUSD, T.ingUSD - T.egrUSD >= 0 ? '#10B981' : '#DC2626')}</td>
                          </>}
                          <td style={{ padding: '8px', textAlign: 'right', fontSize: 11, color: '#888', borderTop: '1px solid #333' }}>{repGroups.reduce((s, g) => s + g.items.length, 0)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  <div style={{ marginTop: 10, fontSize: 10, color: '#555' }}>Ingresos = abonos de banco + entradas de efectivo · Egresos = cargos de banco + salidas de efectivo. Movimientos ligados a este proyecto (lead), agrupados por cotización.</div>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* Navegacion mensual (Conciliacion v2) */}
      <NavegadorMes etiqueta={monthLabelCapitalized} offset={monthOffset} onCambiar={setMonthOffset}
        resumen={<>{movsCuenta.length} movimiento{movsCuenta.length !== 1 ? 's' : ''} en {activeAcc.label}</>}
        acciones={<>
          <button
            onClick={() => setShowGeneral(true)}
            title="Ver TODOS los movimientos (todas las cuentas, meses y años) para filtrar por proyecto y corregir el vínculo"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 12px', fontSize: 11, fontWeight: 600, background: 'rgba(37,99,235,0.10)', border: '1px solid rgba(37,99,235,0.4)', borderRadius: 6, color: '#60A5FA', cursor: 'pointer', fontFamily: 'inherit' }}
          ><Search size={12} /> Vista general por proyecto</button>
          <button
            onClick={() => setShowReport(true)}
            title="Reporte de ingresos y egresos de un proyecto, desglosado por cotización (banco + efectivo)"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 12px', fontSize: 11, fontWeight: 600, background: 'rgba(168,85,247,0.10)', border: '1px solid rgba(168,85,247,0.4)', borderRadius: 6, color: '#C084FC', cursor: 'pointer', fontFamily: 'inherit' }}
          ><TrendingUp size={12} /> Reporte por proyecto</button>
          <button
            onClick={() => setShowEdoProv(true)}
            title="Qué le compré, qué me facturó y cuánto le he pagado a un proveedor"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 12px', fontSize: 11, fontWeight: 600, background: 'rgba(217,164,65,0.10)', border: '1px solid rgba(217,164,65,0.4)', borderRadius: 6, color: '#D9A441', cursor: 'pointer', fontFamily: 'inherit' }}
          ><Building2 size={12} /> Estado de cuenta proveedor</button>
          <button
            onClick={exportExcel}
            disabled={exporting || movsCuenta.length === 0}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 12px', fontSize: 11, fontWeight: 600, background: 'rgba(87,255,154,0.08)', border: '1px solid rgba(87,255,154,0.3)', borderRadius: 6, color: '#10B981', cursor: exporting ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: movsCuenta.length === 0 ? 0.4 : 1 }}
          >{exporting ? <Loader2 size={12} className="spin" /> : <Download size={12} />} Excel</button>
        </>} />

      {/* Selector de cuenta (Conciliacion v2) */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 16, background: '#0f0f0f', borderRadius: 10, padding: 4, border: '1px solid #1f1f1f' }}>
        {(Object.keys(ACCOUNTS) as AccountId[]).map(accId => {
          const acc = ACCOUNTS[accId]
          const count = bankMovements.filter(m => m.banco === acc.banco && (m.moneda || 'MXN') === acc.moneda).length
          const isActive = activeAccount === accId
          return (
            <button key={accId} onClick={() => setActiveAccount(accId)} style={{
              flex: 1, background: isActive ? '#1a1a1a' : 'transparent',
              border: isActive ? '1px solid ' + acc.color : '1px solid transparent',
              borderRadius: 8, padding: '10px 14px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: acc.color }} />
                <div style={{ textAlign: 'left' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: isActive ? '#fff' : '#aaa' }}>{acc.label}</div>
                  <div style={{ fontSize: 9, color: '#666' }}>{acc.cuenta}</div>
                </div>
              </div>
              <div style={{ fontSize: 11, color: isActive ? acc.color : '#555', fontWeight: 700 }}>{count}</div>
            </button>
          )
        })}
      </div>

      {/* KPIs filtrados por cuenta activa */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 12, marginBottom: 20 }}>
        <KpiCard label="Movimientos" value={movsCuenta.length} icon={<ArrowLeftRight size={16} />} />
        <KpiCard label="Cargos" value={F(cargosCuenta)} color="#DC2626" icon={<TrendingUp size={16} />} />
        <KpiCard label="Abonos" value={F(abonosCuenta)} color="#10B981" icon={<Banknote size={16} />} />
        <KpiCard label="Conciliados" value={`${conciliadosCuenta}/${movsCuenta.length}`} color="#2563EB" icon={<CheckCircle size={16} />} />
      </div>

      {/* Toolbar — Conciliacion v2 con botones contextuales por cuenta */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="file" ref={fileRef} accept=".pdf,.csv,.xlsx,.xls,.txt" style={{ display: 'none' }} onChange={handleBankUpload} />
        {(activeAccount === 'bbva-mxn' || activeAccount === 'bbva-usd') && (
          <Btn size="sm" variant="primary" onClick={() => { setShowTxtModal(activeAccount); setTxtPayload(''); setTxtPreview(null); setTxtSummary(null); }}>
            {processing ? '⏳ Procesando...' : <><Upload size={12} /> Pegar TXT {activeAcc.label}</>}
          </Btn>
        )}
        {activeAccount === 'banorte-mxn' && (
          <Btn size="sm" variant="primary" onClick={() => fileRef.current?.click()}>
            {processing ? '⏳ Procesando...' : <><Upload size={12} /> Subir PDF Banorte</>}
          </Btn>
        )}
        <Btn size="sm" variant="default" onClick={() => setShowManual(!showManual)}>
          <Plus size={12} /> Manual
        </Btn>
        <Btn size="sm" variant="default" onClick={autoAsignarBeneficiarios} disabled={autoAsignando}>
          {autoAsignando ? '⏳ Asignando...' : '⚡ Auto-asignar beneficiarios'}
        </Btn>
        {(() => {
          const ultima = getUltimaFechaCuenta(activeAccount)
          return ultima ? (
            <span style={{ fontSize: 10, color: '#888', marginLeft: 4 }}>Última: {ultima}</span>
          ) : (
            <span style={{ fontSize: 10, color: '#555', marginLeft: 4 }}>Sin movimientos previos</span>
          )
        })()}

        {/* Filtro */}
        {bankMovements.length > 0 && (
          <div style={{ display: 'flex', gap: 2, marginLeft: 'auto', background: '#141414', borderRadius: 8, padding: 2, border: '1px solid #222' }}>
            {(['todos', 'pendientes', 'conciliados'] as const).map(f => (
              <button key={f} onClick={() => { setFiltro(f); setSelected(new Set()) }} style={{
                padding: '4px 10px', fontSize: 11, fontWeight: filtro === f ? 600 : 400,
                color: filtro === f ? '#fff' : '#666',
                background: filtro === f ? '#333' : 'transparent',
                border: 'none', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit', textTransform: 'capitalize',
              }}>{f}</button>
            ))}
          </div>
        )}

        {status && <span style={{ fontSize: 11, color: status.startsWith('✓') ? '#10B981' : status.startsWith('Error') ? '#DC2626' : '#888' }}>{status}</span>}
      </div>

      {/* Banner de cuadre de totales (aparece después de upload con expected_totals del PDF) */}
      {lastCheck && lastCheck.expected && (
        <div style={{
          padding: '10px 14px', marginBottom: 16, borderRadius: 8, fontSize: 11,
          background: lastCheck.cuadra ? 'rgba(87,255,154,0.06)' : 'rgba(239,68,68,0.06)',
          border: `1px solid ${lastCheck.cuadra ? 'rgba(87,255,154,0.2)' : 'rgba(239,68,68,0.25)'}`,
          color: lastCheck.cuadra ? '#10B981' : '#f87171',
          display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap',
        }}>
          <strong>{lastCheck.cuadra ? '✓ Extracción cuadra con el PDF' : '⚠ Extracción NO cuadra con los totales del PDF'}</strong>
          <span style={{ color: '#888' }}>
            Cargos: <strong style={{ color: lastCheck.cargos_sum_ok ? '#10B981' : '#f87171' }}>{F(lastCheck.sum_cargos_extraido)}</strong>
            {' / esperado '}{F(lastCheck.expected.cargos_total)}
            {' ('}{lastCheck.count_cargos_extraido}/{lastCheck.expected.cargos_count} mov{')'}
          </span>
          <span style={{ color: '#888' }}>
            Abonos: <strong style={{ color: lastCheck.abonos_sum_ok ? '#10B981' : '#f87171' }}>{F(lastCheck.sum_abonos_extraido)}</strong>
            {' / esperado '}{F(lastCheck.expected.abonos_total)}
            {' ('}{lastCheck.count_abonos_extraido}/{lastCheck.expected.abonos_count} mov{')'}
          </span>
          <button
            onClick={() => setLastCheck(null)}
            style={{ marginLeft: 'auto', fontSize: 10, color: '#666', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
          >Ocultar</button>
        </div>
      )}

      {/* Manual entry form */}
      {showManual && (
        <div style={{ background: '#141414', border: '1px solid #222', borderRadius: 10, padding: 16, marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#fff', marginBottom: 12 }}>Agregar movimiento manual</div>
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr 1fr 120px 100px', gap: 8, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Fecha</div>
              <input type="date" value={manual.fecha} onChange={e => setManual(m => ({ ...m, fecha: e.target.value }))} style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Concepto</div>
              <input value={manual.concepto} onChange={e => setManual(m => ({ ...m, concepto: e.target.value }))} placeholder="Descripción del movimiento" style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Beneficiario</div>
              <input value={manual.beneficiario} onChange={e => setManual(m => ({ ...m, beneficiario: e.target.value }))} placeholder="Persona o empresa" style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Monto</div>
              <input type="number" value={manual.monto} onChange={e => setManual(m => ({ ...m, monto: e.target.value }))} placeholder="0.00" style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit', textAlign: 'right' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Tipo</div>
              <select value={manual.tipo} onChange={e => setManual(m => ({ ...m, tipo: e.target.value as 'cargo' | 'abono' }))} style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }}>
                <option value="cargo">Cargo</option>
                <option value="abono">Abono</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Categoría</div>
              <select value={manual.categoria} onChange={e => setManual(m => ({ ...m, categoria: e.target.value }))} style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }}>
                {NATURALEZA_OPTIONS.map(c => <option key={c} value={c}>{CATEGORIA_LABELS[c] || c}</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Lead</div>
              <select
                value={manual.lead_id}
                onChange={e => {
                  const newLeadId = e.target.value
                  // Al cambiar de lead, limpiar la cotización seleccionada
                  setManual(m => ({ ...m, lead_id: newLeadId, quotation_id: '' }))
                }}
                style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }}
              >
                <option value="">Sin lead</option>
                {assignLeads.map(l => <option key={l.id} value={l.id}>{l.name}{l.company ? ` — ${l.company}` : ''}</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>Cotización del lead</div>
              <select
                value={manual.quotation_id}
                onChange={e => setManual(m => ({ ...m, quotation_id: e.target.value }))}
                disabled={!manual.lead_id}
                style={{ width: '100%', padding: '6px 8px', fontSize: 12, background: '#0a0a0a', border: '1px solid #333', borderRadius: 6, color: manual.lead_id ? '#fff' : '#555', fontFamily: 'inherit', opacity: manual.lead_id ? 1 : 0.5 }}
              >
                <option value="">{manual.lead_id ? 'Sin cotización' : 'Elige lead primero'}</option>
                {manual.lead_id && paraConciliar(assignQuotations.filter(q => q.lead_id === manual.lead_id), manual.quotation_id).map(q => (
                  <option key={q.id} value={q.id}>{q.name}{q.specialty ? ` · ${q.specialty}` : ''}</option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <Btn size="sm" variant="primary" onClick={addManual}>Agregar</Btn>
              <Btn size="sm" variant="default" onClick={() => setShowManual(false)}>Cancelar</Btn>
            </div>
          </div>
        </div>
      )}

      {/* Batch actions */}
      {selected.size > 0 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', padding: '8px 12px', background: 'rgba(87,255,154,0.05)', border: '1px solid rgba(87,255,154,0.15)', borderRadius: 8 }}>
          <span style={{ fontSize: 12, color: '#10B981', fontWeight: 600 }}>{selected.size} seleccionado{selected.size > 1 ? 's' : ''}</span>
          <Btn size="sm" variant="primary" onClick={conciliarSelected}><CheckCircle size={11} /> Conciliar</Btn>
          <Btn size="sm" variant="default" onClick={deleteSelected} style={{ color: '#DC2626', borderColor: '#DC2626' }}><X size={11} /> Eliminar</Btn>
          <button onClick={() => setSelected(new Set())} style={{ marginLeft: 'auto', fontSize: 11, color: '#666', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>Deseleccionar</button>
        </div>
      )}

      {/* Project summary bar */}
      {bankMovements.length > 0 && projectMap.size > 1 && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: isMobile ? 'nowrap' : 'wrap', overflowX: isMobile ? 'auto' : undefined, WebkitOverflowScrolling: 'touch' as const }}>
          {Array.from(projectMap.entries()).filter(([k]) => k !== 'Sin proyecto').sort((a, b) => b[1].count - a[1].count).slice(0, 8).map(([proy, d]) => (
            <div key={proy} style={{ background: '#141414', border: '1px solid #222', borderRadius: 8, padding: '6px 10px', fontSize: 11, flexShrink: 0, whiteSpace: 'nowrap' }}>
              <span style={{ color: '#fff', fontWeight: 600 }}>{proy}</span>
              <span style={{ color: '#666', marginLeft: 6 }}>{d.count} mov</span>
              {d.abonos > 0 && <span style={{ color: '#10B981', marginLeft: 6 }}>+{F(d.abonos)}</span>}
              {d.cargos > 0 && <span style={{ color: '#DC2626', marginLeft: 6 }}>-{F(d.cargos)}</span>}
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      {bankMovements.length === 0 ? (
        <EmptyState message="Sube un estado de cuenta (PDF de BBVA/Banorte, CSV o Excel) para iniciar la conciliación automática" />
      ) : (
        <Table minWidth={isMobile ? 0 : undefined} fijo={isMobile}>
          <thead style={isMobile ? { display: 'none' } : undefined}><tr>
            <Th><input type="checkbox" checked={allSelected} onChange={toggleAll} style={chkStyle} /></Th>
            <Th>Fecha</Th>
            <Th>Concepto</Th>
            <ThFilter label="Beneficiario" values={preFilteredMovs.map(m => getMovColValue(m, 'beneficiario'))} activeFilters={concColFilters.getFilter('beneficiario')} onFilterChange={s => concColFilters.setFilter('beneficiario', s)} />
            <ThFilter label="Proyecto" values={preFilteredMovs.map(m => getMovColValue(m, 'proyecto'))} activeFilters={concColFilters.getFilter('proyecto')} onFilterChange={s => concColFilters.setFilter('proyecto', s)} />
            <ThFilter label="Categoría" values={preFilteredMovs.map(m => getMovColValue(m, 'categoria'))} activeFilters={concColFilters.getFilter('categoria')} onFilterChange={s => concColFilters.setFilter('categoria', s)} />
            <ThFilter label="Cargo" right values={preFilteredMovs.map(m => getMovColValue(m, 'tipo'))} activeFilters={concColFilters.getFilter('tipo')} onFilterChange={s => concColFilters.setFilter('tipo', s)} />
            <Th right>Abono</Th>
            <Th>Match</Th><Th></Th>
          </tr></thead>
          <tbody>
            {filtered.map(m => {
              const match = !m.conciliado ? findMatch(m) : (m.factura_match_info ? { id: m.factura_match_id || '', info: m.factura_match_info } : null)
              const isExpanded = expandedId === m.id

              // Celdas compartidas por la fila de escritorio y la tarjeta de celular
              const cBenef = (<><BeneficiarioCell
                      mov={m}
                      suggest={suggestBeneficiario(m)}
                      suppliers={assignSuppliers}
                      clientes={assignClientes}
                      empleados={assignEmpleados}
                      onAssign={(id, tipo, nombre) => setBeneficiarioMov(m.id, id, tipo, nombre)}
                    /></>)
              const cProy = (<>
                      {(() => {
                        const filled = (m.lead_id ? 1 : 0) + (m.quotation_id ? 1 : 0) + (m.purchase_order_id ? 1 : 0)
                        if (filled === 0) return null
                        const color = filled === 3 ? '#22c55e' : '#eab308'
                        const title = filled === 3 ? 'Asignacion completa (Lead + Cot + OC)' : `Asignacion parcial (${filled}/3)`
                        return <span title={title} style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: color, marginRight: 6, verticalAlign: 'middle' }} />
                      })()}
                      {/* Lo asigno el folio del concepto, no una persona. Se
                          marca para poder auditarlo y filtrarlo. */}
                      {m.asignacion_auto && m.folio_detectado && (
                        <span title={'Asignado automaticamente por el folio ' + m.folio_detectado + ' encontrado en el concepto'}
                          style={{
                            fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4, marginRight: 5,
                            background: 'transparent', border: '1px solid #2e2e2e',
                            color: '#888', fontFamily: 'monospace', letterSpacing: 0.3,
                          }}>⚡ {m.folio_detectado}</span>
                      )}
                      {(m.proyecto_codigo || m.proyecto_sugerido) ? (
                        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                          {m.proyecto_codigo && (
                            <span style={{
                              fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4,
                              background: 'rgba(87,255,154,0.12)', border: '1px solid rgba(87,255,154,0.3)',
                              color: '#10B981', fontFamily: 'monospace', letterSpacing: 0.3,
                            }}>{m.proyecto_codigo}</span>
                          )}
                          {m.proyecto_sugerido && <Badge label={m.proyecto_sugerido} color="#2563EB" />}
                        </span>
                      ) : (
                        <span style={{ color: '#444' }}>—</span>
                      )}
                    </>)
              const cCat = (<>{(() => {
                      const curNat = NATURALEZA_OPTIONS.includes(m.categoria_sugerida || '') ? (m.categoria_sugerida as string) : 'otro'
                      const col = catColors[curNat] || '#555'
                      const curTg = m.tipo_gasto || ''
                      const tgCol = catColors[curTg] || '#666'
                      const showTg = naturalezaTieneGasto(curNat)
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 3 }}>
                          <select
                            value={curNat}
                            onClick={e => e.stopPropagation()}
                            onChange={e => { e.stopPropagation(); saveNaturaleza(m.id, e.target.value) }}
                            title={m.categoria_manual ? 'Naturaleza fijada manualmente' : 'Naturaleza automática — puedes cambiarla'}
                            style={{
                              fontSize: 10, fontWeight: 700, padding: '2px 4px', borderRadius: 4,
                              background: `${col}18`, color: col, border: `1px solid ${col}55`,
                              fontFamily: 'inherit', cursor: 'pointer', outline: 'none', maxWidth: 160,
                            }}
                          >
                            {NATURALEZA_OPTIONS.map(c => (
                              <option key={c} value={c} style={{ background: '#1a1a1a', color: '#fff' }}>
                                {m.categoria_manual && c === curNat ? '● ' : ''}{CATEGORIA_LABELS[c] || c}
                              </option>
                            ))}
                          </select>
                          {showTg && (
                            <select
                              value={TIPO_GASTO_OPTIONS.includes(curTg as any) ? curTg : ''}
                              onClick={e => e.stopPropagation()}
                              onChange={e => { e.stopPropagation(); saveTipoGasto(m.id, e.target.value) }}
                              title="Tipo de gasto (qué se compró)"
                              style={{
                                fontSize: 9, fontWeight: 600, padding: '2px 4px', borderRadius: 4,
                                background: curTg ? `${tgCol}14` : '#161616', color: curTg ? tgCol : '#777',
                                border: `1px dashed ${curTg ? tgCol + '55' : '#333'}`,
                                fontFamily: 'inherit', cursor: 'pointer', outline: 'none', maxWidth: 160,
                              }}
                            >
                              <option value="" style={{ background: '#1a1a1a', color: '#777' }}>— tipo de gasto —</option>
                              {TIPO_GASTO_OPTIONS.map(c => (
                                <option key={c} value={c} style={{ background: '#1a1a1a', color: '#fff' }}>
                                  {CATEGORIA_LABELS[c] || c}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      )
                    })()}</>)
              const cMatch = (<>{(() => {
                      const lnkCount = getLinksForMov(m.id).length
                      if (lnkCount > 0) return <span style={{ fontSize: 10, color: '#22c55e', cursor: 'pointer', fontWeight: 600 }} onClick={() => setExpandedId(isExpanded ? null : m.id)}>🔗 {lnkCount} fact.</span>
                      if (match) return <span style={{ fontSize: 10, color: '#2563EB', cursor: 'pointer' }} onClick={() => setExpandedId(isExpanded ? null : m.id)}>🔗 Ver</span>
                      return <span style={{ fontSize: 10, color: '#444', cursor: 'pointer' }} onClick={() => setExpandedId(isExpanded ? null : m.id)}>+ Vincular</span>
                    })()}</>)
              const cBoton = (<>
                      <button
                        onClick={async () => {
                          if (!m.conciliado && match && match.id) {
                            // Auto-link via the new system
                            await addLink(m, match.id)
                          } else {
                            toggleConciliar(m.id)
                          }
                        }}
                        style={{
                          padding: '3px 8px', fontSize: 10, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
                          border: m.conciliado ? '1px solid #333' : '1px solid rgba(87,255,154,0.3)',
                          background: m.conciliado ? '#1a1a1a' : 'rgba(87,255,154,0.08)',
                          color: m.conciliado ? '#666' : '#10B981', fontFamily: 'inherit',
                        }}
                      >
                        {m.conciliado ? 'Desconciliar' : 'Conciliar ✓'}
                      </button>
                    </>)
              return (
                <React.Fragment key={m.id}>
{isMobile ? (
                  // Celular: renglón compacto solo para ver. Al tocarlo se abre el
                  // detalle a pantalla completa, donde se edita y se concilia.
                  <tr onClick={() => setExpandedId(m.id)} style={{ opacity: m.conciliado ? 0.6 : 1, cursor: 'pointer' }}>
                    <td colSpan={10} style={{ padding: '9px 10px', borderBottom: '1px solid #1a1a1a' }}>
                      {(() => {
                        const nat = NATURALEZA_OPTIONS.includes(m.categoria_sugerida || '') ? (m.categoria_sugerida as string) : 'otro'
                        const colNat = catColors[nat] || '#555'
                        const quien = m.beneficiario || m.proveedor || m.cliente || ''
                        const proy = m.proyecto_sugerido || m.proyecto_codigo || ''
                        const nLinks = getLinksForMov(m.id).length
                        return (<>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                            <span style={{ fontSize: 11, color: '#666', flexShrink: 0 }}>{m.fecha.slice(8, 10)}/{m.fecha.slice(5, 7)}</span>
                            <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: '#e5e5e5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{quien || m.concepto}</span>
                            <span style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', color: m.tipo === 'cargo' ? '#DC2626' : '#10B981' }}>{m.tipo === 'cargo' ? '−' : '+'}{F(m.monto)}</span>
                          </div>
                          {quien && <div style={{ fontSize: 11, color: '#777', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.concepto}</div>}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden' }}>
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: colNat, flexShrink: 0 }} />
                            <span style={{ color: colNat, fontWeight: 600 }}>{CATEGORIA_LABELS[nat] || nat}</span>
                            {proy && <span style={{ color: '#60A5FA', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {proy}</span>}
                            <span style={{ marginLeft: 'auto', flexShrink: 0, color: m.conciliado ? '#22c55e' : '#555', fontWeight: 600 }}>
                              {nLinks > 0 ? '🔗' + nLinks + ' ' : ''}{m.conciliado ? '✓ conciliado' : 'pendiente'}
                            </span>
                          </div>
                        </>)
                      })()}
                    </td>
                  </tr>
                  ) : (
                  <tr style={{ opacity: m.conciliado ? 0.55 : 1, background: selected.has(m.id) ? 'rgba(87,255,154,0.04)' : undefined }}>
                    <Td><input type="checkbox" checked={selected.has(m.id)} onChange={() => toggleOne(m.id)} style={chkStyle} /></Td>
                    <Td muted>{m.fecha}</Td>
                    <Td>
                      <span style={{ color: '#ccc', fontSize: 12, cursor: 'pointer' }} onClick={() => setExpandedId(isExpanded ? null : m.id)}>
                        {m.concepto.length > 40 ? m.concepto.substring(0, 40) + '...' : m.concepto}
                      </span>
                    </Td>
                    <Td>{cBenef}</Td>
                    <Td>{cProy}</Td>
                    <Td>{cCat}</Td>
                    <Td right>{m.tipo === 'cargo' ? <span style={{ color: '#DC2626' }}>{F(m.monto)}</span> : ''}</Td>
                    <Td right>{m.tipo === 'abono' ? <span style={{ color: '#10B981' }}>{F(m.monto)}</span> : ''}</Td>
                    <Td>{cMatch}</Td>
                    <Td>{cBoton}</Td>
                  </tr>
                  )}
                  {/* Expanded row */}
                  {isExpanded && (
                    <tr>
                      <td colSpan={10} style={isMobile ? { padding: 0, border: 'none' } : { padding: '8px 16px', background: '#0d0d0d', borderBottom: '1px solid #1a1a1a' }}>
                      <div style={isMobile ? { position: 'fixed' as const, inset: 0, zIndex: 1150, background: '#0d0d0d', overflowY: 'auto' as const, padding: 'max(14px, env(safe-area-inset-top)) 14px 32px', boxSizing: 'border-box' as const } : undefined}>
                      {isMobile && (
                        <div style={{ marginBottom: 14 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <button onClick={() => setExpandedId(null)} style={{ background: 'none', border: 'none', color: '#aaa', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, fontFamily: 'inherit' }}><X size={20} /> Cerrar</button>
                            <span style={{ marginLeft: 'auto', fontSize: 12, color: '#777' }}>{m.fecha}</span>
                          </div>
                          <div style={{ fontSize: 22, fontWeight: 700, color: m.tipo === 'cargo' ? '#DC2626' : '#10B981' }}>{m.tipo === 'cargo' ? '−' : '+'}{F(m.monto)}</div>
                          <div style={{ fontSize: 13, color: '#ddd', marginTop: 6, lineHeight: 1.4, wordBreak: 'break-word' }}>{m.concepto}</div>
                          <div style={{ display: 'grid', gap: 10, marginTop: 14, padding: 12, background: '#141414', border: '1px solid #222', borderRadius: 10 }}>
                            <div><div style={{ fontSize: 9, color: '#666', fontWeight: 600, letterSpacing: '0.06em', marginBottom: 4 }}>BENEFICIARIO</div>{cBenef}</div>
                            <div><div style={{ fontSize: 9, color: '#666', fontWeight: 600, letterSpacing: '0.06em', marginBottom: 4 }}>PROYECTO</div>{cProy}</div>
                            <div><div style={{ fontSize: 9, color: '#666', fontWeight: 600, letterSpacing: '0.06em', marginBottom: 4 }}>CATEGORÍA</div>{cCat}</div>
                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{cBoton}</div>
                          </div>
                        </div>
                      )}
                      {/* Match múltiple de facturas (many-to-many) */}
                      {(() => {
                        const isSavingMatch = savingMatch === m.id
                        const movLinks = getLinksForMov(m.id)
                        const totalLinked = movLinks.reduce((s, l) => s + l.monto_aplicado, 0)
                        const remaining = m.monto - totalLinked
                        const pct = m.monto > 0 ? Math.min(100, (totalLinked / m.monto) * 100) : 0
                        const fullyLinked = remaining < 0.01

                        // Filter candidate invoices
                        const candidateInvoices = invoices.filter(inv => {
                          if (inv.estado === 'cancelada') return false
                          if (m.tipo === 'abono' && inv.direccion !== 'emitida') return false
                          if (m.tipo === 'cargo' && inv.direccion !== 'recibida' && inv.tipo_comprobante !== 'N') return false
                          // Already linked to THIS movement? Don't show in candidates
                          if (movLinks.some(l => l.invoice_id === inv.id)) return false
                          return true
                        })
                        // Matches exactos: monto = m.monto o = remaining (tolerancia 0.01)
                        const exactMatches = candidateInvoices.filter(inv =>
                          Math.abs(inv.total - m.monto) < 0.01 || Math.abs(inv.total - remaining) < 0.01
                        )
                        const hasExactMatches = exactMatches.length > 0

                        // Buscador siempre disponible (aunque haya match exacto, puede no ser el correcto)
                        const movSearch = getInvSearch(m.id)
                        const hasSearchActive = !!(movSearch.q || movSearch.minMonto || movSearch.maxMonto || movSearch.fechaDesde || movSearch.fechaHasta)
                        const searchedList = hasSearchActive ? candidateInvoices.filter(inv => {
                          const who = (inv.direccion === 'emitida' ? inv.receptor_nombre : inv.emisor_nombre) || ''
                          const folio = `${inv.serie || ''}-${inv.folio || ''}`
                          if (movSearch.q) {
                            const q = movSearch.q.toLowerCase()
                            const matchText = (who + ' ' + folio + ' ' + (inv.emisor_rfc || '') + ' ' + (inv.receptor_rfc || '')).toLowerCase()
                            if (!matchText.includes(q)) return false
                          }
                          if (movSearch.minMonto && inv.total < parseFloat(movSearch.minMonto)) return false
                          if (movSearch.maxMonto && inv.total > parseFloat(movSearch.maxMonto)) return false
                          if (movSearch.fechaDesde && (inv.fecha_emision || '') < movSearch.fechaDesde) return false
                          if (movSearch.fechaHasta && (inv.fecha_emision || '') > movSearch.fechaHasta) return false
                          return true
                        }).sort((a, b) => (b.fecha_emision || '').localeCompare(a.fecha_emision || '')) : []

                        // Lista que se renderiza (prioridad):
                        // 1. Si búsqueda activa → resultados filtrados (puede sobrescribir match exacto)
                        // 2. Si hay matches exactos sin búsqueda → mostrar los exactos como sugerencia
                        // 3. Si no hay nada → lista vacía con prompt para buscar
                        const sorted = hasSearchActive ? searchedList : (hasExactMatches ? exactMatches : [])

                        return (
                          <div style={{ background: '#141414', border: '1px solid #1f1f1f', borderRadius: 6, padding: '8px 10px', marginBottom: 8 }}>
                            {/* Header with progress bar */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                              <span style={{ fontSize: 10, color: '#888', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Facturas vinculadas</span>
                              {fullyLinked && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 3, background: '#22c55e22', color: '#22c55e', fontWeight: 600 }}>Cubierto</span>}
                              {!fullyLinked && movLinks.length > 0 && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 3, background: '#eab30822', color: '#eab308', fontWeight: 600 }}>Parcial</span>}
                              {isSavingMatch && <span style={{ fontSize: 10, color: '#888' }}>guardando...</span>}
                              <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 600, color: fullyLinked ? '#22c55e' : '#ccc', fontFamily: 'monospace' }}>
                                {F(totalLinked)} / {F(m.monto)}
                              </span>
                            </div>
                            {/* Progress bar */}
                            <div style={{ height: 4, background: '#1a1a1a', borderRadius: 2, marginBottom: 8, overflow: 'hidden' }}>
                              <div style={{ height: '100%', width: `${pct}%`, background: fullyLinked ? '#22c55e' : pct > 0 ? '#eab308' : 'transparent', borderRadius: 2, transition: 'width 0.3s' }} />
                            </div>

                            {/* Linked invoices list */}
                            {movLinks.length > 0 && (
                              <div style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 3 }}>
                                {movLinks.map(link => {
                                  const inv = invoices.find(i => i.id === link.invoice_id)
                                  if (!inv) return null
                                  const who = inv.direccion === 'emitida' ? inv.receptor_nombre : inv.emisor_nombre
                                  const nomTag = inv.tipo_comprobante === 'N' ? ' [NOM]' : ''
                                  const hasTc = link.tc_aplicado && link.tc_aplicado > 0
                                  const movMon = (m.moneda || 'MXN').toUpperCase()
                                  const invMon = (inv.moneda || 'MXN').toUpperCase()
                                  return (
                                    <div key={link.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', background: '#1a1a1a', borderRadius: 4, border: '1px solid #252525', flexWrap: 'wrap' }}>
                                      <span style={{ fontSize: 11, color: '#2563EB', fontWeight: 600 }}>{inv.serie}-{inv.folio}</span>
                                      <span style={{ fontSize: 10, color: '#888', flex: 1 }}>{who}{nomTag} · Total: {F(inv.total)} {invMon}</span>
                                      <input
                                        type="number"
                                        value={link.monto_aplicado}
                                        onChange={e => updateLinkMonto(link.id, parseFloat(e.target.value) || 0)}
                                        style={{ width: 90, background: '#111', color: '#fff', border: '1px solid #333', borderRadius: 3, padding: '2px 6px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }}
                                      />
                                      <span style={{ fontSize: 10, color: '#666' }}>{movMon}</span>
                                      {hasTc && (
                                        <span title={`Aplica como ${(link.monto_en_moneda_factura || 0).toFixed(2)} ${invMon} al TC ${link.tc_aplicado}`}
                                          style={{ fontSize: 9, color: '#22c55e', background: '#22c55e22', padding: '2px 6px', borderRadius: 3, fontWeight: 600 }}>
                                          TC {link.tc_aplicado} → {(link.monto_en_moneda_factura || 0).toFixed(2)} {invMon}
                                        </span>
                                      )}
                                      <button
                                        onClick={() => removeLink(m, link.id)}
                                        disabled={isSavingMatch}
                                        style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 13, padding: '0 4px', lineHeight: 1 }}
                                      >✕</button>
                                    </div>
                                  )
                                })}
                              </div>
                            )}

                            {/* Add invoice - búsqueda con filtros (siempre disponible) */}
                            {!fullyLinked && (
                              <div>
                                {/* Status: si hay match exacto, mostrar info verde; si no, amarillo */}
                                {hasExactMatches && !hasSearchActive ? (
                                  <div style={{ fontSize: 10, color: '#22c55e', marginBottom: 6, fontWeight: 600 }}>
                                    ✓ Match exacto sugerido · Restante: <span style={{ fontFamily: 'monospace' }}>{F(remaining)}</span>
                                    <span style={{ color: '#666', fontWeight: 400, marginLeft: 6 }}>— si no es el correcto, usa los filtros para buscar otra</span>
                                  </div>
                                ) : (
                                  <div style={{ fontSize: 10, color: hasSearchActive ? '#888' : '#eab308', marginBottom: 6, fontWeight: 600 }}>
                                    {hasSearchActive ? '🔍 Búsqueda activa' : '⚠ Sin match exacto por monto'} · Restante: <span style={{ fontFamily: 'monospace' }}>{F(remaining)}</span>
                                    {!hasSearchActive && <span style={{ color: '#666', fontWeight: 400, marginLeft: 6 }}>— busca manualmente entre facturas no conciliadas</span>}
                                  </div>
                                )}
                                {/* Buscador con filtros SIEMPRE visible */}
                                <div style={{ display: 'grid', gridTemplateColumns: '2fr 90px 90px 100px 100px auto', gap: 6, marginBottom: 6, padding: 6, background: '#0e0e0e', borderRadius: 4, border: '1px solid #1f1f1f' }}>
                                  <input
                                    type="text"
                                    value={movSearch.q}
                                    onChange={e => setInvSearch(m.id, { q: e.target.value })}
                                    placeholder="Emisor, RFC, folio…"
                                    style={{ background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 3, padding: '4px 6px', fontSize: 11, fontFamily: 'inherit' }}
                                  />
                                  <input
                                    type="number"
                                    value={movSearch.minMonto}
                                    onChange={e => setInvSearch(m.id, { minMonto: e.target.value })}
                                    placeholder="Monto min"
                                    style={{ background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 3, padding: '4px 6px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }}
                                  />
                                  <input
                                    type="number"
                                    value={movSearch.maxMonto}
                                    onChange={e => setInvSearch(m.id, { maxMonto: e.target.value })}
                                    placeholder="Monto max"
                                    style={{ background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 3, padding: '4px 6px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }}
                                  />
                                  <input
                                    type="date"
                                    value={movSearch.fechaDesde}
                                    onChange={e => setInvSearch(m.id, { fechaDesde: e.target.value })}
                                    title="Fecha desde"
                                    style={{ background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 3, padding: '4px 6px', fontSize: 11, fontFamily: 'inherit' }}
                                  />
                                  <input
                                    type="date"
                                    value={movSearch.fechaHasta}
                                    onChange={e => setInvSearch(m.id, { fechaHasta: e.target.value })}
                                    title="Fecha hasta"
                                    style={{ background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 3, padding: '4px 6px', fontSize: 11, fontFamily: 'inherit' }}
                                  />
                                  {hasSearchActive && (
                                    <button
                                      onClick={() => setInvSearchByMov(prev => ({ ...prev, [m.id]: { q: '', minMonto: '', maxMonto: '', fechaDesde: '', fechaHasta: '' } }))}
                                      title="Limpiar filtros"
                                      style={{ background: '#2a1a1a', color: '#ef4444', border: '1px solid #4a2a2a', borderRadius: 3, padding: '4px 8px', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}
                                    >✕</button>
                                  )}
                                </div>
                                <div style={{ fontSize: 10, color: '#666', marginBottom: 4 }}>
                                  {hasSearchActive
                                    ? `${sorted.length} resultado${sorted.length !== 1 ? 's' : ''} de búsqueda`
                                    : hasExactMatches
                                      ? `${exactMatches.length} match${exactMatches.length !== 1 ? 'es' : ''} exacto${exactMatches.length !== 1 ? 's' : ''} por monto — o filtra arriba para otra opción`
                                      : 'Escribe en los filtros para buscar entre todas las facturas no conciliadas'}
                                </div>
                                <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid #1f1f1f', borderRadius: 4, background: '#111' }}>
                                  {sorted.length === 0 ? (
                                    <div style={{ fontSize: 10, color: '#555', padding: 8, textAlign: 'center' }}>
                                      {hasSearchActive ? 'Sin coincidencias — ajusta los filtros' : 'Usa los filtros arriba para buscar'}
                                    </div>
                                  ) : sorted.slice(0, 30).map(inv => {
                                    const who = inv.direccion === 'emitida' ? inv.receptor_nombre : inv.emisor_nombre
                                    const exactMov = Math.abs(inv.total - m.monto) < 0.01
                                    const exactRem = Math.abs(inv.total - remaining) < 0.01
                                    const nomTag = inv.tipo_comprobante === 'N' ? ' [NOM]' : ''
                                    const invLinkedElsewhere = totalLinkedForInv(inv.id)
                                    return (
                                      <div
                                        key={inv.id}
                                        onClick={() => !isSavingMatch && addLink(m, inv.id)}
                                        style={{
                                          display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', cursor: isSavingMatch ? 'wait' : 'pointer',
                                          borderBottom: '1px solid #1a1a1a', fontSize: 11,
                                          background: exactMov || exactRem ? 'rgba(34,197,94,0.06)' : 'transparent',
                                        }}
                                      >
                                        {(exactMov || exactRem) && (
                                          <span style={{ fontSize: 9, color: '#22c55e', background: '#22c55e22', padding: '1px 5px', borderRadius: 3, fontWeight: 600, letterSpacing: '0.04em' }}>
                                            {exactMov ? 'MATCH EXACTO' : 'MATCH RESTANTE'}
                                          </span>
                                        )}
                                        <span style={{ color: '#2563EB', fontWeight: 600, minWidth: 70 }}>{inv.serie}-{inv.folio}</span>
                                        <span style={{ color: '#888', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{who}{nomTag}</span>
                                        <span style={{ color: '#888', fontSize: 10 }}>{inv.fecha_emision}</span>
                                        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: exactMov || exactRem ? '#22c55e' : '#ccc', minWidth: 80, textAlign: 'right' }}>
                                          {F(inv.total)}
                                        </span>
                                        {invLinkedElsewhere > 0 && (
                                          <span style={{ fontSize: 9, color: '#eab308', background: '#eab30815', padding: '1px 4px', borderRadius: 3 }}>
                                            {F(invLinkedElsewhere)} aplicado
                                          </span>
                                        )}
                                        <span style={{ color: '#2563EB', fontSize: 13, fontWeight: 700, padding: '0 2px' }}>+</span>
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Quitar todo */}
                            {movLinks.length > 0 && (
                              <div style={{ marginTop: 6, display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                  onClick={() => applyManualMatch(m, null)}
                                  disabled={isSavingMatch}
                                  style={{ background: '#2a1a1a', color: '#ef4444', border: '1px solid #4a2a2a', borderRadius: 4, padding: '3px 10px', fontSize: 10, cursor: 'pointer' }}
                                >Desvincular todo</button>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                      
                      {/* Asignacion en cascada Lead -> Cotizacion -> OC (NO aplica para nómina) */}
                      {(() => {
                        // Detectar si este movimiento es nómina
                        const movLnks = getLinksForMov(m.id)
                        const isNomina = movLnks.some(l => { const inv = invoices.find(i => i.id === l.invoice_id); return inv?.tipo_comprobante === 'N' })
                          || (match && match.info.includes('Nómina'))
                          || (match && match.info.includes('NOMINA'))
                          || m.categoria_sugerida === 'nomina'
                        if (isNomina) {
                          // Buscar empleado vinculado por cuenta
                          const cuentaDet = m.cuenta_destino_detectada || m.clabe_contraparte || ''
                          const emp = cuentaDet ? assignEmpleados.find(e => (e.clabe && e.clabe === cuentaDet) || (e.cuenta && e.cuenta === cuentaDet)) : null
                          return (
                            <div style={{ background: '#141414', border: '1px solid #1f1f1f', borderRadius: 6, padding: '8px 10px', marginBottom: 8 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 10, color: '#888', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Tipo de movimiento</span>
                                <span style={{ fontSize: 11, padding: '2px 10px', borderRadius: 3, background: '#a855f722', color: '#a855f7', fontWeight: 600 }}>💰 Nómina</span>
                                {emp && <span style={{ fontSize: 11, color: '#ccc' }}>{emp.name}</span>}
                              </div>
                            </div>
                          )
                        }
                        // Fuente de verdad: cache quotesByLead (lleno bajo demanda con
                        // query directa a Supabase). Fallback a assignQuotations si aún
                        // no se ha cargado el lead.
                        const cachedQuotes = m.lead_id ? quotesByLead[m.lead_id] : undefined
                        // Solo CONTRATOS: amarrarle dinero a una estimación o a
                        // una propuesta perdida ensucia el estado de cuenta del
                        // proyecto. Las archivadas ya no existen para el ERP.
                        const filteredQuotes = m.lead_id
                          ? paraConciliar(cachedQuotes ?? assignQuotations.filter(q => q.lead_id === m.lead_id), m.quotation_id)
                          : []
                        const filteredPOs = m.quotation_id ? assignPOs.filter(p => p.quotation_id === m.quotation_id) : []
                        const filledCount = (m.lead_id ? 1 : 0) + (m.quotation_id ? 1 : 0) + (m.purchase_order_id ? 1 : 0)
                        const statusColor = filledCount === 3 ? '#22c55e' : filledCount > 0 ? '#eab308' : '#ef4444'
                        const statusLabel = filledCount === 3 ? 'Completo' : filledCount > 0 ? `Parcial (${filledCount}/3)` : 'Sin asignar'
                        const isSaving = savingAssign === m.id
                        const selStyle: React.CSSProperties = {
                          background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a',
                          borderRadius: 4, padding: '4px 6px', fontSize: 11, fontFamily: 'inherit',
                          minWidth: 0, flex: 1, maxWidth: 240,
                        }
                        const labelStyle: React.CSSProperties = { fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }
                        return (
                          <div style={{ background: '#141414', border: '1px solid #1f1f1f', borderRadius: 6, padding: '8px 10px', marginBottom: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                              <span style={{ fontSize: 10, color: '#888', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Asignacion del cargo</span>
                              <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 3, background: `${statusColor}22`, color: statusColor, fontWeight: 600 }}>{statusLabel}</span>
                              {isSaving && <span style={{ fontSize: 10, color: '#888' }}>guardando...</span>}
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 220px' }}>
                                <label style={labelStyle}>1. Proyecto / Lead</label>
                                <SearchSelect
                                  value={m.lead_id || ''}
                                  options={assignLeads.map(l => ({ id: l.id, label: `${l.name}${l.company ? ` - ${l.company}` : ''}` }))}
                                  placeholder="Buscar lead..."
                                  disabled={isSaving}
                                  onChange={val => updateAssignment(m.id, 'lead_id', val || null)}
                                />
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 220px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                  <label style={labelStyle}>2. Cotizacion</label>
                                  {m.lead_id && (
                                    <button
                                      onClick={async () => { await loadQuotesForLead(m.lead_id!) }}
                                      title="Recargar cotizaciones del lead desde Supabase"
                                      style={{ background: 'none', border: 'none', color: '#10B981', cursor: 'pointer', fontSize: 10, padding: '0 4px', marginBottom: 2 }}
                                    >↻ Recargar</button>
                                  )}
                                </div>
                                <SearchSelect
                                  value={m.quotation_id || ''}
                                  options={filteredQuotes.map(q => ({ id: q.id, label: `${q.name}${q.specialty ? ` (${q.specialty})` : ''}${q.total ? ` - ${F(q.total)} ${q.currency || ''}` : ''}${etiquetaElegible(q as any)}` }))}
                                  placeholder={m.lead_id ? (filteredQuotes.length === 0 ? 'Este lead no tiene cotización en contrato' : 'Buscar contrato...') : 'Selecciona lead primero'}
                                  disabled={isSaving || !m.lead_id}
                                  onChange={val => updateAssignment(m.id, 'quotation_id', val || null)}
                                />
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 220px' }}>
                                <label style={labelStyle}>3. Orden de Compra</label>
                                <SearchSelect
                                  value={m.purchase_order_id || ''}
                                  options={filteredPOs.map(p => ({ id: p.id, label: `${folioOC(p)}${PHASE_CONFIG[p.purchase_phase as keyof typeof PHASE_CONFIG] ? ` [${PHASE_CONFIG[p.purchase_phase as keyof typeof PHASE_CONFIG].label}]` : ''}${p.total ? ` - ${F(p.total)} ${p.currency || ''}` : ''}` }))}
                                  placeholder={m.quotation_id ? (filteredPOs.length === 0 ? 'Sin OCs' : 'Buscar OC...') : 'Selecciona cotización primero'}
                                  disabled={isSaving || !m.quotation_id}
                                  onChange={val => updateAssignment(m.id, 'purchase_order_id', val || null)}
                                />
                              </div>
                            </div>

                            {/* Prorrateo entre varias cotizaciones (payment_allocations) */}
                            {m.lead_id && (() => {
                              const draft = allocDraft[m.id] ?? getAllocsForMov(m.id).map(a => ({ quotation_id: a.quotation_id, monto: Number(a.monto_origen ?? a.monto) || 0, tc: a.tc_aplicado ?? undefined }))
                              const quotesById = new Map(filteredQuotes.map(q => [q.id, q]))
                              const movCur = curOf(m.moneda)
                              const montoMov = Math.abs(Number(m.monto) || 0)
                              const sumAlloc = Math.round(draft.reduce((s, r) => s + (Number(r.monto) || 0), 0) * 100) / 100
                              const diff = Math.round((montoMov - sumAlloc) * 100) / 100
                              const available = filteredQuotes.filter(q => !draft.some(r => r.quotation_id === q.id))
                              const cuadra = Math.abs(diff) < 0.01
                              const faltaTc = draft.some(r => { const q = quotesById.get(r.quotation_id); return q && curOf(q.currency) !== movCur && !(Number(r.tc) > 0) })
                              const savedCount = getAllocsForMov(m.id).length
                              const isSavingA = savingAlloc === m.id
                              const mono: React.CSSProperties = { fontFamily: 'monospace' }
                              return (
                                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed #2a2a2a' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                                    <span style={{ fontSize: 10, color: '#888', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Prorrateo entre cotizaciones</span>
                                    {draft.length > 0 && <span style={{ fontSize: 10, padding: '1px 7px', borderRadius: 3, background: cuadra ? '#22c55e22' : '#eab30822', color: cuadra ? '#22c55e' : '#eab308', fontWeight: 600 }}>{cuadra ? 'Cuadra' : `Restante ${F(diff)}`}</span>}
                                    {faltaTc && <span style={{ fontSize: 10, padding: '1px 7px', borderRadius: 3, background: '#ef444422', color: '#ef4444', fontWeight: 600 }}>Falta TC</span>}
                                    {savedCount > 1 && <span style={{ fontSize: 10, color: '#666' }}>({savedCount} cotizaciones guardadas)</span>}
                                    {isSavingA && <span style={{ fontSize: 10, color: '#888' }}>guardando...</span>}
                                  </div>
                                  <div style={{ fontSize: 10, color: '#666', marginBottom: 8 }}>Asigna este pago de <b style={{ color: '#aaa' }}>{F(montoMov)} {movCur}</b> a una o varias cotizaciones (montos en {movCur}). Si la cotización está en otra moneda, captura el <b style={{ color: '#aaa' }}>tipo de cambio</b> acordado.</div>

                                  {draft.map((r, idx) => {
                                    const q = quotesById.get(r.quotation_id)
                                    const qCur = curOf(q?.currency)
                                    const cruce = q && qCur !== movCur
                                    const convertido = cruce ? convertirAMonedaCot(Number(r.monto) || 0, movCur, qCur, Number(r.tc) || 0) : null
                                    return (
                                      <div key={r.quotation_id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                                        <span style={{ flex: '1 1 180px', fontSize: 11, color: '#ddd', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                          {q ? `${q.name}${q.specialty ? ` (${q.specialty})` : ''}` : r.quotation_id.slice(0, 8)}
                                          <span style={{ color: cruce ? '#eab308' : '#666' }}> · {qCur}{q?.total ? ` ${F(q.total)}` : ''}</span>
                                        </span>
                                        <input type="number" step="0.01" value={r.monto} title={`Monto en ${movCur}`}
                                          onChange={e => { const v = parseFloat(e.target.value) || 0; setDraftRows(m.id, draft.map((x, i) => i === idx ? { ...x, monto: v } : x)) }}
                                          style={{ ...mono, width: 110, background: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 4, padding: '4px 6px', fontSize: 11, textAlign: 'right' }} />
                                        {cruce && (
                                          <>
                                            <input type="number" step="0.0001" value={r.tc ?? ''} placeholder="TC"
                                              title="Tipo de cambio acordado con el cliente"
                                              onChange={e => { const v = parseFloat(e.target.value) || 0; setDraftRows(m.id, draft.map((x, i) => i === idx ? { ...x, tc: v } : x)) }}
                                              style={{ ...mono, width: 70, background: (Number(r.tc) > 0 ? '#1a1a1a' : '#2a1414'), color: '#fff', border: '1px solid ' + (Number(r.tc) > 0 ? '#2a2a2a' : '#7a2a2a'), borderRadius: 4, padding: '4px 6px', fontSize: 11, textAlign: 'right' }} />
                                            <span style={{ ...mono, fontSize: 10, color: '#10B981', minWidth: 90, textAlign: 'right' }}>= {convertido != null && convertido > 0 ? F(convertido) + ' ' + qCur : '—'}</span>
                                          </>
                                        )}
                                        <button onClick={() => setDraftRows(m.id, draft.filter((_, i) => i !== idx))}
                                          style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', padding: 0 }} title="Quitar"><X size={13} /></button>
                                      </div>
                                    )
                                  })}

                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                                    <div style={{ flex: '1 1 200px', minWidth: 160 }}>
                                      <SearchSelect
                                        value=""
                                        options={available.map(q => ({ id: q.id, label: `${q.name}${q.specialty ? ` (${q.specialty})` : ''}${q.total ? ` - ${F(q.total)} ${q.currency || ''}` : ''}` }))}
                                        placeholder={available.length === 0 ? 'No hay más cotizaciones del lead' : '＋ Agregar cotización...'}
                                        disabled={isSavingA || available.length === 0}
                                        onChange={val => { if (val) setDraftRows(m.id, [...draft, { quotation_id: val, monto: 0 }]) }}
                                      />
                                    </div>
                                    <button onClick={() => prorratearAuto(m.id, montoMov, quotesById, draft)} disabled={isSavingA || draft.length === 0}
                                      style={{ background: '#1e1e1e', color: draft.length ? '#10B981' : '#555', border: '1px solid #10B98144', borderRadius: 5, padding: '5px 10px', fontSize: 11, fontWeight: 600, cursor: draft.length ? 'pointer' : 'not-allowed' }}>
                                      ⟳ Prorratear {F(montoMov)}
                                    </button>
                                    <button onClick={() => guardarProrrateo(m.id, m, quotesById)} disabled={isSavingA || faltaTc}
                                      style={{ background: (cuadra && !faltaTc) ? '#10B981' : '#1e1e1e', color: (cuadra && !faltaTc) ? '#000' : '#ccc', border: (cuadra && !faltaTc) ? 'none' : '1px solid #2a2a2a', borderRadius: 5, padding: '5px 12px', fontSize: 11, fontWeight: 700, cursor: faltaTc ? 'not-allowed' : 'pointer' }}>
                                      Guardar prorrateo
                                    </button>
                                  </div>
                                </div>
                              )
                            })()}
                          </div>
                        )
                      })()}
                      
                        <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}><strong style={{ color: '#aaa' }}>Concepto completo:</strong> {m.concepto}</div>
                        {m.referencia && <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}><strong style={{ color: '#aaa' }}>Referencia:</strong> {m.referencia}</div>}
                        {m.rfc_contraparte && <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}><strong style={{ color: '#aaa' }}>RFC:</strong> <span style={{ fontFamily: 'monospace' }}>{m.rfc_contraparte}</span></div>}
                        {(m.banco || m.cuenta) && <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}><strong style={{ color: '#aaa' }}>Banco/Cuenta:</strong> {m.banco} {m.cuenta && `· ${m.cuenta}`}</div>}

                        {/* Comentarios / observaciones editables */}
                        {(() => {
                          const draft = obsDrafts[m.id] ?? (m.observaciones || '')
                          const dirty = draft !== (m.observaciones || '')
                          return (
                            <div style={{ marginTop: 8, marginBottom: 4 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>Comentarios</div>
                                {dirty && <span style={{ fontSize: 9, color: '#D97706', fontWeight: 600 }}>● Sin guardar</span>}
                              </div>
                              <textarea
                                value={draft}
                                onChange={e => setObsDrafts(prev => ({ ...prev, [m.id]: e.target.value }))}
                                placeholder="Notas internas: contexto, recordatorios, instrucciones para el equipo…"
                                rows={2}
                                style={{
                                  width: '100%', background: '#1a1a1a', color: '#fff', border: `1px solid ${dirty ? '#D97706' : '#2a2a2a'}`,
                                  borderRadius: 4, padding: '6px 8px', fontSize: 11, fontFamily: 'inherit',
                                  resize: 'vertical' as const, outline: 'none', boxSizing: 'border-box' as const, minHeight: 36,
                                }}
                              />
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 4 }}>
                                {dirty && (
                                  <button
                                    onClick={() => setObsDrafts(prev => ({ ...prev, [m.id]: (m.observaciones || '') }))}
                                    style={{ background: 'transparent', border: '1px solid #333', borderRadius: 4, padding: '3px 10px', fontSize: 10, color: '#888', cursor: 'pointer', fontFamily: 'inherit' }}
                                  >Cancelar</button>
                                )}
                                <button
                                  onClick={async () => {
                                    await saveObservaciones(m.id, draft)
                                    setObsDrafts(prev => { const next = { ...prev }; delete next[m.id]; return next })
                                  }}
                                  disabled={!dirty}
                                  style={{
                                    background: dirty ? '#10B98118' : '#1a1a1a',
                                    border: `1px solid ${dirty ? '#10B98144' : '#2a2a2a'}`,
                                    borderRadius: 4, padding: '3px 12px', fontSize: 10,
                                    color: dirty ? '#10B981' : '#555',
                                    cursor: dirty ? 'pointer' : 'not-allowed', fontFamily: 'inherit', fontWeight: 600,
                                  }}
                                >{dirty ? '💾 Guardar comentario' : 'Sin cambios'}</button>
                              </div>
                            </div>
                          )
                        })()}

                        {match && (
                          <div style={{ fontSize: 11, color: '#2563EB', marginTop: 6, padding: '6px 10px', background: 'rgba(59,130,246,0.06)', borderRadius: 6, border: '1px solid rgba(59,130,246,0.15)' }}>
                            <strong>Match sugerido:</strong> {match.info}
                          </div>
                        )}
                      </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </Table>
      )}

      {/* Modal TXT — Conciliacion v2 */}
      {showTxtModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: isMobile ? 0 : 20 }} onClick={() => { if (!processing) { setShowTxtModal(null); setTxtPayload(''); setTxtPreview(null); setTxtSummary(null); setXlsResumen(null); setBbvaDudosos([]); setDudososSi(new Set()); setBbvaFuente([]); setBbvaNuevos([]); } }}>
          <div style={{ background: '#141414', border: isMobile ? 'none' : '1px solid #2a2a2a', borderRadius: isMobile ? 0 : 14, padding: isMobile ? 16 : 24, width: isMobile ? '100vw' : '100%', height: isMobile ? '100vh' : 'auto', maxWidth: isMobile ? '100vw' : 1100, maxHeight: isMobile ? '100vh' : '90vh', overflowY: 'auto' as const }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Ingesta TXT — {ACCOUNTS[showTxtModal].label}</div>
                <div style={{ fontSize: 11, color: '#777', marginTop: 2 }}>Cuenta {ACCOUNTS[showTxtModal].cuenta}</div>
              </div>
              <button onClick={() => { setShowTxtModal(null); setTxtPayload(''); setTxtPreview(null); setTxtSummary(null); setXlsResumen(null); setBbvaDudosos([]); setDudososSi(new Set()); setBbvaFuente([]); setBbvaNuevos([]); }} disabled={processing} style={{ background: 'none', border: 'none', color: '#666', cursor: processing ? 'not-allowed' : 'pointer', fontSize: 20 }}>×</button>
            </div>

            {(() => {
              const ultima = getUltimaFechaCuenta(showTxtModal)
              /* El aviso tiene que decir la regla que de verdad esta corriendo.
                 Con archivo cargado manda el dedup por referencia, no la fecha. */
              const porArchivo = bbvaFuente.length > 0
              return (
                <div style={{ background: ultima ? '#0e1f2b' : '#1f1a0e', border: '1px solid ' + (ultima ? '#1e3a5f' : '#3a2d1e'), borderRadius: 8, padding: 10, marginBottom: 14, fontSize: 11, color: ultima ? '#7dd3fc' : '#fbbf24' }}>
                  {porArchivo
                    ? <>🔎 Archivo cargado: cada movimiento se comparó contra lo que ya está en el ERP por la referencia del banco, no por la fecha. Se importa lo que no estaba, aunque sea de días ya registrados.</>
                    : ultima
                      ? <>📅 Última transacción registrada: <b>{ultima}</b>. Se ignorarán movimientos con fecha ≤ a esta.</>
                      : <>⚠️ Primera importación para esta cuenta. Se importarán todos los movimientos del TXT.</>}
                </div>
              )
            })()}

            {!txtPreview && (
              <>
                {/* Portal NUEVO de BBVA: entrega .xlsx, no TXT. Se lee aquí y se
                    traduce al mismo TSV de abajo, que es lo que procesa la IA. */}
                <input ref={xlsInputRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleXlsBBVA} />
                <input ref={pdfInputRef} type="file" accept=".pdf" style={{ display: 'none' }} onChange={handlePdfBBVA} />
                <div style={{ background: '#111827', border: '1px dashed #334155', borderRadius: 10, padding: 14, marginBottom: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' as const }}>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#e2e8f0' }}>📗 Portal nuevo de BBVA — Excel o PDF</div>
                      <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 3 }}>
                        Sube el .xlsx o el .pdf tal cual lo descargas: son el mismo documento. Reconoce la cuenta,
                        descarta lo que ya está importado y lo prepara para procesar.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Btn size="sm" variant="primary" onClick={() => xlsInputRef.current?.click()} disabled={processing}>
                        {processing ? '⏳ Leyendo...' : 'Elegir Excel'}
                      </Btn>
                      <Btn size="sm" variant="primary" onClick={() => pdfInputRef.current?.click()} disabled={processing}>
                        {processing ? '⏳ Leyendo...' : 'Elegir PDF'}
                      </Btn>
                    </div>
                  </div>
                  {xlsResumen && (
                    <div style={{ marginTop: 12, borderTop: '1px solid #1e293b', paddingTop: 10, fontSize: 11, color: '#cbd5e1' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: 8 }}>
                        <div><span style={{ color: '#64748b' }}>Archivo:</span> {xlsResumen.archivo}</div>
                        <div><span style={{ color: '#64748b' }}>Periodo BBVA:</span> {xlsResumen.meta?.periodo || '—'}</div>
                        <div><span style={{ color: '#64748b' }}>Saldo final contable:</span>{' '}
                          <b style={{ color: '#e2e8f0' }}>{xlsResumen.meta?.saldoFinal != null ? F(xlsResumen.meta.saldoFinal) : '—'}</b>
                        </div>
                        <div><span style={{ color: '#64748b' }}>En el archivo:</span> {xlsResumen.total}</div>
                        <div><span style={{ color: '#10B981' }}>Nuevos:</span> <b>{xlsResumen.nuevos}</b></div>
                        <div><span style={{ color: '#64748b' }}>Ya importados:</span> {xlsResumen.yaImportados}</div>
                      </div>
                      {xlsResumen.nuevos > 0 && (
                        <div style={{ marginTop: 8, color: '#94a3b8' }}>
                          Del {xlsResumen.desde} al {xlsResumen.hasta} ·{' '}
                          <span style={{ color: '#f87171' }}>{xlsResumen.cargos} cargos {F(xlsResumen.sumaCargos)}</span> ·{' '}
                          <span style={{ color: '#4ade80' }}>{xlsResumen.abonos} abonos {F(xlsResumen.sumaAbonos)}</span> ·{' '}
                          neto {F(xlsResumen.neto)}
                        </div>
                      )}
                      {/* El portal nuevo ya no trae saldo corrido, asi que el cuadre
                          automatico por delta de saldo dejo de ser posible. Se dice. */}
                      <div style={{ marginTop: 8, fontSize: 10, color: '#a16207', background: '#1c1917', border: '1px solid #422006', borderRadius: 6, padding: '6px 8px' }}>
                        ⚠ El Excel del portal nuevo no trae saldo corrido, así que no se puede cuadrar solo.
                        Compara a mano el saldo final contable de arriba contra tu banco.
                      </div>
                      {xlsResumen.errores?.length > 0 && (
                        <div style={{ marginTop: 8, fontSize: 10, color: '#fca5a5' }}>
                          {xlsResumen.errores.length} renglón(es) con problema: {xlsResumen.errores.slice(0, 3).join(' · ')}
                          {xlsResumen.errores.length > 3 ? ` y ${xlsResumen.errores.length - 3} más` : ''}
                        </div>
                      )}
                      {/* Los que no se pudieron decidir solos. Ni se tiran ni se meten
                          en silencio: se enseñan con el motivo y los palomea Elias. */}
                      {bbvaDudosos.length > 0 && (
                        <div style={{ marginTop: 10, background: '#1c1917', border: '1px solid #422006', borderRadius: 8, padding: 10 }}>
                          <div style={{ fontSize: 11, color: '#fbbf24', fontWeight: 600, marginBottom: 2 }}>
                            ⚠ {bbvaDudosos.length} que no pude decidir solo
                          </div>
                          <div style={{ fontSize: 10, color: '#a8a29e', marginBottom: 8 }}>
                            Coinciden en fecha, importe y tipo con algo que ya está en el ERP, pero traen una
                            referencia del banco que no empata. Palomea los que SÍ haya que importar.
                          </div>
                          {bbvaDudosos.map((d, i) => (
                            <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '5px 0', borderTop: i ? '1px solid #292524' : 'none', cursor: 'pointer' }}>
                              <input type="checkbox" checked={dudososSi.has(i)} onChange={() => alternarDudoso(i)} style={{ marginTop: 2 }} />
                              <span style={{ fontSize: 10.5, color: '#d6d3d1', lineHeight: 1.45 }}>
                                <b>{d.mov.fecha}</b> · {d.mov.tipo === 'cargo' ? '−' : '+'}{F(d.mov.monto)} ·{' '}
                                {d.mov.descripcion}{d.mov.concepto ? ' / ' + d.mov.concepto : ''}
                                <span style={{ display: 'block', color: '#78716c', fontSize: 9.5 }}>{d.porque}</span>
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ fontSize: 11, color: '#888', marginBottom: 6 }}>O pega el TSV del portal viejo (Día ⇥ Concepto ⇥ cargo ⇥ Abono ⇥ Saldo):</div>
                <textarea
                  value={txtPayload}
                  onChange={e => setTxtPayload(e.target.value)}
                  disabled={processing}
                  placeholder={'Día\tConcepto / Referencia\tcargo\tAbono\tSaldo\n31-03-2026\tUBER RIDE/...\t129.95\t\t385,811.65\n...'}
                  style={{ width: '100%', minHeight: 280, background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 8, padding: 12, color: '#ddd', fontSize: 11, fontFamily: 'monospace', resize: 'vertical' as const }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
                  <div style={{ fontSize: 10, color: '#666' }}>{txtPayload.length} caracteres · ~{txtPayload.split('\n').filter(l => l.trim()).length - 1} filas</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Btn size="sm" variant="default" onClick={() => { setShowTxtModal(null); setTxtPayload(''); }} disabled={processing}>Cancelar</Btn>
                    {bbvaFuente.length > 0 && (
                      <Btn size="sm" variant="default" onClick={prepararSinIA} disabled={processing || !txtPayload.trim()}>
                        Importar sin IA
                      </Btn>
                    )}
                    <Btn size="sm" variant="primary" onClick={handleTxtProcess} disabled={processing || !txtPayload.trim()}>
                      {processing ? '⏳ Procesando...' : 'Procesar con AI'}
                    </Btn>
                  </div>
                </div>
                {status && <div style={{ fontSize: 11, color: status.startsWith('Error') ? '#ef4444' : '#888', marginTop: 10 }}>{status}</div>}
              </>
            )}

            {txtPreview && (
              <>
                {/* Banner de cuadre */}
                {txtSummary?.totals_check && (
                  <div style={{ background: txtSummary.totals_check.cuadra ? '#0e2a1a' : '#2a1a1a', border: '1px solid ' + (txtSummary.totals_check.cuadra ? '#1e5a3a' : '#5a2a2a'), borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 11, color: txtSummary.totals_check.cuadra ? '#86efac' : '#fca5a5' }}>
                    {txtSummary.totals_check.cuadra ? '✓ ' : '⚠ '}
                    Cuadre por delta de saldo: esperado {txtSummary.totals_check.delta_esperado}, calculado {txtSummary.totals_check.delta_calculado}
                    {txtSummary.totals_check.delta_diff != null && !txtSummary.totals_check.cuadra && ' · diff ' + txtSummary.totals_check.delta_diff}
                  </div>
                )}

                {/* Warnings */}
                {txtSummary?.warnings && txtSummary.warnings.length > 0 && (
                  <div style={{ background: '#2a1f0e', border: '1px solid #5a3a1e', borderRadius: 8, padding: 10, marginBottom: 12, fontSize: 10, color: '#fcd34d' }}>
                    {txtSummary.warnings.map((w: string, i: number) => <div key={i}>⚠ {w}</div>)}
                  </div>
                )}

                {/* Stats confianza */}
                <div style={{ display: 'flex', gap: 8, marginBottom: 12, fontSize: 11 }}>
                  <div style={{ background: '#0e2a1a', border: '1px solid #1e5a3a', color: '#86efac', padding: '6px 10px', borderRadius: 6 }}>
                    🟢 Alta: {txtPreview.filter((m: any) => m.confianza_autodetect === 'alta').length}
                  </div>
                  <div style={{ background: '#2a250e', border: '1px solid #5a4e1e', color: '#fcd34d', padding: '6px 10px', borderRadius: 6 }}>
                    🟡 Media: {txtPreview.filter((m: any) => m.confianza_autodetect === 'media').length}
                  </div>
                  <div style={{ background: '#2a1a1a', border: '1px solid #5a2a2a', color: '#fca5a5', padding: '6px 10px', borderRadius: 6 }}>
                    🔴 Baja: {txtPreview.filter((m: any) => m.confianza_autodetect === 'baja').length}
                  </div>
                  <div style={{ marginLeft: 'auto', color: '#888', padding: '6px 0' }}>Total: {txtPreview.length} movimientos</div>
                </div>

                {/* Tabla preview */}
                <div style={{ maxHeight: 380, overflowY: 'auto' as const, border: '1px solid #2a2a2a', borderRadius: 8, marginBottom: 12 }}>
                  <table style={{ width: '100%', fontSize: 10, color: '#ccc', borderCollapse: 'collapse' as const }}>
                    <thead style={{ position: 'sticky' as const, top: 0, background: '#1a1a1a' }}>
                      <tr>
                        <th style={{ padding: 8, textAlign: 'left' as const, borderBottom: '1px solid #2a2a2a' }}>Fecha</th>
                        <th style={{ padding: 8, textAlign: 'left' as const, borderBottom: '1px solid #2a2a2a' }}>Concepto</th>
                        <th style={{ padding: 8, textAlign: 'left' as const, borderBottom: '1px solid #2a2a2a' }}>Beneficiario</th>
                        <th style={{ padding: 8, textAlign: 'left' as const, borderBottom: '1px solid #2a2a2a' }}>Proy</th>
                        <th style={{ padding: 8, textAlign: 'left' as const, borderBottom: '1px solid #2a2a2a' }}>Categoría</th>
                        <th style={{ padding: 8, textAlign: 'right' as const, borderBottom: '1px solid #2a2a2a' }}>Cargo</th>
                        <th style={{ padding: 8, textAlign: 'right' as const, borderBottom: '1px solid #2a2a2a' }}>Abono</th>
                        <th style={{ padding: 8, textAlign: 'center' as const, borderBottom: '1px solid #2a2a2a' }}>Conf.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {txtPreview.map((m: any, i: number) => (
                        <tr key={i} style={{ borderBottom: '1px solid #1a1a1a' }}>
                          <td style={{ padding: 8 }}>{m.fecha}</td>
                          <td style={{ padding: 8, maxWidth: 280, overflow: 'hidden' as const, textOverflow: 'ellipsis' as const, whiteSpace: 'nowrap' as const }}>{m.concepto}</td>
                          <td style={{ padding: 8, color: '#aaa' }}>{m.beneficiario || '—'}</td>
                          <td style={{ padding: 8 }}>{m.proyecto_codigo || m.proyecto_nombre || '—'}</td>
                          <td style={{ padding: 8, color: '#888' }}>{m.categoria || '—'}</td>
                          <td style={{ padding: 8, textAlign: 'right' as const, color: '#fca5a5' }}>{m.tipo === 'cargo' ? F(m.monto) : ''}</td>
                          <td style={{ padding: 8, textAlign: 'right' as const, color: '#86efac' }}>{m.tipo === 'abono' ? F(m.monto) : ''}</td>
                          <td style={{ padding: 8, textAlign: 'center' as const }}>
                            {m.confianza_autodetect === 'alta' ? '🟢' : m.confianza_autodetect === 'media' ? '🟡' : '🔴'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Actions */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Btn size="sm" variant="default" onClick={() => { setTxtPreview(null); setTxtSummary(null); }}>← Volver a editar</Btn>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Btn size="sm" variant="default" onClick={() => { setShowTxtModal(null); setTxtPayload(''); setTxtPreview(null); setTxtSummary(null); setXlsResumen(null); }}>Cancelar</Btn>
                    <Btn size="sm" variant="primary" onClick={handleTxtConfirm}>✓ Importar {txtPreview.length} movimientos</Btn>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/* --------- Tab 3: Supervisi--n Fiscal ------------------------------------------------------------------------------------------------------------ */

// ═══════════════════════════════════════════════════════════════════════════
// TabCostosObra — Reporte de costos por obra con prorrateo de overhead/admin
// ═══════════════════════════════════════════════════════════════════════════
// Fórmula:
//   Costo total obra = Material + Luminarias + Equipos especiales + Nómina directa
//                    + (% ventas obra) × Overhead del mes
//                    + (% ventas obra) × Nómina admin del mes
//
// Donde % ventas obra = cobros del cliente atribuidos a obra X / total cobros mes
//
// Permite filtrar por mes. Muestra desglose por obra + KPIs mensuales.
// ═══════════════════════════════════════════════════════════════════════════
function TabCostosObra({ bankMovements, setBankMovements }: { bankMovements: BankMovement[]; setBankMovements: React.Dispatch<React.SetStateAction<BankMovement[]>> }) {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })

  // Obtener lista de meses disponibles
  const monthsAvail = useMemo(() => {
    const set = new Set<string>()
    bankMovements.forEach(m => {
      if (m.fecha && m.fecha.length >= 7) set.add(m.fecha.substring(0, 7))
    })
    return Array.from(set).sort((a, b) => b.localeCompare(a))
  }, [bankMovements])

  // Movimientos del mes seleccionado
  const monthMovs = useMemo(() =>
    bankMovements.filter(m => m.fecha && m.fecha.startsWith(selectedMonth)),
    [bankMovements, selectedMonth]
  )

  // Estructura: agrupar por obra
  type ObraStats = {
    proyecto: string
    material: number
    luminarias: number
    especiales: number
    nominaDirecta: number
    ingresos: number  // cobros del cliente atribuidos a esta obra
    overheadAsignado: number  // calculado al final
    nominaAdminAsignada: number  // calculado al final
    total: number  // calculado al final
  }

  const report = useMemo(() => {
    const obras = new Map<string, ObraStats>()
    let overheadPool = 0
    let nominaAdminPool = 0
    let totalIngresos = 0

    const getObra = (p: string): ObraStats => {
      if (!obras.has(p)) {
        obras.set(p, { proyecto: p, material: 0, luminarias: 0, especiales: 0, nominaDirecta: 0, ingresos: 0, overheadAsignado: 0, nominaAdminAsignada: 0, total: 0 })
      }
      return obras.get(p)!
    }

    for (const m of monthMovs) {
      const proyecto = m.proyecto_codigo || m.proyecto_sugerido || ''
      const cat = m.categoria_sugerida || 'otro'   // NIVEL 1 (naturaleza)
      const tg = m.tipo_gasto || ''                // NIVEL 2 (tipo de gasto)
      const monto = m.monto || 0
      const esEgresoProveedor = cat === 'pago_proveedor' || cat === 'anticipo_proveedor'

      if (m.tipo === 'cargo') {
        if (!proyecto) {
          // Sin proyecto → pool de overhead o nómina admin
          if (cat === 'nomina_admin' || cat === 'nomina_directa') nominaAdminPool += monto
          else if (cat === 'gasto_general') overheadPool += monto
          // impuestos, comisión banco, traspaso interno NO se prorratean a obras
        } else {
          const o = getObra(proyecto)
          if (cat === 'nomina_directa') o.nominaDirecta += monto
          else if (cat === 'gasto_general') overheadPool += monto  // gasto general aunque diga proyecto sigue siendo pool
          else if (esEgresoProveedor) {
            // Desglose por tipo de gasto (nivel 2)
            if (tg === 'luminarias') o.luminarias += monto
            else if (tg === 'instalaciones_especiales' || tg === 'cortinas_persianas') o.especiales += monto
            else o.material += monto  // material_electrico, insumos, herramienta, otro, o sin tipo → material
          }
          // Otros costos directos no clasificados se suman al material como catchall
          else if (cat === 'otro') o.material += monto
        }
      } else if (m.tipo === 'abono') {
        if (cat === 'cobro_cliente') {
          totalIngresos += monto
          if (proyecto) {
            const o = getObra(proyecto)
            o.ingresos += monto
          }
        }
      }
    }

    // Prorratear overhead y nómina admin
    const obrasArr = Array.from(obras.values())
    for (const o of obrasArr) {
      const pct = totalIngresos > 0 ? o.ingresos / totalIngresos : 0
      o.overheadAsignado = overheadPool * pct
      o.nominaAdminAsignada = nominaAdminPool * pct
      o.total = o.material + o.luminarias + o.especiales + o.nominaDirecta + o.overheadAsignado + o.nominaAdminAsignada
    }

    obrasArr.sort((a, b) => b.total - a.total)
    return { obras: obrasArr, overheadPool, nominaAdminPool, totalIngresos }
  }, [monthMovs])

  // Totales globales
  const totals = useMemo(() => {
    const t = report.obras.reduce((acc, o) => ({
      material: acc.material + o.material,
      luminarias: acc.luminarias + o.luminarias,
      especiales: acc.especiales + o.especiales,
      nominaDirecta: acc.nominaDirecta + o.nominaDirecta,
      overhead: acc.overhead + o.overheadAsignado,
      nominaAdmin: acc.nominaAdmin + o.nominaAdminAsignada,
      ingresos: acc.ingresos + o.ingresos,
      total: acc.total + o.total,
    }), { material: 0, luminarias: 0, especiales: 0, nominaDirecta: 0, overhead: 0, nominaAdmin: 0, ingresos: 0, total: 0 })
    return t
  }, [report])

  // Re-clasificar masivamente: persiste categorías en DB
  const [reclassifying, setReclassifying] = useState(false)
  const reclassifyAll = async () => {
    if (!confirm(`Re-clasificar movimientos con keywords nuevas? Respeta los que fijaste a mano.`)) return
    setReclassifying(true)
    try {
      // Solo los que NO están fijados manualmente
      // Los ligados a una OC tampoco: su categoría sale de la orden de compra.
      const sinTocar = (m: BankMovement) => m.categoria_manual || (!!m.purchase_order_id && m.tipo === 'cargo')
      const updates = bankMovements.filter(m => !sinTocar(m)).map(m => {
        const proyecto = m.proyecto_codigo || m.proyecto_sugerido || ''
        const rawCat = classifyConcepto(m.concepto || '', m.tipo)
        const finalCat = refineNominaCategory(rawCat, !!proyecto)
        return { id: m.id, categoria: granularToNaturaleza(finalCat), tipo_gasto: granularToTipoGasto(finalCat) || null }
      })
      // Procesar en batches de 50
      for (let i = 0; i < updates.length; i += 50) {
        const batch = updates.slice(i, i + 50)
        await Promise.all(batch.map(u =>
          supabase.from('bank_movements').update({ categoria: u.categoria, tipo_gasto: u.tipo_gasto }).eq('id', u.id)
        ))
      }
      // Refrescar state local
      setBankMovements(prev => prev.map(m => {
        if (sinTocar(m)) return m
        const proyecto = m.proyecto_codigo || m.proyecto_sugerido || ''
        const rawCat = classifyConcepto(m.concepto || '', m.tipo)
        const finalCat = refineNominaCategory(rawCat, !!proyecto)
        return { ...m, categoria_sugerida: granularToNaturaleza(finalCat), tipo_gasto: granularToTipoGasto(finalCat) || undefined }
      }))
      alert(`Re-clasificados ${updates.length} movimientos.`)
    } catch (err: any) {
      alert('Error: ' + (err.message || err))
    } finally {
      setReclassifying(false)
    }
  }

  return (
    <div>
      <SectionHeader
        title="Costos por obra"
        subtitle={`${report.obras.length} obras en el mes · Overhead pool: ${F(report.overheadPool)} · Nómina admin pool: ${F(report.nominaAdminPool)}`}
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              value={selectedMonth}
              onChange={e => setSelectedMonth(e.target.value)}
              style={{ padding: '6px 10px', fontSize: 12, background: '#1a1a1a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }}
            >
              {monthsAvail.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <Btn onClick={reclassifyAll} disabled={reclassifying}>
              {reclassifying ? 'Re-clasificando...' : 'Re-clasificar todos'}
            </Btn>
          </div>
        }
      />

      {/* KPI cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
        <KPICard label="Material eléctrico" value={F(totals.material)} color={CATEGORIA_COLORS.material_electrico} />
        <KPICard label="Luminarias" value={F(totals.luminarias)} color={CATEGORIA_COLORS.luminarias} />
        <KPICard label="Inst. especiales" value={F(totals.especiales)} color={CATEGORIA_COLORS.instalaciones_especiales} />
        <KPICard label="Nómina directa" value={F(totals.nominaDirecta)} color={CATEGORIA_COLORS.nomina_directa} />
        <KPICard label="Overhead prorrateado" value={F(totals.overhead)} color={CATEGORIA_COLORS.gasto_general} />
        <KPICard label="Nómina admin prorrateada" value={F(totals.nominaAdmin)} color={CATEGORIA_COLORS.nomina_admin} />
        <KPICard label="Ingresos del mes" value={F(totals.ingresos)} color="#10B981" />
        <KPICard label="Costo total" value={F(totals.total)} color="#fff" />
      </div>

      {/* Tabla por obra */}
      <div style={{ overflowX: 'auto' }}>
        <Table>
          <thead><tr>
            <Th>Obra</Th>
            <Th right>Material</Th>
            <Th right>Luminarias</Th>
            <Th right>Inst. esp.</Th>
            <Th right>Nóm. directa</Th>
            <Th right>Overhead %</Th>
            <Th right>Nóm. admin %</Th>
            <Th right>Ingresos</Th>
            <Th right>Costo total</Th>
            <Th right>Margen</Th>
          </tr></thead>
          <tbody>
            {report.obras.length === 0 && (
              <tr><td colSpan={10} style={{ padding: 20, textAlign: 'center', color: '#666' }}>Sin obras con movimientos en {selectedMonth}</td></tr>
            )}
            {report.obras.map(o => {
              const pct = report.totalIngresos > 0 ? (o.ingresos / report.totalIngresos) * 100 : 0
              const margen = o.ingresos - o.total
              const margenPct = o.ingresos > 0 ? (margen / o.ingresos) * 100 : 0
              return (
                <tr key={o.proyecto}>
                  <Td>
                    <span style={{ fontWeight: 600, color: '#fff' }}>{o.proyecto}</span>
                    {pct > 0 && <span style={{ marginLeft: 6, fontSize: 10, color: '#666' }}>({pct.toFixed(1)}% ventas)</span>}
                  </Td>
                  <Td right><span style={{ color: '#ccc' }}>{F(o.material)}</span></Td>
                  <Td right><span style={{ color: '#ccc' }}>{F(o.luminarias)}</span></Td>
                  <Td right><span style={{ color: '#ccc' }}>{F(o.especiales)}</span></Td>
                  <Td right><span style={{ color: '#ccc' }}>{F(o.nominaDirecta)}</span></Td>
                  <Td right><span style={{ color: '#888', fontStyle: 'italic' }}>{F(o.overheadAsignado)}</span></Td>
                  <Td right><span style={{ color: '#888', fontStyle: 'italic' }}>{F(o.nominaAdminAsignada)}</span></Td>
                  <Td right><span style={{ color: '#10B981', fontWeight: 600 }}>{F(o.ingresos)}</span></Td>
                  <Td right><span style={{ color: '#fff', fontWeight: 700 }}>{F(o.total)}</span></Td>
                  <Td right>
                    <span style={{ color: margen >= 0 ? '#10B981' : '#DC2626', fontWeight: 600 }}>
                      {F(margen)}
                    </span>
                    {o.ingresos > 0 && <span style={{ display: 'block', fontSize: 10, color: margen >= 0 ? '#10B981' : '#DC2626' }}>
                      {margenPct.toFixed(1)}%
                    </span>}
                  </Td>
                </tr>
              )
            })}
            {/* Totales */}
            {report.obras.length > 0 && (
              <tr style={{ borderTop: '2px solid #333', background: '#0d0d0d' }}>
                <Td><span style={{ fontWeight: 700, color: '#fff' }}>Total</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.material)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.luminarias)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.especiales)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.nominaDirecta)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.overhead)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.nominaAdmin)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#10B981' }}>{F(totals.ingresos)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: '#fff' }}>{F(totals.total)}</span></Td>
                <Td right><span style={{ fontWeight: 700, color: totals.ingresos - totals.total >= 0 ? '#10B981' : '#DC2626' }}>{F(totals.ingresos - totals.total)}</span></Td>
              </tr>
            )}
          </tbody>
        </Table>
      </div>

      {/* Nota sobre overhead/admin sin asignar */}
      {(report.overheadPool > 0 || report.nominaAdminPool > 0) && report.obras.length === 0 && (
        <div style={{ marginTop: 16, padding: 12, background: '#1a1a1a', border: '1px solid #333', borderRadius: 8, fontSize: 12, color: '#aaa' }}>
          Hay {F(report.overheadPool)} de overhead y {F(report.nominaAdminPool)} de nómina admin este mes pero ninguna obra con ingresos para prorratear. Asigna proyectos a los cobros de cliente para que el reporte cuadre.
        </div>
      )}
    </div>
  )
}

function KPICard({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div style={{ background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: 8, padding: 12, borderLeft: `3px solid ${color}` }}>
      <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: '#fff' }}>{value}</div>
    </div>
  )
}

function TabSupervision({ invoices, bankMovements }: { invoices: Invoice[]; bankMovements: BankMovement[] }) {
  const isMobile = useIsMobile()
  const [concLinks, setConcLinks] = useState<{ id: string; bank_movement_id: string; invoice_id: string; monto_aplicado: number }[]>([])
  const [monthOffset, setMonthOffset] = useState(0)
  const [vista, setVista] = useState<'facturas' | 'pagos'>('facturas')
  const supFactFilters = useColumnFilters()
  const supPagFilters = useColumnFilters()

  useEffect(() => {
    traerTodo(() => supabase.from('conciliacion_links').select('*'))
      .then(data => setConcLinks(data as any[]))
      .catch(e => console.error('[conc-links]', e))
  }, [])

  // Mes
  const now = new Date()
  const monthDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
  const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1)
  const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0, 23, 59, 59, 999)
  const monthLabel = monthDate.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' })
  const monthLabelCap = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)
  const inMonth = (f: string | undefined) => {
    if (!f) return false
    const s = f.length === 10 ? f + 'T00:00:00' : f.includes('T') ? f : f + 'T00:00:00'
    const d = new Date(s)
    return !isNaN(d.getTime()) && d >= monthStart && d <= monthEnd
  }

  const monthInvoices = invoices.filter(i => inMonth(i.fecha_emision) && i.estado !== 'cancelada')
  const monthMovements = bankMovements.filter(m => inMonth(m.fecha))

  // Sets de IDs vinculados
  const linkedInvIds = new Set(concLinks.map(l => l.invoice_id))
  const linkedMovIds = new Set(concLinks.map(l => l.bank_movement_id))
  // También considerar factura_match_id legacy
  const legacyLinkedInvIds = new Set(bankMovements.filter(m => m.factura_match_id).map(m => m.factura_match_id!))

  // Facturas relacionadas con otras (anticipos, NC, complementos de pago)
  const relatedUuids = new Set<string>()
  monthInvoices.forEach(inv => {
    if (inv.uuid_relacionado) relatedUuids.add(inv.uuid_relacionado.toUpperCase())
    if (inv.uuids_relacionados) inv.uuids_relacionados.forEach(u => relatedUuids.add(u.toUpperCase()))
  })

  // 1. FACTURAS SIN CONCILIAR: no tienen link en conciliacion_links, ni factura_match_id legacy, ni están referenciadas por otra factura
  const facturasSinConciliar = monthInvoices.filter(inv => {
    if (inv.conciliada) return false
    if (linkedInvIds.has(inv.id)) return false
    if (legacyLinkedInvIds.has(inv.id)) return false
    // Si su UUID está referenciado por otra factura (anticipo, NC), tampoco cuenta
    if (inv.uuid && relatedUuids.has(inv.uuid.toUpperCase())) return false
    // Si tiene tipo_relacion (es complemento, NC, etc.), no entra
    if (inv.tipo_relacion) return false
    return true
  })

  // 2. PAGOS SIN FACTURA: movimientos bancarios sin link ni factura_match_id
  const pagosSinFactura = monthMovements.filter(m => {
    if (m.conciliado) return false
    if (linkedMovIds.has(m.id)) return false
    if (m.factura_match_id) return false
    return true
  })

  // Totales
  const totalFacturasSC = facturasSinConciliar.reduce((s, i) => s + i.total, 0)
  const totalPagosSF = pagosSinFactura.reduce((s, m) => s + m.monto, 0)
  const totalCargosSF = pagosSinFactura.filter(m => m.tipo === 'cargo').reduce((s, m) => s + m.monto, 0)
  const totalAbonosSF = pagosSinFactura.filter(m => m.tipo === 'abono').reduce((s, m) => s + m.monto, 0)

  const tdStyle: React.CSSProperties = { padding: '6px 10px', fontSize: 11, borderBottom: '1px solid #1a1a1a' }

  // Column value getters for filters
  const getSupFactCol = (inv: Invoice, col: string): string => {
    const isEmitida = inv.direccion === 'emitida'
    switch (col) {
      case 'dir': return isEmitida ? 'EMI' : 'REC'
      case 'tipo': return CFDI_TYPE_LABELS[inv.tipo_comprobante] || inv.tipo_comprobante
      case 'mon': return inv.moneda || 'MXN'
      case 'cliente': return isEmitida ? (inv.receptor_nombre || '') : (inv.emisor_nombre || '')
      case 'estado': return INVOICE_STATUS_CONFIG[inv.estado]?.label || inv.estado
      default: return ''
    }
  }

  const getSupPagCol = (m: BankMovement, col: string): string => {
    switch (col) {
      case 'beneficiario': return m.beneficiario || '—'
      case 'proveedor': return m.proveedor || m.cliente || '—'
      case 'categoria': return m.categoria_sugerida || 'otro'
      case 'mon': return m.moneda || 'MXN'
      case 'tipo': return m.tipo || ''
      default: return ''
    }
  }

  const filteredFacturasSC = supFactFilters.applyFilters(facturasSinConciliar, getSupFactCol)
  const filteredPagosSF = supPagFilters.applyFilters(pagosSinFactura, getSupPagCol)

  return (
    <div>
      {/* Navegación mensual */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <button onClick={() => setMonthOffset(monthOffset - 1)} style={{ background: '#141414', border: '1px solid #333', borderRadius: 6, padding: '4px 12px', color: '#ccc', cursor: 'pointer', fontSize: 12 }}>◀ Mes anterior</button>
        <span style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>{monthLabelCap}</span>
        <button onClick={() => setMonthOffset(monthOffset + 1)} style={{ background: '#141414', border: '1px solid #333', borderRadius: 6, padding: '4px 12px', color: '#ccc', cursor: 'pointer', fontSize: 12 }}>Mes siguiente ▶</button>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 12, marginBottom: 20 }}>
        <KpiCard label="Facturas sin conciliar" value={facturasSinConciliar.length} color="#DC2626" icon={<FileText size={16} />} />
        <KpiCard label="Monto sin conciliar" value={F(totalFacturasSC)} color="#DC2626" icon={<DollarSign size={16} />} />
        <KpiCard label="Pagos sin factura" value={pagosSinFactura.length} color="#D97706" icon={<AlertTriangle size={16} />} />
        <KpiCard label="Monto pagos s/fact" value={F(totalPagosSF)} color="#D97706" icon={<DollarSign size={16} />} />
      </div>

      {/* Toggle vista */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 16 }}>
        {(['facturas', 'pagos'] as const).map(v => (
          <button key={v} onClick={() => setVista(v)} style={{
            padding: '6px 16px', fontSize: 12, fontWeight: vista === v ? 600 : 400,
            background: vista === v ? 'rgba(87,255,154,0.08)' : '#141414',
            border: vista === v ? '1px solid rgba(87,255,154,0.3)' : '1px solid #333',
            borderRadius: 6, color: vista === v ? '#10B981' : '#888', cursor: 'pointer',
          }}>
            {v === 'facturas' ? `Facturas sin conciliar (${facturasSinConciliar.length})` : `Pagos sin factura (${pagosSinFactura.length})`}
          </button>
        ))}
      </div>

      {/* Tabla: Facturas sin conciliar */}
      {vista === 'facturas' && (
        <div>
          {facturasSinConciliar.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: '#555', fontSize: 13 }}>Todas las facturas de {monthLabelCap} están conciliadas o relacionadas</div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Folio</Th>
                  <ThFilter label="Dir" values={facturasSinConciliar.map(i => getSupFactCol(i, 'dir'))} activeFilters={supFactFilters.getFilter('dir')} onFilterChange={s => supFactFilters.setFilter('dir', s)} />
                  <ThFilter label="Tipo" values={facturasSinConciliar.map(i => getSupFactCol(i, 'tipo'))} activeFilters={supFactFilters.getFilter('tipo')} onFilterChange={s => supFactFilters.setFilter('tipo', s)} />
                  <ThFilter label="Mon." values={facturasSinConciliar.map(i => getSupFactCol(i, 'mon'))} activeFilters={supFactFilters.getFilter('mon')} onFilterChange={s => supFactFilters.setFilter('mon', s)} />
                  <ThFilter label="Cliente / Proveedor" values={facturasSinConciliar.map(i => getSupFactCol(i, 'cliente'))} activeFilters={supFactFilters.getFilter('cliente')} onFilterChange={s => supFactFilters.setFilter('cliente', s)} />
                  <Th>RFC</Th><Th>Fecha</Th><Th right>Total</Th>
                  <ThFilter label="Estado" values={facturasSinConciliar.map(i => getSupFactCol(i, 'estado'))} activeFilters={supFactFilters.getFilter('estado')} onFilterChange={s => supFactFilters.setFilter('estado', s)} />
                </tr>
              </thead>
              <tbody>
                {filteredFacturasSC
                  .sort((a, b) => b.total - a.total)
                  .map(inv => {
                    const isEmitida = inv.direccion === 'emitida'
                    const isNom = inv.tipo_comprobante === 'N'
                    const who = isEmitida ? inv.receptor_nombre : inv.emisor_nombre
                    const rfc = isEmitida ? (inv.receptor_rfc || '') : (inv.emisor_rfc || '')
                    const mon = inv.moneda || 'MXN'
                    return (
                      <tr key={inv.id}>
                        <td style={{ ...tdStyle, fontWeight: 600, color: '#fff' }}>{inv.serie ? `${inv.serie}-${inv.folio}` : inv.folio}</td>
                        <td style={tdStyle}>
                          <span style={{
                            fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4,
                            background: isNom ? '#7C3AED22' : isEmitida ? '#2563EB22' : '#D9770622',
                            color: isNom ? '#7C3AED' : isEmitida ? '#2563EB' : '#D97706',
                          }}>{isEmitida ? 'EMI' : 'REC'}</span>
                        </td>
                        <td style={{ ...tdStyle, color: '#888' }}>{CFDI_TYPE_LABELS[inv.tipo_comprobante]}</td>
                        <td style={tdStyle}>
                          <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: mon === 'USD' ? '#10B98122' : '#2563EB22', color: mon === 'USD' ? '#10B981' : '#2563EB', fontFamily: 'monospace' }}>{mon}</span>
                        </td>
                        <td style={{ ...tdStyle, color: '#ccc' }}>{who}</td>
                        <td style={{ ...tdStyle, fontSize: 10, color: '#666', fontFamily: 'monospace' }}>{rfc}</td>
                        <td style={{ ...tdStyle, color: '#888' }}>{formatDate(inv.fecha_emision)}</td>
                        <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 600, color: isEmitida && !isNom ? '#10B981' : '#DC2626' }}>{F(inv.total)}</td>
                        <td style={tdStyle}><Badge label={INVOICE_STATUS_CONFIG[inv.estado]?.label || inv.estado} color={INVOICE_STATUS_CONFIG[inv.estado]?.color || '#555'} /></td>
                      </tr>
                    )
                  })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={7} style={{ ...tdStyle, fontWeight: 600, color: '#888', textAlign: 'right', borderTop: '1px solid #333' }}>Total</td>
                  <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: '#fff', borderTop: '1px solid #333' }}>{F(totalFacturasSC)}</td>
                  <td style={{ ...tdStyle, borderTop: '1px solid #333' }} />
                </tr>
              </tfoot>
            </Table>
          )}
        </div>
      )}

      {/* Tabla: Pagos sin factura */}
      {vista === 'pagos' && (
        <div>
          {pagosSinFactura.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: '#555', fontSize: 13 }}>Todos los movimientos bancarios de {monthLabelCap} tienen factura vinculada</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                <span style={{ fontSize: 11, color: '#888' }}>Cargos sin factura: <span style={{ color: '#DC2626', fontWeight: 600 }}>{F(totalCargosSF)}</span></span>
                <span style={{ fontSize: 11, color: '#888' }}>Abonos sin factura: <span style={{ color: '#10B981', fontWeight: 600 }}>{F(totalAbonosSF)}</span></span>
              </div>
              <Table>
                <thead>
                  <tr>
                    <Th>Fecha</Th><Th>Concepto</Th>
                    <ThFilter label="Beneficiario" values={pagosSinFactura.map(m => getSupPagCol(m, 'beneficiario'))} activeFilters={supPagFilters.getFilter('beneficiario')} onFilterChange={s => supPagFilters.setFilter('beneficiario', s)} />
                    <ThFilter label="Proveedor / Cliente" values={pagosSinFactura.map(m => getSupPagCol(m, 'proveedor'))} activeFilters={supPagFilters.getFilter('proveedor')} onFilterChange={s => supPagFilters.setFilter('proveedor', s)} />
                    <ThFilter label="Categoría" values={pagosSinFactura.map(m => getSupPagCol(m, 'categoria'))} activeFilters={supPagFilters.getFilter('categoria')} onFilterChange={s => supPagFilters.setFilter('categoria', s)} />
                    <ThFilter label="Mon." values={pagosSinFactura.map(m => getSupPagCol(m, 'mon'))} activeFilters={supPagFilters.getFilter('mon')} onFilterChange={s => supPagFilters.setFilter('mon', s)} />
                    <Th right>Cargo</Th><Th right>Abono</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPagosSF
                    .sort((a, b) => b.monto - a.monto)
                    .map(m => {
                      const entity = m.proveedor || m.cliente || '—'
                      const entityIcon = m.proveedor ? '🏢' : m.cliente ? '👤' : ''
                      const mon = m.moneda || 'MXN'
                      return (
                        <tr key={m.id}>
                          <td style={{ ...tdStyle, color: '#888' }}>{formatDate(m.fecha)}</td>
                          <td style={{ ...tdStyle, color: '#ccc', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.concepto}</td>
                          <td style={{ ...tdStyle, color: '#aaa' }}>{m.beneficiario || '—'}</td>
                          <td style={{ ...tdStyle, color: '#ccc' }}>{entityIcon} {entity}</td>
                          <td style={tdStyle}><Badge label={m.categoria_sugerida || 'otro'} color={
                            m.categoria_sugerida === 'nomina' ? '#A78BFA' :
                            m.categoria_sugerida === 'proveedor' || m.categoria_sugerida === 'proveedor_obra' ? '#D97706' :
                            m.categoria_sugerida === 'cobro_cliente' ? '#10B981' :
                            m.categoria_sugerida === 'traspaso' || m.categoria_sugerida === 'traspaso_interno' ? '#2563EB' :
                            m.categoria_sugerida === 'gasto_operativo' ? '#6B7280' : '#555'
                          } /></td>
                          <td style={tdStyle}>
                            <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: mon === 'USD' ? '#10B98122' : '#2563EB22', color: mon === 'USD' ? '#10B981' : '#2563EB', fontFamily: 'monospace' }}>{mon}</span>
                          </td>
                          <td style={{ ...tdStyle, textAlign: 'right' }}>{m.tipo === 'cargo' ? <span style={{ color: '#DC2626', fontWeight: 600 }}>{F(m.monto)}</span> : <span style={{ color: '#444' }}>—</span>}</td>
                          <td style={{ ...tdStyle, textAlign: 'right' }}>{m.tipo === 'abono' ? <span style={{ color: '#10B981', fontWeight: 600 }}>{F(m.monto)}</span> : <span style={{ color: '#444' }}>—</span>}</td>
                        </tr>
                      )
                    })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, fontWeight: 600, color: '#888', textAlign: 'right', borderTop: '1px solid #333' }}>Total</td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: '#DC2626', borderTop: '1px solid #333' }}>{F(totalCargosSF)}</td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: '#10B981', borderTop: '1px solid #333' }}>{F(totalAbonosSF)}</td>
                  </tr>
                </tfoot>
              </Table>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/* --------- Tab 4: Movimientos de Efectivo --------------------------------------------------------------------------------------------- */

function TabEfectivo() {
  const isMobile = useIsMobile()
  const [movements, setMovements] = useState<CashMovement[]>([])
  const [loading, setLoading] = useState(true)
  const efColFilters = useColumnFilters()
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    tipo: 'cobro_cliente' as 'cobro_cliente' | 'aportacion' | 'pago_proveedor' | 'nomina_efectivo' | 'viaticos' | 'gasolina' | 'gastos_generales' | 'comida' | 'papeleria' | 'mantenimiento' | 'envio_paqueteria' | 'herramientas' | 'otro_gasto',
    persona: '', concepto: '', monto: '', fecha: new Date().toISOString().substring(0, 10), proyecto_nombre: '',
    lead_id: '' as string,
    quotation_id: '' as string,
    // Orden de compra a la que se abona este egreso. Al guardarla, el disparador
    // de la base crea el pago en la orden: no se captura en Compras otra vez.
    purchase_order_id: '' as string,
    moneda: 'MXN' as 'MXN' | 'USD',
  })
  // TC para cobro cruzado (pago en moneda distinta a la de la cotización)
  const [convTc, setConvTc] = useState('')

  const startEdit = (m: CashMovement) => {
    setEditingId(m.id)
    setForm({
      tipo: m.tipo,
      persona: m.persona,
      concepto: m.concepto || '',
      monto: String(m.monto),
      fecha: m.fecha,
      proyecto_nombre: m.proyecto_nombre || '',
      lead_id: m.lead_id || '',
      quotation_id: m.quotation_id || '',
      purchase_order_id: (m as any).purchase_order_id || '',
      moneda: (m as any).moneda || 'MXN',
    })
    setConvTc(m.tc_aplicado ? String(m.tc_aplicado) : '')
    setShowForm(true)
  }
  // ── Recibo ──────────────────────────────────────────────────────────
  // El efectivo no deja rastro solo: el recibo firmado es la prueba de que el
  // dinero se entregó o se recibió. El folio se guarda para poder volver a
  // imprimir EL MISMO documento, no uno nuevo cada vez.
  const [reciboHtml, setReciboHtml] = useState<string | null>(null)
  const reciboIframe = useRef<HTMLIFrameElement>(null)

  const emitirRecibo = async (m: CashMovement) => {
    // La ventana se abre AQUÍ, todavía dentro del clic. Si se abriera después
    // de guardar el folio, el bloqueador de ventanas emergentes la mataría sin
    // avisar y el botón parecería no hacer nada — que es justo lo que pasaba.
    const ventana = window.open('', '_blank')
    try {
      let folio = m.folio_recibo || ''
      if (!folio) {
        folio = folioRecibo(m.direccion, m.fecha)
        const { error } = await supabase.from('cash_movements')
          .update({ folio_recibo: folio, recibo_emitido_at: new Date().toISOString() }).eq('id', m.id)
        if (error) throw error
        setMovements(prev => prev.map(x => x.id === m.id ? { ...x, folio_recibo: folio, recibo_emitido_at: new Date().toISOString() } : x))
      }
      const datos = {
        folio,
        direccion: m.direccion,
        tipo: m.tipo,
        persona: m.persona,
        concepto: m.concepto,
        monto: m.monto,
        moneda: m.moneda || 'MXN',
        fecha: m.fecha,
        proyecto: m.proyecto_nombre || null,
        lead: m.lead_name || null,
        cotizacion: m.quotation_name || null,
      }
      if (!abrirRecibo(construirReciboHTML(datos), ventana)) {
        // Sin ventana emergente: se enseña dentro de la app y se imprime desde ahí.
        setReciboHtml(construirReciboHTML(datos, { autoPrint: false }))
      }
    } catch (e: any) {
      ventana?.close()
      alert('No se pudo generar el recibo: ' + (e?.message || e))
    }
  }

  // ── Comprobante ─────────────────────────────────────────────────────
  // Lo que devuelve la contraparte: la hoja firmada escaneada, el ticket, la
  // foto del depósito. Se guarda en el bucket `payment-receipts`.
  const compRef = useRef<HTMLInputElement>(null)
  const [movParaComprobante, setMovParaComprobante] = useState<CashMovement | null>(null)
  const [subiendoComp, setSubiendoComp] = useState<string>('')

  const pedirComprobante = (m: CashMovement) => { setMovParaComprobante(m); compRef.current?.click() }

  const subirComprobante = async (file: File) => {
    const m = movParaComprobante
    if (!m || !file) return
    if (file.size > 15 * 1024 * 1024) { alert('El archivo pesa más de 15 MB. Comprímelo o toma la foto en menor calidad.'); return }
    setSubiendoComp(m.id)
    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `efectivo/${m.id}/${Date.now()}.${ext}`
      const { error: upErr } = await supabase.storage.from('payment-receipts').upload(path, file, { upsert: true })
      if (upErr) throw upErr
      const patch = {
        comprobante_path: path,
        comprobante_nombre: file.name,
        comprobante_tipo: file.type || null,
        comprobante_subido_at: new Date().toISOString(),
      }
      const { error } = await supabase.from('cash_movements').update(patch).eq('id', m.id)
      if (error) throw error
      setMovements(prev => prev.map(x => x.id === m.id ? { ...x, ...patch } : x))
    } catch (e: any) {
      alert('No se pudo subir el comprobante: ' + (e?.message || e))
    }
    setSubiendoComp('')
    setMovParaComprobante(null)
    if (compRef.current) compRef.current.value = ''
  }

  const verComprobante = (m: CashMovement) => {
    if (!m.comprobante_path) return
    const url = supabase.storage.from('payment-receipts').getPublicUrl(m.comprobante_path).data.publicUrl
    window.open(url, '_blank')
  }

  const quitarComprobante = async (m: CashMovement) => {
    if (!confirm(`¿Quitar el comprobante «${m.comprobante_nombre || 'archivo'}» de este movimiento?`)) return
    if (m.comprobante_path) await supabase.storage.from('payment-receipts').remove([m.comprobante_path])
    const patch = { comprobante_path: null, comprobante_nombre: null, comprobante_tipo: null, comprobante_subido_at: null }
    await supabase.from('cash_movements').update(patch).eq('id', m.id)
    setMovements(prev => prev.map(x => x.id === m.id ? { ...x, ...patch } : x))
  }

  const handleDelete = async (m: CashMovement) => {
    if (!confirm(`¿Eliminar movimiento de ${m.persona} por ${F(m.monto)} del ${formatDate(m.fecha)}?\n\nEsta acción no se puede deshacer.`)) return
    const { error } = await supabase.from('cash_movements').delete().eq('id', m.id)
    if (error) { alert('Error: ' + error.message); return }
    load()
  }
  // Catálogos para los dropdowns de lead y cotización
  const [leads, setLeads] = useState<Array<{ id: string; name: string; company?: string }>>([])
  const [quotations, setQuotations] = useState<Array<{ id: string; name: string; specialty: string; total: number; notes?: string | null; stage?: string | null; archived_at?: string | null; vigente?: boolean | null; version_group_id?: string | null }>>([])
  // Ordenes de compra a las que se puede abonar un egreso de caja. El pago en la
  // orden se crea solo; aqui solo se elige a cual.
  const [ordenes, setOrdenes] = useState<any[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploadPreview, setUploadPreview] = useState<any[] | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')

  const load = async () => {
    const [{ data: movsData }, { data: leadsData }, { data: cotsData }] = await Promise.all([
      supabase.from('cash_movements').select('*').order('fecha', { ascending: false }),
      supabaseAll.from('leads').select('id, name, company').order('name'),
      supabaseAll.from('quotations').select('id, name, specialty, total, notes, stage, archived_at, vigente, version_group_id').eq('vigente', true).order('updated_at', { ascending: false }),
    ])
    const leadsMap = new Map((leadsData || []).map((l: any) => [l.id, l]))
    const cotsMap = new Map((cotsData || []).map((c: any) => [c.id, c]))
    setMovements((movsData || []).map((m: any) => ({
      id: m.id, tipo: m.tipo, direccion: m.direccion, persona: m.persona,
      concepto: m.concepto, monto: Number(m.monto), fecha: m.fecha, proyecto_nombre: m.proyecto_nombre,
      lead_id: m.lead_id, quotation_id: m.quotation_id,
      purchase_order_id: m.purchase_order_id ?? null,
      moneda: (m.moneda || 'MXN') as 'MXN' | 'USD',
      tc_aplicado: m.tc_aplicado ?? null,
      monto_cotizacion: m.monto_cotizacion ?? null,
      moneda_cotizacion: m.moneda_cotizacion ?? null,
      lead_name: m.lead_id ? (leadsMap.get(m.lead_id)?.name || '') : '',
      quotation_name: m.quotation_id ? (cotsMap.get(m.quotation_id)?.name || '') : '',
      folio_recibo: m.folio_recibo ?? null,
      recibo_emitido_at: m.recibo_emitido_at ?? null,
      comprobante_path: m.comprobante_path ?? null,
      comprobante_nombre: m.comprobante_nombre ?? null,
      comprobante_subido_at: m.comprobante_subido_at ?? null,
    })))
    setLeads(leadsData || [])
    setQuotations(cotsData || [])
    setLoading(false)

    // Las canceladas no: abonarle efectivo a una orden cancelada no significa nada.
    supabaseAll.from('purchase_orders')
      .select('id,folio,po_number,descripcion,total,currency,status,tipo,lead_id,supplier_id,suppliers(name),purchase_order_payments(amount)')
      .neq('status', 'cancelada')
      .order('created_at', { ascending: false })
      .then(({ data }) => setOrdenes((data as any[]) || []))
  }

  // Refresca SOLO los catálogos de lead/cotización (sin recargar toda la lista)
  const loadCatalogs = async () => {
    const [{ data: leadsData }, { data: cotsData }] = await Promise.all([
      supabaseAll.from('leads').select('id, name, company').order('name'),
      supabaseAll.from('quotations').select('id, name, specialty, total, notes, stage, archived_at, vigente, version_group_id').order('updated_at', { ascending: false }),
    ])
    if (leadsData) setLeads(leadsData)
    if (cotsData) setQuotations(cotsData)
  }

  useEffect(() => { load() }, [])
  // Al abrir el formulario, traer leads/cotizaciones frescos (por si se crearon/editaron en otra parte)
  useEffect(() => { if (showForm) loadCatalogs() }, [showForm])
  // Y refrescar catálogos cuando la ventana vuelve al foco
  useEffect(() => {
    const onFocus = () => { loadCatalogs() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // Cotizaciones filtradas por lead seleccionado (via notes.lead_id en quotations)
  //
  // Tres filtros, en este orden:
  //   1. Del lead elegido.
  //   2. No archivadas ("borradas").
  //   3. SOLO LA VERSIÓN VIGENTE de cada grupo. Sin esto, una cotización con
  //      tres versiones se ofrecía tres veces —A, FOT y V2 de KIBRIT
  //      Iluminación— como si fueran tres ventas distintas, y el cobro podía
  //      quedar colgado de una versión muerta. Hay 22 grupos de versiones en
  //      la base: son 30 renglones fantasma en cualquier lista sin filtrar.
  //
  // La que YA tiene ligada el movimiento se conserva aunque esté archivada o
  // sea una versión vieja: quitarla dejaría el campo en blanco y perdería el
  // vínculo real al guardar.
  const quotationsForLead = (() => {
    const delLead = form.lead_id
      ? quotations.filter(q => {
          try {
            const meta = JSON.parse(q.notes || '{}')
            return meta.lead_id === form.lead_id
          } catch { return false }
        })
      : quotations
    const vivas = soloVigentes(noArchivada(delLead).filter(q => !q.archived_at))
    const ligada = form.quotation_id ? quotations.find(q => q.id === form.quotation_id) : null
    return ligada && !vivas.some(q => q.id === ligada.id) ? [ligada, ...vivas] : vivas
  })()

  // Moneda de una cotización (de notes.currency; default MXN)
  const quoteCur = (q: any): 'MXN' | 'USD' => {
    try { const n = JSON.parse(q?.notes || '{}'); return n.currency === 'USD' ? 'USD' : 'MXN' } catch { return 'MXN' }
  }
  const selectedQuote = form.quotation_id ? quotations.find(q => q.id === form.quotation_id) : null
  const quoteCurrency = selectedQuote ? quoteCur(selectedQuote) : null
  // ¿El cobro es en una moneda distinta a la de la cotización? (solo aplica a cobros de cliente)
  const needsConversion = !!(form.tipo === 'cobro_cliente' && quoteCurrency && quoteCurrency !== form.moneda)
  const tcNum = parseFloat(convTc) || 0
  const montoNum = parseFloat(form.monto) || 0
  const montoCotizacion = !needsConversion || !tcNum ? 0
    : form.moneda === 'MXN' && quoteCurrency === 'USD' ? Math.round((montoNum / tcNum) * 100) / 100
    : form.moneda === 'USD' && quoteCurrency === 'MXN' ? Math.round((montoNum * tcNum) * 100) / 100
    : montoNum

  const handleSave = async () => {
    const monto = parseFloat(form.monto)
    if (!monto || monto <= 0) { alert('Ingresa un monto válido'); return }
    if (!form.persona.trim()) { alert('Ingresa la persona'); return }
    if (needsConversion && (!tcNum || tcNum <= 0)) { alert(`El cobro es en ${form.moneda} pero la cotización está en ${quoteCurrency}. Ingresa el tipo de cambio para convertir.`); return }
    setSaving(true)
    const direccion = (form.tipo === 'cobro_cliente' || form.tipo === 'aportacion') ? 'ingreso' : 'egreso'
    const payload = {
      tipo: form.tipo, direccion, persona: form.persona.trim(),
      concepto: form.concepto.trim(), monto, fecha: form.fecha,
      proyecto_nombre: form.proyecto_nombre.trim() || null,
      lead_id: form.lead_id || null,
      quotation_id: form.quotation_id || null,
      purchase_order_id: form.purchase_order_id || null,
      moneda: form.moneda,
      // Cobro cruzado: guarda TC + equivalente en la moneda de la cotización
      tc_aplicado: needsConversion ? tcNum : null,
      moneda_cotizacion: needsConversion ? quoteCurrency : null,
      monto_cotizacion: needsConversion ? montoCotizacion : null,
    }
    let error
    if (editingId) {
      ;({ error } = await supabase.from('cash_movements').update(payload).eq('id', editingId))
    } else {
      ;({ error } = await supabase.from('cash_movements').insert(payload))
    }
    if (error) { alert('Error: ' + error.message); setSaving(false); return }
    setForm({ tipo: 'cobro_cliente', persona: '', concepto: '', monto: '', fecha: new Date().toISOString().substring(0, 10), proyecto_nombre: '', lead_id: '', quotation_id: '', purchase_order_id: '', moneda: 'MXN' })
    setConvTc('')
    setEditingId(null)
    setShowForm(false)
    setSaving(false)
    load()
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadError('')
    try {
      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs' as any)
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: 'array', cellDates: true })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' })
      if (!rows.length) { setUploadError('El archivo está vacío'); return }

      // Normalize column names (case-insensitive, trimmed)
      const normalize = (s: string) => s.toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
      const colMap: Record<string, string> = {}
      const firstRow = rows[0]
      for (const key of Object.keys(firstRow)) {
        const n = normalize(key)
        if (n.includes('tipo')) colMap['tipo'] = key
        else if (n.includes('persona') || n.includes('empresa') || n.includes('cliente') || n.includes('proveedor') || n.includes('empleado') || n.includes('nombre')) colMap['persona'] = key
        else if (n.includes('concepto') || n.includes('descripcion') || n.includes('detalle')) colMap['concepto'] = key
        else if (n.includes('monto') || n.includes('cantidad') || n.includes('importe') || n.includes('total') || n.includes('amount')) colMap['monto'] = key
        else if (n.includes('fecha') || n.includes('date')) colMap['fecha'] = key
        else if (n.includes('proyecto') || n.includes('project') || n.includes('obra')) colMap['proyecto'] = key
      }

      if (!colMap['monto']) { setUploadError('No se encontró columna de Monto/Importe en el Excel. Columnas detectadas: ' + Object.keys(firstRow).join(', ')); return }

      const parsed = rows.map((r: any) => {
        const rawTipo = normalize(String(r[colMap['tipo']] || ''))
        let tipo = 'pago_proveedor'
        if (rawTipo.includes('cobro') || rawTipo.includes('ingreso') || rawTipo.includes('cliente')) tipo = 'cobro_cliente'
        else if (rawTipo.includes('nomina') || rawTipo.includes('nómina') || rawTipo.includes('sueldo')) tipo = 'nomina_efectivo'

        let monto = 0
        const rawMonto = r[colMap['monto']]
        if (typeof rawMonto === 'number') monto = Math.abs(rawMonto)
        else monto = Math.abs(parseFloat(String(rawMonto).replace(/[$,]/g, '')) || 0)

        let fecha = new Date().toISOString().substring(0, 10)
        const rawFecha = r[colMap['fecha']]
        if (rawFecha instanceof Date) fecha = rawFecha.toISOString().substring(0, 10)
        else if (rawFecha) {
          const d = new Date(rawFecha)
          if (!isNaN(d.getTime())) fecha = d.toISOString().substring(0, 10)
        }

        return {
          tipo, persona: String(r[colMap['persona']] || '').trim(),
          concepto: String(r[colMap['concepto']] || '').trim(),
          monto, fecha,
          proyecto_nombre: String(r[colMap['proyecto']] || '').trim() || null,
          direccion: tipo === 'cobro_cliente' ? 'ingreso' : 'egreso',
          _valid: monto > 0,
        }
      }).filter((r: any) => r._valid)

      if (!parsed.length) { setUploadError('No se encontraron filas con monto válido'); return }
      setUploadPreview(parsed)
    } catch (err: any) {
      setUploadError('Error al leer el archivo: ' + err.message)
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const handleBulkInsert = async () => {
    if (!uploadPreview?.length) return
    setUploading(true)
    const toInsert = uploadPreview.map(({ _valid, ...rest }: any) => rest)
    const { error } = await supabase.from('cash_movements').insert(toInsert)
    if (error) { alert('Error al insertar: ' + error.message); setUploading(false); return }
    setUploadPreview(null)
    setUploading(false)
    load()
  }

  const cobros = movements.filter(m => m.tipo === 'cobro_cliente')
  const aportaciones = movements.filter(m => m.tipo === 'aportacion')
  const pagos = movements.filter(m => m.tipo === 'pago_proveedor')
  const nomina = movements.filter(m => m.tipo === 'nomina_efectivo')
  const viaticos = movements.filter(m => m.tipo === 'viaticos')
  const gasolina = movements.filter(m => m.tipo === 'gasolina')
  const comida = movements.filter(m => m.tipo === 'comida')
  const papeleria = movements.filter(m => m.tipo === 'papeleria')
  const mantenimiento = movements.filter(m => m.tipo === 'mantenimiento')
  const envioPaqueteria = movements.filter(m => m.tipo === 'envio_paqueteria')
  const herramientas = movements.filter(m => m.tipo === 'herramientas')
  const gastosGenerales = movements.filter(m => m.tipo === 'gastos_generales')
  const otroGasto = movements.filter(m => m.tipo === 'otro_gasto')

  const sum = (arr: typeof movements) => arr.reduce((s, m) => s + m.monto, 0)
  const totalCobros = sum(cobros)
  const totalAportaciones = sum(aportaciones)
  const totalPagos = sum(pagos)
  const totalNomina = sum(nomina)
  const totalViaticos = sum(viaticos)
  const totalGasolina = sum(gasolina)
  const totalComida = sum(comida)
  const totalPapeleria = sum(papeleria)
  const totalMantenimiento = sum(mantenimiento)
  const totalEnvioPaqueteria = sum(envioPaqueteria)
  const totalHerramientas = sum(herramientas)
  const totalGastosGenerales = sum(gastosGenerales)
  const totalOtroGasto = sum(otroGasto)

  // Total egresos = todo lo que NO es cobro_cliente ni aportacion
  const totalEgresos = totalPagos + totalNomina + totalViaticos + totalGasolina + totalComida + totalPapeleria + totalMantenimiento + totalEnvioPaqueteria + totalHerramientas + totalGastosGenerales + totalOtroGasto
  const totalIngresos = totalCobros + totalAportaciones
  const efectivoNeto = totalIngresos - totalEgresos

  const getEfCol = (m: CashMovement, col: string): string => {
    switch (col) {
      case 'tipo': return m.tipo === 'cobro_cliente' ? 'Cobro' : m.tipo === 'pago_proveedor' ? 'Pago' : 'Nomina'
      case 'persona': return m.persona || ''
      case 'proyecto': return m.proyecto_nombre || '—'
      case 'direccion': return m.direccion || ''
      default: return ''
    }
  }

  const filteredMovements = efColFilters.applyFilters(movements, getEfCol)
  const inputStyle: React.CSSProperties = { width: '100%', padding: '8px 10px', fontSize: 13, background: '#1a1a1a', border: '1px solid #333', borderRadius: 6, color: '#fff', fontFamily: 'inherit' }

  if (loading) return <div style={{ textAlign: 'center', padding: 40, color: '#666' }}>Cargando movimientos...</div>

  return (
    <div>
      {/* INGRESOS — verde */}
      <div style={{ marginBottom: 8 }}>
        <div style={{ fontSize: 10, color: '#10B981', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Ingresos</div>
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)', gap: 8 }}>
          <KpiCard label="💰 Cobros" value={F(totalCobros)} color="#10B981" icon={<DollarSign size={14} />} />
          <KpiCard label="🏦 Aportaciones" value={F(totalAportaciones)} color="#22c55e" icon={<DollarSign size={14} />} />
          <KpiCard label="∑ Total ingresos" value={F(totalIngresos)} color="#10B981" icon={<DollarSign size={14} />} />
        </div>
      </div>

      {/* EGRESOS — naranja/rojo */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 10, color: '#D97706', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Egresos</div>
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 8 }}>
          <KpiCard label="📦 Proveedores" value={F(totalPagos)} color="#D97706" icon={<Banknote size={14} />} />
          <KpiCard label="👥 Nómina" value={F(totalNomina)} color="#A78BFA" icon={<Users size={14} />} />
          <KpiCard label="✈️ Viáticos" value={F(totalViaticos)} color="#06B6D4" icon={<Banknote size={14} />} />
          <KpiCard label="⛽ Gasolina" value={F(totalGasolina)} color="#F59E0B" icon={<Banknote size={14} />} />
          <KpiCard label="🍽️ Comida" value={F(totalComida)} color="#EC4899" icon={<Banknote size={14} />} />
          <KpiCard label="📋 Gastos generales" value={F(totalGastosGenerales)} color="#9CA3AF" icon={<Banknote size={14} />} />
          <KpiCard label="🛠️ Herramientas / Mant." value={F(totalHerramientas + totalMantenimiento)} color="#7C3AED" icon={<Banknote size={14} />} />
          <KpiCard label="∑ Total egresos" value={F(totalEgresos)} color="#DC2626" icon={<Banknote size={14} />} />
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', marginBottom: 16, flexWrap: 'wrap', gap: isMobile ? 8 : 0 }}>
        <div style={{ fontSize: 13, color: '#666', flex: isMobile ? '1 1 100%' : 'initial' }}>
          Efectivo neto del mes: <span style={{ color: efectivoNeto >= 0 ? '#10B981' : '#DC2626', fontWeight: 700 }}>
            {F(efectivoNeto)}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, width: isMobile ? '100%' : 'auto' }}>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleFileUpload} />
          {/* Comprobante de un movimiento: foto del ticket, hoja firmada o PDF */}
          <input ref={compRef} type="file" accept="image/*,application/pdf" capture="environment" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) subirComprobante(f) }} />
          <Btn size="sm" style={{ flex: isMobile ? 1 : 'initial' }} onClick={() => fileRef.current?.click()}><Upload size={12} /> Subir Excel</Btn>
          <Btn size="sm" variant="primary" style={{ flex: isMobile ? 1 : 'initial' }} onClick={() => { setEditingId(null); setConvTc(''); setShowForm(true) }}><Plus size={12} /> Registrar movimiento</Btn>
        </div>
      </div>

      {/* Recibo dentro de la app — respaldo cuando el navegador bloquea la
          ventana emergente. Se imprime desde aquí igual que desde la ventana. */}
      {reciboHtml && (
        <div onClick={() => setReciboHtml(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 12, width: 'min(820px, 96vw)', height: 'min(90vh, 1000px)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #ddd', background: '#f5f5f5' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#111', flex: 1 }}>Recibo</span>
              <button onClick={() => { reciboIframe.current?.contentWindow?.focus(); reciboIframe.current?.contentWindow?.print() }}
                style={{ padding: '6px 14px', borderRadius: 7, border: 'none', background: '#111', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                Imprimir
              </button>
              <button onClick={() => setReciboHtml(null)}
                style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', display: 'flex' }}><X size={18} /></button>
            </div>
            <iframe ref={reciboIframe} srcDoc={reciboHtml} title="Recibo" style={{ flex: 1, border: 'none', width: '100%' }} />
          </div>
        </div>
      )}

      {/* Error de upload */}
      {uploadError && (
        <div style={{ background: '#2a1515', border: '1px solid #DC2626', borderRadius: 8, padding: '10px 14px', marginBottom: 16, color: '#DC2626', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{uploadError}</span>
          <button onClick={() => setUploadError('')} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer' }}><X size={14} /></button>
        </div>
      )}

      {/* Preview modal de upload */}
      {uploadPreview && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setUploadPreview(null)}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#1a1a1a', border: '1px solid #333', borderRadius: 12, padding: 24, width: Math.min(700, window.innerWidth - 32), maxHeight: '85vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Vista previa — {uploadPreview.length} movimientos</span>
              <button onClick={() => setUploadPreview(null)} style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <div style={{ maxHeight: '55vh', overflow: 'auto', borderRadius: 8, border: '1px solid #222' }}>
              <Table>
                <thead>
                  <tr><Th>Fecha</Th><Th>Tipo</Th><Th>Persona</Th><Th>Concepto</Th><Th>Proyecto</Th><Th right>Monto</Th></tr>
                </thead>
                <tbody>
                  {uploadPreview.map((r: any, i: number) => (
                    <tr key={i}>
                      <Td muted>{r.fecha}</Td>
                      <Td><Badge label={r.tipo === 'cobro_cliente' ? 'Cobro' : r.tipo === 'pago_proveedor' ? 'Pago' : 'Nómina'} color={r.tipo === 'cobro_cliente' ? '#10B981' : r.tipo === 'pago_proveedor' ? '#D97706' : '#A78BFA'} /></Td>
                      <Td><span style={{ color: '#fff' }}>{r.persona || '—'}</span></Td>
                      <Td muted>{r.concepto || '—'}</Td>
                      <Td muted>{r.proyecto_nombre || '—'}</Td>
                      <Td right style={{ fontWeight: 600, color: r.direccion === 'ingreso' ? '#10B981' : '#ccc' }}>{r.direccion === 'ingreso' ? '+' : '-'}{F(r.monto)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#888', flex: 1 }}>Total: {F(uploadPreview.reduce((s: number, r: any) => s + (r.direccion === 'ingreso' ? r.monto : -r.monto), 0))}</span>
              <Btn size="sm" onClick={() => setUploadPreview(null)}>Cancelar</Btn>
              <Btn size="sm" variant="primary" disabled={uploading} onClick={handleBulkInsert}>
                {uploading ? <><Loader2 size={12} className="spin" /> Insertando...</> : `Insertar ${uploadPreview.length} movimientos`}
              </Btn>
            </div>
          </div>
        </div>
      )}

      {/* Modal de registro / edición */}
      {showForm && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => { setShowForm(false); setEditingId(null); setForm({ tipo: 'cobro_cliente', persona: '', concepto: '', monto: '', fecha: new Date().toISOString().substring(0, 10), proyecto_nombre: '', lead_id: '', quotation_id: '', purchase_order_id: '', moneda: 'MXN' }); setConvTc('') }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#1a1a1a', border: '1px solid #333', borderRadius: 12, padding: 24, width: Math.min(440, window.innerWidth - 32), maxHeight: '90vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>{editingId ? 'Editar movimiento de efectivo' : 'Registrar movimiento de efectivo'}</span>
              <button onClick={() => { setShowForm(false); setEditingId(null); setForm({ tipo: 'cobro_cliente', persona: '', concepto: '', monto: '', fecha: new Date().toISOString().substring(0, 10), proyecto_nombre: '', lead_id: '', quotation_id: '', purchase_order_id: '', moneda: 'MXN' }); setConvTc('') }} style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', fontSize: 18 }}><X size={18} /></button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Tipo</label>
                <select value={form.tipo} onChange={e => setForm({ ...form, tipo: e.target.value as any })} style={{ ...inputStyle, cursor: 'pointer' }}>
                  <optgroup label="Ingresos">
                    <option value="cobro_cliente">💰 Cobro de cliente</option>
                    <option value="aportacion">🏦 Aportación</option>
                  </optgroup>
                  <optgroup label="Egresos — operativos">
                    <option value="pago_proveedor">📦 Pago a proveedor</option>
                    <option value="nomina_efectivo">👥 Nómina efectivo</option>
                    <option value="viaticos">✈️ Viáticos</option>
                    <option value="gasolina">⛽ Gasolina</option>
                    <option value="comida">🍽️ Comida / Restaurantes</option>
                    <option value="envio_paqueteria">📮 Envío / Paquetería</option>
                  </optgroup>
                  <optgroup label="Egresos — administrativos">
                    <option value="gastos_generales">📋 Gastos generales</option>
                    <option value="papeleria">📎 Papelería / Oficina</option>
                    <option value="mantenimiento">🔧 Mantenimiento</option>
                    <option value="herramientas">🛠️ Herramientas</option>
                  </optgroup>
                  <option value="otro_gasto">❓ Otro gasto</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Persona / Empresa *</label>
                <input value={form.persona} onChange={e => setForm({ ...form, persona: e.target.value })} placeholder="Nombre del cliente, proveedor o empleado" style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Concepto</label>
                <input value={form.concepto} onChange={e => setForm({ ...form, concepto: e.target.value })} placeholder="Descripción del pago" style={inputStyle} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.3fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Monto *</label>
                  <input type="number" value={form.monto} onChange={e => setForm({ ...form, monto: e.target.value })} placeholder="0.00" min="0" step="0.01" style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Moneda</label>
                  <select value={form.moneda} onChange={e => setForm({ ...form, moneda: e.target.value as 'MXN' | 'USD' })} style={{ ...inputStyle, cursor: 'pointer' }}>
                    <option value="MXN">🇲🇽 MXN</option>
                    <option value="USD">🇺🇸 USD</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Fecha</label>
                  <input type="date" value={form.fecha} onChange={e => setForm({ ...form, fecha: e.target.value })} style={inputStyle} />
                </div>
              </div>
              {/* Lead + Cotización (vinculación opcional pero útil para reportes) */}
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                  Lead (opcional)
                  <button type="button" onClick={() => loadCatalogs()} title="Refrescar lista de leads y cotizaciones" style={{ background: 'none', border: '1px solid #333', borderRadius: 5, color: '#10B981', cursor: 'pointer', padding: '1px 6px', fontSize: 10, fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 3 }}>↻ Actualizar</button>
                </label>
                <select
                  value={form.lead_id}
                  onChange={e => {
                    const newLeadId = e.target.value
                    const selectedLead = leads.find(l => l.id === newLeadId)
                    setForm({
                      ...form,
                      lead_id: newLeadId,
                      // Si el cliente del lead matchea con el selector de cotización actual, manténlo;
                      // de lo contrario resetea quotation_id
                      quotation_id: newLeadId ? '' : form.quotation_id,
                      // Auto-popular persona con el nombre del lead si está vacío
                      persona: form.persona || (selectedLead ? (selectedLead.company || selectedLead.name) : ''),
                    })
                  }}
                  style={{ ...inputStyle, cursor: 'pointer' }}
                >
                  <option value="">— Sin vincular —</option>
                  {leads.map(l => (
                    <option key={l.id} value={l.id}>{l.name}{l.company ? ` · ${l.company}` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>
                  Cotización (opcional)
                  {form.lead_id && (
                    <span style={{ marginLeft: 6, color: '#10B981', fontSize: 10 }}>
                      · filtrado por lead ({quotationsForLead.length})
                    </span>
                  )}
                </label>
                <select
                  value={form.quotation_id}
                  onChange={e => {
                    const newCotId = e.target.value
                    const cot = quotations.find(q => q.id === newCotId)
                    setForm({
                      ...form,
                      quotation_id: newCotId,
                      // Auto-popular proyecto_nombre con el nombre de la cotización si está vacío
                      proyecto_nombre: form.proyecto_nombre || (cot?.name || ''),
                    })
                  }}
                  style={{ ...inputStyle, cursor: 'pointer' }}
                >
                  <option value="">— Sin vincular —</option>
                  {quotationsForLead.map(q => (
                    <option key={q.id} value={q.id}>{q.name} ({q.specialty.toUpperCase()})</option>
                  ))}
                </select>
              </div>
              {/* Egreso ligado a una orden de compra: el pago aparece solo en la orden */}
              {form.tipo !== 'cobro_cliente' && form.tipo !== 'aportacion' && (() => {
                // Solo ordenes de la misma moneda: una orden en dolares no se abona
                // con pesos de la caja, y el disparador lo rechaza de todos modos.
                const candidatas = ordenes.filter(o =>
                  (o.currency || 'MXN') === form.moneda &&
                  (!form.lead_id || o.lead_id === form.lead_id))
                const elegida = ordenes.find(o => o.id === form.purchase_order_id)
                const saldoDe = (o: any) => Number(o.total || 0) -
                  (o.purchase_order_payments || []).reduce((a: number, x: any) => a + Number(x.amount || 0), 0)
                const monto = parseFloat(form.monto) || 0
                const saldo = elegida ? saldoDe(elegida) : 0
                return (
                  <div>
                    <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>
                      Orden de compra (opcional)
                      {form.lead_id && (
                        <span style={{ marginLeft: 6, color: '#10B981', fontSize: 10 }}>
                          · filtrado por lead ({candidatas.length})
                        </span>
                      )}
                    </label>
                    <select
                      value={form.purchase_order_id}
                      onChange={e => setForm({ ...form, purchase_order_id: e.target.value })}
                      style={{ ...inputStyle, cursor: 'pointer' }}
                    >
                      <option value="">— Sin vincular —</option>
                      {candidatas.map(o => (
                        <option key={o.id} value={o.id}>
                          {(o.folio || o.po_number || 'sin folio')} · {o.suppliers?.name || 'sin proveedor'} · {o.descripcion || 'sin descripción'} · saldo {F(saldoDe(o))}
                        </option>
                      ))}
                    </select>
                    {form.purchase_order_id ? (
                      <div style={{ fontSize: 10, color: monto > saldo + 0.01 ? '#D97706' : '#666', marginTop: 4 }}>
                        {monto > saldo + 0.01
                          ? `Ojo: el movimiento trae ${F(monto)} y a la orden solo le faltan ${F(saldo)}. Se registra igual, pero revísalo.`
                          : 'Al guardar, el pago aparece solo en la orden. No lo captures otra vez en Compras.'}
                      </div>
                    ) : (
                      <div style={{ fontSize: 10, color: '#666', marginTop: 4 }}>
                        Si lo ligas a una orden, el pago se registra ahí solo.
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* Cobro cruzado: pago en moneda distinta a la de la cotización */}
              {form.quotation_id && quoteCurrency && form.tipo === 'cobro_cliente' && (
                <div style={{ background: needsConversion ? '#1a1710' : '#101010', border: '1px solid ' + (needsConversion ? '#D9770655' : '#222'), borderRadius: 8, padding: '10px 12px' }}>
                  {!needsConversion ? (
                    <div style={{ fontSize: 10, color: '#666' }}>Cotización en <b style={{ color: '#aaa' }}>{quoteCurrency}</b> · el cobro es en {form.moneda} · sin conversión necesaria.</div>
                  ) : (
                    <>
                      <div style={{ fontSize: 11, color: '#D97706', fontWeight: 600, marginBottom: 6 }}>Cobro cruzado — pago en {form.moneda}, cotización en {quoteCurrency}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <label style={{ fontSize: 11, color: '#888' }}>Tipo de cambio *</label>
                        <input type="number" step="0.0001" value={convTc} onChange={e => setConvTc(e.target.value)} placeholder="TC" style={{ ...inputStyle, width: 110 }} />
                        {tcNum > 0 && montoNum > 0 && (
                          <span style={{ fontSize: 12, color: '#ccc' }}>{form.moneda} {F(montoNum)} → <b style={{ color: '#10B981' }}>{quoteCurrency} {F(montoCotizacion)}</b></span>
                        )}
                      </div>
                      <div style={{ fontSize: 9, color: '#666', marginTop: 6 }}>El cobrado de la cotización se cuenta con este equivalente ({quoteCurrency}). El movimiento físico se guarda en {form.moneda}.</div>
                    </>
                  )}
                </div>
              )}
              <div>
                <label style={{ fontSize: 11, color: '#888', marginBottom: 4, display: 'block' }}>Proyecto (texto libre, opcional)</label>
                <input value={form.proyecto_nombre} onChange={e => setForm({ ...form, proyecto_nombre: e.target.value })} placeholder="Se autocompleta de la cotización si la eliges arriba" style={inputStyle} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end' }}>
              <Btn size="sm" onClick={() => { setShowForm(false); setEditingId(null); setForm({ tipo: 'cobro_cliente', persona: '', concepto: '', monto: '', fecha: new Date().toISOString().substring(0, 10), proyecto_nombre: '', lead_id: '', quotation_id: '', purchase_order_id: '', moneda: 'MXN' }); setConvTc('') }}>Cancelar</Btn>
              <Btn size="sm" variant="primary" disabled={saving} onClick={handleSave}>
                {saving ? <><Loader2 size={12} className="spin" /> Guardando...</> : (editingId ? 'Guardar cambios' : 'Guardar')}
              </Btn>
            </div>
          </div>
        </div>
      )}

      {movements.length === 0 && !showForm ? (
        <EmptyState message="Sin movimientos de efectivo. Marca pagos de nómina como pagados para verlos aquí." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Fecha</Th>
              <ThFilter label="Tipo" values={movements.map(m => getEfCol(m, 'tipo'))} activeFilters={efColFilters.getFilter('tipo')} onFilterChange={s => efColFilters.setFilter('tipo', s)} />
              <ThFilter label="Persona" values={movements.map(m => getEfCol(m, 'persona'))} activeFilters={efColFilters.getFilter('persona')} onFilterChange={s => efColFilters.setFilter('persona', s)} />
              <Th>Concepto</Th>
              <Th>Lead / Cotización</Th>
              <ThFilter label="Proyecto" values={movements.map(m => getEfCol(m, 'proyecto'))} activeFilters={efColFilters.getFilter('proyecto')} onFilterChange={s => efColFilters.setFilter('proyecto', s)} />
              <Th right>Monto</Th>
              <Th></Th>
            </tr>
          </thead>
          <tbody>
            {filteredMovements.map(m => (
              <tr key={m.id}>
                <Td muted>{formatDate(m.fecha)}</Td>
                <Td>
                  <Badge
                    label={m.tipo === 'cobro_cliente' ? 'Cobro' : m.tipo === 'pago_proveedor' ? 'Pago' : 'Nomina'}
                    color={m.tipo === 'cobro_cliente' ? '#10B981' : m.tipo === 'pago_proveedor' ? '#D97706' : '#A78BFA'}
                  />
                </Td>
                <Td><span style={{ color: '#fff', fontWeight: 500 }}>{m.persona}</span></Td>
                <Td muted>{m.concepto}</Td>
                <Td muted>
                  {m.lead_name && <div style={{ fontSize: 10, color: '#7C3AED', fontWeight: 600 }}>{m.lead_name}</div>}
                  {m.quotation_name && <div style={{ fontSize: 9, color: '#67E8F9' }}>{m.quotation_name}</div>}
                  {!m.lead_name && !m.quotation_name && '—'}
                </Td>
                <Td muted>{m.proyecto_nombre || '—'}</Td>
                <Td right style={{
                  fontWeight: 600,
                  color: m.direccion === 'ingreso' ? '#10B981' : '#ccc',
                }}>
                  {m.direccion === 'ingreso' ? '+' : '-'}{F(m.monto)}
                </Td>
                <Td>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                    {/* Recibo: se emite una vez y conserva su folio */}
                    <button
                      onClick={() => emitirRecibo(m)}
                      title={m.folio_recibo
                        ? `Reimprimir el recibo ${m.folio_recibo}`
                        : `Generar ${m.direccion === 'ingreso' ? 'recibo de ingreso' : 'recibo de pago'}`}
                      style={{ background: 'none', border: 'none', color: m.folio_recibo ? '#10B981' : '#666', cursor: 'pointer', padding: 4, display: 'inline-flex', alignItems: 'center', borderRadius: 4 }}
                      onMouseEnter={e => (e.currentTarget.style.color = '#10B981')}
                      onMouseLeave={e => (e.currentTarget.style.color = m.folio_recibo ? '#10B981' : '#666')}
                    ><Receipt size={13} /></button>

                    {/* Comprobante que devuelve la contraparte */}
                    {m.comprobante_path ? (
                      <button
                        onClick={() => verComprobante(m)}
                        onContextMenu={e => { e.preventDefault(); quitarComprobante(m) }}
                        title={`Ver ${m.comprobante_nombre || 'comprobante'} · clic derecho para quitarlo`}
                        style={{ background: 'none', border: 'none', color: '#67E8F9', cursor: 'pointer', padding: 4, display: 'inline-flex', alignItems: 'center', borderRadius: 4 }}
                      ><Paperclip size={13} /></button>
                    ) : (
                      <button
                        onClick={() => pedirComprobante(m)}
                        disabled={subiendoComp === m.id}
                        title="Subir comprobante (hoja firmada, ticket, foto del depósito)"
                        style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', padding: 4, display: 'inline-flex', alignItems: 'center', borderRadius: 4, opacity: subiendoComp === m.id ? 0.4 : 1 }}
                        onMouseEnter={e => (e.currentTarget.style.color = '#67E8F9')}
                        onMouseLeave={e => (e.currentTarget.style.color = '#666')}
                      >{subiendoComp === m.id ? <Loader2 size={13} /> : <Paperclip size={13} />}</button>
                    )}

                    <button
                      onClick={() => startEdit(m)}
                      title="Editar"
                      style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', padding: 4, display: 'inline-flex', alignItems: 'center', borderRadius: 4 }}
                      onMouseEnter={e => (e.currentTarget.style.color = '#67E8F9')}
                      onMouseLeave={e => (e.currentTarget.style.color = '#666')}
                    ><Pencil size={13} /></button>
                    <button
                      onClick={() => handleDelete(m)}
                      title="Eliminar"
                      style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', padding: 4, display: 'inline-flex', alignItems: 'center', borderRadius: 4 }}
                      onMouseEnter={e => (e.currentTarget.style.color = '#DC2626')}
                      onMouseLeave={e => (e.currentTarget.style.color = '#666')}
                    ><Trash2 size={13} /></button>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  )
}

/* --------- Tab 5: Cobranza ------------------------------------------------------------------------------------------------------------------------------------------ */

function TabCobranza() {
  return (
    <EmptyState message="Cobranza se conectara con datos reales proximamente." />
  )
}

/* --------- Tab 6: Flujo de Efectivo --------------------------------------------------------------------------------------------------------------- */

function TabFlujo() {
  return (
    <EmptyState message="Flujo de efectivo se conectara con datos reales proximamente." />
  )
}


/* --------- Tab 7: Anticipos SAT (Apendice 6, Anexo 20 - Procedimiento A) --------- */

type AnticipoStatus = 'cerrado' | 'en_progreso' | 'alerta_nc' | 'descuadrado' | 'vencido'

interface AnticipoGroup {
  anticipo: Invoice
  facturasProducto: Invoice[]
  notasCredito: Invoice[]
  status: AnticipoStatus
  montoAnticipo: number
  montoFacturado: number
  montoNC: number
  diasActivo: number
}

function TabAnticipos({ invoices: _invoicesProp }: { invoices: Invoice[] }) {
  const isMobile = useIsMobile()
  const [direction, setDirection] = useState<'emitida' | 'recibida'>('emitida')
  // Dos maneras de ver lo mismo: el listado plano de anticipos vivos, o el
  // expediente completo (anticipo -> producto -> egreso) que exige el SAT.
  const [vista, setVista] = useState<'listado' | 'expedientes'>('listado')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // Carga propia para garantizar que conceptos + uuids_relacionados estén frescos.
  // No depender del state del padre (que puede no haber re-cargado conceptos
  // después de sync de FacturAPI).
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [loadingOwn, setLoadingOwn] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoadingOwn(true)
      // 1. Cargar TODAS las facturas con paginación
      let all: any[] = []
      let from = 0
      const PAGE = 1000
      while (true) {
        const { data } = await supabase.from('facturas').select('*').order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, from + PAGE - 1)
        if (!data || data.length === 0) break
        all = all.concat(data)
        if (data.length < PAGE) break
        from += PAGE
      }
      // 2. Cargar TODOS los conceptos con paginación (puede crecer más allá de 10k)
      let allCp: any[] = []
      let fcFrom = 0
      while (true) {
        const { data } = await supabase.from('factura_conceptos').select('*').order('id', { ascending: true }).range(fcFrom, fcFrom + PAGE - 1)
        if (!data || data.length === 0) break
        allCp = allCp.concat(data)
        if (data.length < PAGE) break
        fcFrom += PAGE
      }
      const byFactura: Record<string, Concepto[]> = {}
      allCp.forEach((cp: any) => {
        if (!byFactura[cp.factura_id]) byFactura[cp.factura_id] = []
        byFactura[cp.factura_id].push({
          clave_prod_serv: cp.clave_prod_serv || '',
          cantidad: Number(cp.cantidad) || 0,
          clave_unidad: cp.clave_unidad || '',
          unidad: cp.unidad || '',
          descripcion: cp.descripcion || '',
          valor_unitario: Number(cp.valor_unitario) || 0,
          importe: Number(cp.importe) || 0,
        })
      })
      const mapped = all.filter((f: any) => !f.sandbox).map((f: any) => ({
        id: f.id, direccion: f.direccion || 'emitida', serie: f.serie || '', folio: f.folio || '',
        tipo_comprobante: f.tipo_comprobante || 'I',
        receptor_nombre: f.receptor_nombre || '', emisor_nombre: f.emisor_nombre || '',
        total: Number(f.total) || 0,
        estado: (f.estado && f.estado !== 'borrador' ? f.estado : f.status) || 'borrador',
        fecha_emision: f.fecha_emision ? (() => { const dt = new Date(f.fecha_emision); return isNaN(dt.getTime()) ? '' : `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}` })() : '',
        proyecto_nombre: f.proyecto_nombre || '', conciliada: f.conciliada || false,
        uuid: f.uuid_fiscal || '',
        subtotal: Number(f.subtotal) || 0, iva: Number(f.iva) || 0,
        moneda: f.moneda || 'MXN', forma_pago: f.forma_pago || '',
        emisor_rfc: f.emisor_rfc || '', emisor_regimen: f.emisor_regimen_fiscal || '',
        receptor_rfc: f.receptor_rfc || '', receptor_regimen: f.receptor_regimen_fiscal || '',
        receptor_uso_cfdi: f.receptor_uso_cfdi || '', receptor_cp: f.receptor_domicilio_fiscal || '',
        tipo_relacion: f.tipo_relacion || null,
        uuids_relacionados: f.uuids_relacionados || null,
        facturapi_id: f.facturapi_id || undefined,
        sandbox: f.sandbox ?? undefined,
        conceptos: byFactura[f.id] || [],
      })) as Invoice[]
      if (!cancelled) {
        setInvoices(mapped)
        setLoadingOwn(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [reloadKey])

  const dirInvoices = invoices.filter(inv => inv.direccion === direction)

  const isAnticipo = (inv: Invoice): boolean => {
    if (inv.tipo_comprobante !== 'I') return false
    if (inv.estado === 'cancelada') return false
    if (inv.conceptos && inv.conceptos.some(cp => cp.clave_prod_serv === '84111506')) return true
    if (inv.conceptos && inv.conceptos.some(cp => cp.descripcion && cp.descripcion.toLowerCase().includes('anticipo'))) return true
    return false
  }

  const groups: AnticipoGroup[] = dirInvoices.filter(isAnticipo).map(anticipo => {
    const anticipoUuid = (anticipo.uuid || '').toUpperCase()
    if (!anticipoUuid) return null

    const facturasProducto = dirInvoices.filter(inv => {
      if (inv.id === anticipo.id) return false
      if (inv.tipo_comprobante !== 'I') return false
      if (inv.tipo_relacion !== '07') return false
      const uuids = (inv.uuids_relacionados || []).map(u => u.toUpperCase())
      return uuids.includes(anticipoUuid)
    })

    const notasCredito = dirInvoices.filter(inv => {
      if (inv.tipo_comprobante !== 'E') return false
      if (inv.tipo_relacion !== '07') return false
      const uuids = (inv.uuids_relacionados || []).map(u => u.toUpperCase())
      return facturasProducto.some(fp => uuids.includes((fp.uuid || '').toUpperCase()))
    })

    const montoAnticipo = anticipo.total
    const montoFacturado = facturasProducto.reduce((s, fp) => s + fp.total, 0)
    const montoNC = notasCredito.reduce((s, nc) => s + nc.total, 0)
    const diasActivo = Math.floor((Date.now() - new Date(anticipo.fecha_emision).getTime()) / 86400000)

    let status: AnticipoStatus = 'en_progreso'
    const ncMatchesProducts = facturasProducto.length > 0 && facturasProducto.every(fp => {
      const fpUuid = (fp.uuid || '').toUpperCase()
      return notasCredito.some(nc => {
        const ncUuids = (nc.uuids_relacionados || []).map(u => u.toUpperCase())
        return ncUuids.includes(fpUuid) && Math.abs(nc.total - fp.total) < 0.01
      })
    })

    if (Math.abs(montoFacturado - montoAnticipo) < 0.01 && ncMatchesProducts) {
      status = 'cerrado'
    } else if (montoFacturado > montoAnticipo + 0.01) {
      status = 'descuadrado'
    } else if (facturasProducto.length > 0 && !ncMatchesProducts) {
      status = 'alerta_nc'
    }
    if (diasActivo > 60 && status !== 'cerrado') {
      status = 'vencido'
    }

    return { anticipo, facturasProducto, notasCredito, status, montoAnticipo, montoFacturado, montoNC, diasActivo }
  }).filter(Boolean) as AnticipoGroup[]

  const vivos = groups.filter(g => g.status !== 'cerrado')
  const anticiposVivos = vivos.reduce((s, g) => s + g.montoAnticipo, 0)
  const cantidadPendientes = vivos.length
  const riesgoFiscal = groups.filter(g => g.status === 'vencido' || g.status === 'descuadrado').reduce((s, g) => s + g.montoAnticipo, 0)
  const masAntiguoDias = vivos.length > 0 ? Math.max(...vivos.map(g => g.diasActivo)) : 0

  const statusConfig: Record<AnticipoStatus, { label: string; color: string }> = {
    cerrado: { label: 'Cerrado', color: '#22c55e' },
    en_progreso: { label: 'En progreso', color: '#eab308' },
    alerta_nc: { label: 'NC faltante', color: '#f97316' },
    descuadrado: { label: 'Descuadrado', color: '#ef4444' },
    vencido: { label: 'Vencido >60d', color: '#ef4444' },
  }

  const toggleExpand = (id: string) => setExpanded(prev => ({ ...prev, [id]: !prev[id] }))

  const LBL = ({ children, w }: { children: React.ReactNode; w?: number }) => (
    <span style={{ fontSize: 11, color: '#888', minWidth: w || 'auto' }}>{children}</span>
  )

  return (
    <div style={{ padding: '20px 0' }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center' }}>
        {(['emitida', 'recibida'] as const).map(d => (
          <button key={d} onClick={() => setDirection(d)} style={{
            padding: '6px 16px', fontSize: 12, fontWeight: direction === d ? 700 : 400,
            background: direction === d ? 'rgba(87,255,154,0.12)' : '#1a1a1a',
            color: direction === d ? '#10B981' : '#888',
            border: direction === d ? '1px solid #10B981' : '1px solid #333',
            borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit',
          }}>{d === 'emitida' ? 'Anticipos Emitidos' : 'Anticipos Recibidos'}</button>
        ))}
        <div style={{ display: 'flex', gap: 2, background: '#141414', borderRadius: 8, padding: 2, border: '1px solid #222', marginLeft: 12 }}>
          {([['listado', 'Listado'], ['expedientes', 'Expedientes']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setVista(k)} style={{
              padding: '5px 12px', fontSize: 11.5, fontWeight: vista === k ? 600 : 400,
              color: vista === k ? '#fff' : '#777', background: vista === k ? '#2a2a2a' : 'transparent',
              border: 'none', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit',
            }}>{l}</button>
          ))}
        </div>
        <button
          onClick={() => setReloadKey(k => k + 1)}
          disabled={loadingOwn}
          style={{
            marginLeft: 'auto', padding: '6px 14px', fontSize: 11,
            background: '#1a1a1a', color: loadingOwn ? '#555' : '#A78BFA',
            border: '1px solid #A78BFA44', borderRadius: 6,
            cursor: loadingOwn ? 'wait' : 'pointer', fontFamily: 'inherit',
          }}
        >{loadingOwn ? 'Cargando...' : '↻ Recargar'}</button>
      </div>
      {vista === 'expedientes' ? <ExpedientesAnticipo direccion={direction} /> : (<>
      {invoices.length === 0 && !loadingOwn && (
        <div style={{ padding: 20, color: '#666', textAlign: 'center', fontSize: 12 }}>
          Sin facturas cargadas. Pica Recargar para volver a sincronizar.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 12, marginBottom: 20 }}>
        <KpiCard label="Anticipos vivos $" value={F(anticiposVivos)} color="#eab308" icon={<DollarSign size={16} />} />
        <KpiCard label="Pendientes" value={String(cantidadPendientes)} color="#2563EB" icon={<Clock size={16} />} />
        <KpiCard label="Riesgo fiscal $" value={F(riesgoFiscal)} color="#ef4444" icon={<AlertTriangle size={16} />} />
        <KpiCard label="Mas antiguo (dias)" value={String(masAntiguoDias)} color={masAntiguoDias > 60 ? '#ef4444' : '#eab308'} icon={<Clock size={16} />} />
      </div>

      {groups.length === 0 ? (
        <EmptyState message="No se encontraron anticipos en las facturas sincronizadas" />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {groups.sort((a, b) => {
            const order: Record<AnticipoStatus, number> = { vencido: 0, descuadrado: 1, alerta_nc: 2, en_progreso: 3, cerrado: 4 }
            return order[a.status] - order[b.status]
          }).map(g => {
            const sc = statusConfig[g.status]
            const isOpen = expanded[g.anticipo.id]
            const cliente = direction === 'emitida' ? g.anticipo.receptor_nombre : g.anticipo.emisor_nombre
            const rfc = direction === 'emitida' ? (g.anticipo.receptor_rfc || '') : (g.anticipo.emisor_rfc || '')
            return (
              <div key={g.anticipo.id} style={{
                background: '#111', border: '1px solid #222', borderRadius: 8,
                borderLeft: `3px solid ${sc.color}`,
              }}>
                <div onClick={() => toggleExpand(g.anticipo.id)} style={{
                  display: 'grid', gridTemplateColumns: '14px auto 1fr auto', alignItems: 'center', gap: 10,
                  padding: '10px 14px', cursor: 'pointer',
                }}>
                  <ChevronRight size={14} style={{ color: '#666', transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 4, background: `${sc.color}22`, color: sc.color, fontWeight: 600 }}>{sc.label}</span>
                    <span style={{ fontSize: 13, color: '#fff', fontWeight: 600 }}>{g.anticipo.serie}-{g.anticipo.folio}</span>
                    <span style={{ fontSize: 12, color: '#aaa' }}>{cliente}</span>
                    <span style={{ fontSize: 11, color: '#666' }}>{rfc}</span>
                    <span style={{ fontSize: 11, color: '#555' }}>{g.anticipo.fecha_emision}</span>
                  </div>
                  <div />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, whiteSpace: 'nowrap' }}>
                    <span style={{ fontSize: 11, color: '#888' }}>{g.anticipo.moneda || 'MXN'}</span>
                    <span style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>{F(g.montoAnticipo)}</span>
                    <span style={{ fontSize: 11, color: '#10B981' }}>Fact: {F(g.montoFacturado)}</span>
                    <span style={{ fontSize: 11, color: '#ef4444' }}>NC: -{F(g.montoNC)}</span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: g.diasActivo > 60 ? '#ef4444' : g.diasActivo > 30 ? '#eab308' : '#888' }}>{g.diasActivo}d</span>
                  </div>
                </div>

                {isOpen && (
                  <div style={{ padding: '0 14px 14px', borderTop: '1px solid #222' }}>
                    {/* Anticipo detail */}
                    <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: '4px 12px', padding: '10px 0 8px', fontSize: 12 }}>
                      <LBL>Folio</LBL><span style={{ color: '#fff' }}>{g.anticipo.serie}-{g.anticipo.folio}</span>
                      <LBL>Cliente/Prov</LBL><span style={{ color: '#fff' }}>{cliente} <span style={{ color: '#666' }}>({rfc})</span></span>
                      <LBL>UUID</LBL><span style={{ color: '#2563EB', fontSize: 11, fontFamily: 'monospace' }}>{g.anticipo.uuid || 'N/A'}</span>
                      <LBL>Fecha</LBL><span style={{ color: '#ccc' }}>{g.anticipo.fecha_emision}</span>
                      <LBL>Moneda</LBL><span style={{ color: '#ccc' }}>{g.anticipo.moneda || 'MXN'}</span>
                      <LBL>Metodo pago</LBL><span style={{ color: '#ccc' }}>{g.anticipo.metodo_pago || '-'}</span>
                      <LBL>Forma pago</LBL><span style={{ color: '#ccc' }}>{g.anticipo.forma_pago || '-'}</span>
                      <LBL>Uso CFDI</LBL><span style={{ color: '#ccc' }}>{g.anticipo.receptor_uso_cfdi || '-'}</span>
                      <LBL>Clave SAT</LBL><span style={{ color: '#ccc' }}>{g.anticipo.conceptos && g.anticipo.conceptos.length > 0 ? g.anticipo.conceptos.map(cp => cp.clave_prod_serv).join(', ') : '-'}</span>
                      <LBL>Monto</LBL><span style={{ color: '#10B981', fontWeight: 700 }}>{F(g.montoAnticipo)} {g.anticipo.moneda || 'MXN'}</span>
                    </div>

                    {/* Cadena: facturas producto + NCs */}
                    <div style={{ marginTop: 4 }}>
                      <div style={{ fontSize: 11, color: '#666', fontWeight: 600, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 1 }}>Cadena de documentos</div>
                      
                      {g.facturasProducto.length === 0 ? (
                        <div style={{ fontSize: 12, color: '#f97316', padding: '6px 8px', background: 'rgba(249,115,22,0.08)', borderRadius: 4 }}>Sin facturas de producto vinculadas a este anticipo</div>
                      ) : (
                        <Table>
                          <thead>
                            <tr>
                              <Th>Tipo</Th><Th>Folio</Th><Th>Cliente / Prov</Th><Th>RFC</Th><Th>Fecha</Th><Th>Relacion</Th><Th>UUID</Th><Th right>Monto</Th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.facturasProducto.map(fp => {
                              const matchingNC = g.notasCredito.find(nc => {
                                const ncUuids = (nc.uuids_relacionados || []).map(u => u.toUpperCase())
                                return ncUuids.includes((fp.uuid || '').toUpperCase())
                              })
                              const fpCliente = direction === 'emitida' ? fp.receptor_nombre : fp.emisor_nombre
                              const fpRfc = direction === 'emitida' ? (fp.receptor_rfc || '') : (fp.emisor_rfc || '')
                              return (
                                <React.Fragment key={fp.id}>
                                  <tr>
                                    <Td><Badge label="Factura I" color="#2563EB" /></Td>
                                    <Td style={{ fontWeight: 600 }}>{fp.serie}-{fp.folio}</Td>
                                    <Td>{fpCliente}</Td>
                                    <Td style={{ fontSize: 11, color: '#888' }}>{fpRfc}</Td>
                                    <Td>{fp.fecha_emision}</Td>
                                    <Td><span style={{ fontSize: 10, color: '#eab308' }}>07 &rarr; Anticipo</span></Td>
                                    <Td style={{ fontSize: 10, fontFamily: 'monospace', color: '#666' }}>{(fp.uuid || '').substring(0, 8)}...</Td>
                                    <Td style={{ textAlign: 'right', fontWeight: 600 }}>{F(fp.total)}</Td>
                                  </tr>
                                  {matchingNC ? (
                                    <tr style={{ background: 'rgba(239,68,68,0.04)' }}>
                                      <Td><Badge label="NC Egreso" color="#ef4444" /></Td>
                                      <Td>{matchingNC.serie}-{matchingNC.folio}</Td>
                                      <Td>{direction === 'emitida' ? matchingNC.receptor_nombre : matchingNC.emisor_nombre}</Td>
                                      <Td style={{ fontSize: 11, color: '#888' }}>{direction === 'emitida' ? (matchingNC.receptor_rfc || '') : (matchingNC.emisor_rfc || '')}</Td>
                                      <Td>{matchingNC.fecha_emision}</Td>
                                      <Td><span style={{ fontSize: 10, color: '#ef4444' }}>07 &rarr; Factura</span></Td>
                                      <Td style={{ fontSize: 10, fontFamily: 'monospace', color: '#666' }}>{(matchingNC.uuid || '').substring(0, 8)}...</Td>
                                      <Td style={{ textAlign: 'right', fontWeight: 600, color: '#ef4444' }}>-{F(matchingNC.total)}</Td>
                                    </tr>
                                  ) : (
                                    <tr style={{ background: 'rgba(249,115,22,0.06)' }}>
                                      <Td colSpan={8}><span style={{ color: '#f97316', fontSize: 12, fontWeight: 600 }}>&#x26A0; Nota de credito faltante para {fp.serie}-{fp.folio}</span></Td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              )
                            })}
                          </tbody>
                        </Table>
                      )}
                    </div>

                    {/* Summary */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 20, padding: '10px 0 0', borderTop: '1px solid #222', marginTop: 8, fontSize: 12 }}>
                      <span style={{ color: '#888' }}>Anticipo: <span style={{ color: '#fff', fontWeight: 600 }}>{F(g.montoAnticipo)}</span></span>
                      <span style={{ color: '#888' }}>Facturado: <span style={{ color: '#10B981', fontWeight: 600 }}>{F(g.montoFacturado)}</span></span>
                      <span style={{ color: '#888' }}>NCs: <span style={{ color: '#ef4444', fontWeight: 600 }}>-{F(g.montoNC)}</span></span>
                      <span style={{ color: '#888' }}>Saldo: <span style={{ color: Math.abs(g.montoAnticipo - g.montoFacturado) < 0.01 ? '#22c55e' : '#eab308', fontWeight: 700 }}>{F(g.montoAnticipo - g.montoFacturado)}</span></span>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      </>)}
    </div>
  )
}
