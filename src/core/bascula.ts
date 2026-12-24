/** Importación de báscula: CSV genérico y respaldos ZIP de openScale. */
import { unzipSync } from 'fflate'
import type { Database } from 'sql.js'
import { SCALE_FIELDS, scaleRow } from './cuerpo'
import DATOS from './datos/openscale.json'
import { localISO, type ISO } from './fechas'
import { casefold, cmp, fnum, roundDecimalPlaces, roundSignificant, stripMarks } from './py'
import { parseCSV } from './series'
import * as st from './storage'

export interface FieldValue { value: number; unit: string; label: string }
export interface Weighing { when: Date; user: string; vals: Record<string, number>; field_values?: Record<string, FieldValue>; extra_values?: Record<string, FieldValue> }
export interface Field { identity: string; name: string; unit: string; input_type: string; is_derived: boolean; is_internal: boolean; is_numeric: boolean; is_enabled: boolean }

const NATIVE: Record<string, string> = { 'builtin.weight': 'w', 'builtin.body_fat': 'fat', 'builtin.visceral_fat': 'visceral', 'builtin.bmr': 'bmr', 'builtin.bmi': 'bmi', 'builtin.tdee': 'tdee' }
const TAPE: Record<string, string> = { 'builtin.waist': 'Cintura', 'builtin.hips': 'Cadera', 'builtin.chest': 'Pecho', 'builtin.thigh': 'Muslo', 'builtin.neck': 'Cuello', 'builtin.biceps': 'Brazo' }
const ALIASES: Record<string, string[]> = {
  date: ['date', 'fecha', 'datetime', 'fechahora', 'time', 'timestamp'], weight: ['weight', 'weightkgs', 'weightkg', 'peso', 'pesokg', 'pesocorporalkg'],
  fat: ['bodyfat', 'fat', 'grasa', 'grasacorporal'], visceral: ['visceralfat', 'visceral', 'grasavisceral', 'grasavisceralnivel'],
  bmr: ['basalmetabolism', 'bmr', 'metabolismobasal', 'metabolismobasalkcal'], bmi: ['bmi', 'imc', 'bodymassindex', 'indicemasacorporal'],
  tdee: ['tdee', 'totaldailyenergyexpenditure', 'gastototal', 'gastoenergeticototal'], user: ['user', 'usuario'] }

/** Fecha/hora local; las marcas con zona se convierten a la hora del teléfono. */
export function parseWhen(text: string): Date {
  const t = text.trim(), bad = () => new Error(`fecha no reconocida: ${text}`)
  let m = /^(\d{4})-?(\d\d)-?(\d\d)(?:[T ](\d\d)(?::?(\d\d))?(?::?(\d\d))?(?:[.,](\d+))?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?$/i.exec(t)
  let p: number[], zone = ''
  if (m) { p = [m[1], m[2], m[3], m[4], m[5], m[6]].map(x => Number(x ?? 0)); p.push(Number('0.' + (m[7] ?? '0')) * 1000); zone = m[8] ?? '' }
  else if ((m = /^(\d{1,4})\/(\d{1,2})\/(\d{1,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(t))) {
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])], time = [m[4], m[5], m[6]].map(x => Number(x ?? 0))
    if (m[1].length === 4) p = [a, b, c, ...time, 0]
    else if (m[3].length === 4) p = b <= 12 ? [c, b, a, ...time, 0] : [c, a, b, ...time, 0]
    else throw bad()
  } else throw bad()
  const [y, mo, d, h, mi, s, ms] = p, check = new Date(Date.UTC(y, mo - 1, d, h, mi, s))
  if (h > 23 || mi > 59 || s > 59 || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw bad()
  if (!zone) return new Date(y, mo - 1, d, h, mi, s, ms)
  const z = /^([+-])(\d\d):?(\d\d)?$/.exec(zone), off = z ? (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3] ?? 0)) : 0
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms) - off * 60000)
}

export function readScaleCSV(text: string): [Weighing[], number] {
  const first = text.replace(/^\ufeff/, '').split(/\r?\n/)[0] ?? ''
  const sep = [',', ';', '\t'].map(c => [first.split(c).length, c] as const).reduce((a, b) => (b[0] > a[0] ? b : a))[1]
  const [head = [], ...rows] = parseCSV(text, sep), cols: Record<string, number> = {}
  head.forEach((h, i) => {
    const n = stripMarks(h).toLowerCase().replace(/[^a-z0-9]/g, '')
    for (const [k, names] of Object.entries(ALIASES)) if (names.includes(n) && !(k in cols)) cols[k] = i
  })
  if (!('date' in cols) || !('weight' in cols)) throw new Error(`No encuentro las columnas de fecha y peso.\nColumnas detectadas: ${head.join(', ') || '(ninguna)'}`)
  const limits: [string, number, number][] = [['fat', 3, 60], ['visceral', 0, 60], ['bmr', 0, 6000], ['bmi', 5, 100], ['tdee', 0, 12000]]
  const out: Weighing[] = []
  let skipped = 0
  for (const r of rows) {
    try {
      const when = parseWhen(r[cols.date] ?? ''), w = fnum(r[cols.weight])
      if (!(w >= 20 && w <= 400)) throw new Error('peso fuera de rango')
      const vals: Record<string, number> = { w: roundDecimalPlaces(w, 2) }
      for (const [k, lo, hi] of limits) {
        const raw = k in cols ? (r[cols[k]] ?? '').trim() : ''
        if (!raw) continue
        try { const v = fnum(raw); if (lo < v && v <= hi) vals[k] = roundSignificant(v, 2) } catch { /* celda ilegible */ }
      }
      out.push({ when, user: 'user' in cols ? (r[cols.user] ?? '').trim() : '', vals })
    } catch { skipped++ }
  }
  return [out, skipped]
}

/** Un pesaje por día: el primero (CSV) o el último (openScale). */
export function pickPerDay(recs: Weighing[], user: string | null, which: 'first' | 'latest'): Map<ISO, Weighing> {
  const days = new Map<ISO, Weighing>()
  for (const r of recs) {
    if (user !== null && casefold(r.user) !== casefold(user)) continue
    const d = localISO(r.when), old = days.get(d)
    if (!old || (which === 'first' ? r.when < old.when : r.when > old.when)) days.set(d, r)
  }
  return days
}

/** Solo sobrescribe los campos que trae el archivo. */
export function applyWeighings(days: Map<ISO, Weighing>) {
  st.tx(() => {
    for (const [d, r] of [...days].sort((a, b) => cmp(a[0], b[0]))) {
      const v = r.vals, old = st.query('SELECT fat FROM body WHERE date=?', [d])[0]
      st.con.run('INSERT OR REPLACE INTO body(date,w,fat) VALUES(?,?,?)', [d, v.w, v.fat ?? old?.[0] ?? null])
      if (SCALE_FIELDS.some(([k]) => k in v)) {
        const cur = scaleRow(d)
        st.con.run('INSERT OR REPLACE INTO scale(date,bmi,visceral,bmr,tdee) VALUES(?,?,?,?,?)', [d, ...SCALE_FIELDS.map(([k]) => v[k] ?? cur[k])])
      }
      for (const [id, e] of Object.entries(r.extra_values ?? {})) {
        st.con.run('INSERT OR REPLACE INTO scale_extra(date,identity,label,unit,value) VALUES(?,?,?,?,?)', [d, id, e.label || id, e.unit, e.value])
        if (TAPE[id] && e.value >= 1 && e.value <= 300) st.con.run('INSERT OR REPLACE INTO meas(date,site,v) VALUES(?,?,?)', [d, TAPE[id], e.value])
      }
    }
  })
}

// ── openScale ───────────────────────────────────────────────────────────────

const LABELS = Object.fromEntries((DATOS.tipos as Field[]).map(f => [f.identity, f.name])) as Record<string, string>
const labels = { ...LABELS, ...((DATOS as any).etiquetas ?? {}) } as Record<string, string>

/** Aplica las transacciones confirmadas de un WAL y deja la base en modo clásico. */
export function mergeWal(db: Uint8Array, wal?: Uint8Array): Uint8Array {
  let out: Uint8Array = db.slice()
  if (wal && wal.length > 32) {
    const v = new DataView(wal.buffer, wal.byteOffset, wal.byteLength), magic = v.getUint32(0), little = magic === 0x377f0682
    if (little || magic === 0x377f0683) {
      const page = v.getUint32(8), s1 = v.getUint32(16), s2 = v.getUint32(20)
      let a = 0, b = 0
      const check = (from: number, len: number) => {
        for (let i = from; i < from + len; i += 8) { a = (a + v.getUint32(i, little) + b) >>> 0; b = (b + v.getUint32(i + 4, little) + a) >>> 0 }
      }
      check(0, 24)
      if (a === v.getUint32(24) && b === v.getUint32(28)) {
        let pending = new Map<number, number>()
        for (let o = 32; o + 24 + page <= wal.length; o += 24 + page) {
          if (v.getUint32(o + 8) !== s1 || v.getUint32(o + 12) !== s2) break
          check(o, 8)
          check(o + 24, page)
          if (a !== v.getUint32(o + 16) || b !== v.getUint32(o + 20)) break
          pending.set(v.getUint32(o), o + 24)
          const size = v.getUint32(o + 4)
          if (!size) continue
          const next = new Uint8Array(size * page)
          next.set(out.subarray(0, next.length))
          for (const [n, at] of pending) if (n <= size) next.set(wal.subarray(at, at + page), (n - 1) * page)
          out = next
          pending = new Map()
        }
      }
    }
  }
  if (out[18] === 2) out[18] = out[19] = 1
  return out
}

const MAX_DB = 128 * 1024 * 1024
export function readOpenScale(zip: Uint8Array) {
  const base = (n: string) => n.replace(/\\/g, '/').split('/').pop()!.toLowerCase(), seen = new Set<string>()
  const files = Object.fromEntries(Object.entries(unzipSync(zip, { filter: f => {
    const name = base(f.name)
    if (!['openscale.db', 'openscale.db-wal'].includes(name) || seen.has(name)) return false
    if (f.originalSize > MAX_DB) throw new Error(`El archivo ${name} excede el límite de tamaño permitido.`)
    seen.add(name)
    return true
  } })).map(([n, bytes]) => [base(n), bytes])) as Record<string, Uint8Array>
  if (!files['openscale.db']) throw new Error('El ZIP no contiene openScale.db.')
  const db = new st.SQL.Database(mergeWal(files['openscale.db'], files['openscale.db-wal']))
  try { return parseOpenScale(db) } finally { db.close() }
}

function parseOpenScale(db: Database) {
  const all = (sql: string): any[][] => db.exec(sql)[0]?.values ?? []
  const tables = new Set(all("SELECT name FROM sqlite_master WHERE type='table'").map(r => r[0]))
  const missing = ['Measurement', 'MeasurementType', 'MeasurementValue'].filter(t => !tables.has(t))
  if (missing.length) throw new Error(`La base de datos no tiene tablas openScale requeridas: ${missing.join(', ')}.`)
  const cols = (t: string) => new Set(all(`PRAGMA table_info("${t}")`).map(r => r[1] as string))
  const mc = cols('Measurement'), vc = cols('MeasurementValue'), tc = cols('MeasurementType')
  const need = (s: Set<string>, ...c: string[]) => c.every(x => s.has(x))
  if (!need(mc, 'id', 'timestamp')) throw new Error('La tabla Measurement no tiene id/timestamp compatibles.')
  if (!need(vc, 'measurementId', 'typeId')) throw new Error('La tabla MeasurementValue no tiene las columnas esperadas.')
  if (!need(tc, 'id', 'identity')) throw new Error('La tabla MeasurementType no tiene las columnas esperadas.')
  const t = (c: string, fallback: string) => (tc.has(c) ? `"${c}"` : fallback)
  const catalog: Field[] = all(`SELECT identity,${t('name', 'NULL')},${t('unit', "''")},${t('inputType', "'FLOAT'")},${t('isDerived', '0')},${t('isInternal', '0')},${t('isEnabled', '1')}
    FROM "MeasurementType" ORDER BY ${t('displayOrder', 'id')},id`).flatMap(r => {
    const identity = String(r[0] ?? '').trim(), type = String(r[3] ?? '').toUpperCase()
    return identity ? [{ identity, name: String(r[1] ?? '').trim(), unit: String(r[2] ?? '').trim(), input_type: type, is_derived: !!r[4], is_internal: !!r[5], is_enabled: !!r[6],
      is_numeric: ['FLOAT', 'INT', 'DOUBLE', 'NUMBER'].includes(type) }] : []
  })
  const named = new Map(catalog.filter(f => f.name).reverse().map(f => [f.identity, f.name]))
  const user = tables.has('User') && mc.has('userId') && need(cols('User'), 'id', 'name')
  const rows = all(`SELECT m.id,m.timestamp,${user ? "COALESCE(u.name,'')" : "''"},mt.identity,${tc.has('unit') ? 'mt.unit' : "''"},${vc.has('floatValue') ? 'mv.floatValue' : 'NULL'},${vc.has('intValue') ? 'mv.intValue' : 'NULL'}
    FROM "Measurement" m JOIN "MeasurementValue" mv ON mv.measurementId=m.id JOIN "MeasurementType" mt ON mt.id=mv.typeId ${user ? 'LEFT JOIN "User" u ON u.id=m.userId' : ''} ORDER BY m.timestamp,m.id`)
  const grouped = new Map<unknown, { ts: unknown; user: string; fields: Record<string, FieldValue> }>()
  for (const [id, ts, u, ident, unit, f, i] of rows) {
    if (!grouped.has(id)) grouped.set(id, { ts, user: String(u ?? '').trim(), fields: {} })
    const raw = f ?? i, value = raw === null || raw === '' ? NaN : Number(raw), identity = String(ident ?? '')
    if (Number.isFinite(value)) grouped.get(id)!.fields[identity] = { value, unit: String(unit ?? '').toUpperCase(), label: labels[identity] ?? named.get(identity) ?? identity }
  }
  const records: Weighing[] = []
  let skippedWeight = 0, skippedMeasurement = 0
  for (const { ts, user: name, fields } of grouped.values()) {
    const wf = fields['builtin.weight']
    if (!wf) { skippedMeasurement++; continue }
    let w = wf.value
    if (['LB', 'LBS', 'POUND', 'POUNDS'].includes(wf.unit)) w *= 0.45359237
    else if (!['', 'KG', 'KGS', 'KILOGRAM', 'KILOGRAMS'].includes(wf.unit)) { skippedWeight++; continue }
    if (!(w >= 20 && w <= 400)) { skippedWeight++; continue }
    const when = new Date(ts === null ? NaN : Number(ts))
    if (Number.isNaN(when.getTime())) { skippedMeasurement++; continue }
    const vals: Record<string, number> = { w: roundDecimalPlaces(w, 2) }
    const put = (k: string, id: string, ok: (v: number) => boolean) => { const v = fields[id]?.value; if (v !== undefined && ok(v)) vals[k] = roundSignificant(v, 2) }
    put('fat', 'builtin.body_fat', v => v >= 3 && v <= 60)
    put('visceral', 'builtin.visceral_fat', v => v > 0 && v <= 60)
    put('bmr', 'builtin.bmr', v => v > 0 && v <= 6000)
    put('bmi', 'builtin.bmi', v => v >= 5 && v <= 100)
    put('tdee', 'builtin.tdee', v => v > 0 && v <= 12000)
    records.push({ when, user: name, vals, field_values: fields })
  }
  return { records, field_catalog: catalog, skipped_weight: skippedWeight, skipped_measurement: skippedMeasurement,
    users: [...new Set(records.map(r => r.user).filter(Boolean))].sort((a, b) => cmp(casefold(a), casefold(b))) }
}

const SELECTION = 'openscale_import_fields_v1', CATALOG = 'openscale_measurement_type_catalog_v1'
const parse = (raw: string) => { try { return JSON.parse(raw) } catch { return null } }
export function fieldCatalog(): Field[] {
  const merged = new Map<string, Field>((DATOS.tipos as Field[]).map(f => [f.identity, { ...f }])), found = parse(st.getSetting(CATALOG))
  if (Array.isArray(found)) for (const f of found) if (f?.identity) {
    const prev = merged.get(f.identity)
    merged.set(f.identity, { ...prev, ...f, name: f.name || prev?.name || '' })
  }
  return [...merged.values()]
}
export function rememberFields(catalog: Field[]) {
  if (!catalog.length) return
  const merged = new Map(fieldCatalog().map(f => [f.identity, f]))
  for (const f of catalog) merged.set(f.identity, { ...merged.get(f.identity), ...f, name: f.name || merged.get(f.identity)?.name || '' })
  st.setSetting(CATALOG, JSON.stringify([...merged.values()]))
}
export function defaultEnabled(f: Field): boolean {
  if (f.identity === 'builtin.weight') return true
  if (!f.is_numeric || f.is_internal || f.is_enabled === false) return false
  return !['builtin.bmi', 'builtin.bmr', 'builtin.tdee'].includes(f.identity) && !f.is_derived
}
export function importSelection(catalog = fieldCatalog()): Record<string, boolean> {
  const saved = parse(st.getSetting(SELECTION)) ?? {}
  return Object.fromEntries(catalog.map(f => [f.identity, f.identity === 'builtin.weight' ? true : f.identity in saved ? Boolean(saved[f.identity]) && f.is_numeric : defaultEnabled(f)]))
}
/** Cambiar la selección obliga a releer los respaldos; no borra mediciones. */
export function saveImportSelection(sel: Record<string, boolean>) {
  const raw = JSON.stringify(Object.fromEntries(Object.entries({ ...sel, 'builtin.weight': true }).sort((a, b) => cmp(a[0], b[0]))))
  if (raw === st.getSetting(SELECTION)) return
  st.tx(() => {
    st.setSetting(SELECTION, raw)
    st.setSetting('openscale_import_fields_schema', '2')
    st.con.run('DELETE FROM imported_openscale_files')
  })
}
export function filterRecords(records: Weighing[], sel: Record<string, boolean>): Weighing[] {
  return records.flatMap(r => {
    const vals: Record<string, number> = {}, extra: Record<string, FieldValue> = {}
    for (const [id, e] of Object.entries(r.field_values ?? {})) {
      if (!sel[id] && id !== 'builtin.weight') continue
      const k = NATIVE[id]
      if (!k) extra[id] = e
      else if (k in r.vals) vals[k] = r.vals[k]
    }
    return vals.w === undefined ? [] : [{ ...r, vals, extra_values: extra }]
  })
}

const userKey = (u: string | null) => casefold((u ?? '').trim())
export const isImported = (sha: string, user: string | null) => st.query('SELECT 1 FROM imported_openscale_files WHERE sha256=? AND user_key=?', [sha, userKey(user)]).length > 0
export const markImported = (sha: string, user: string | null, name: string) =>
  st.execute('INSERT OR IGNORE INTO imported_openscale_files(sha256,user_key,source_name) VALUES(?,?,?)', [sha, userKey(user), name])
