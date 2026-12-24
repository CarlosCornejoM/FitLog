/** Series, 1RM, progresión, métricas por ejercicio e intercambio CSV. */
import { addDays, isDate, type ISO } from './fechas'
import { standardName } from './nombres'
import { fnum, g, sum } from './py'
import { daySets, exerciseMeta, lastSet, visibleExercises, workoutFor, type Day } from './rutina'
import * as st from './storage'

export const E1RM_MAX_REPS = 10
/** 1RM estimado (Epley) con tope de 10 repeticiones. */
export const e1rm = (w: number, r: number) => (r <= 1 ? w : w * (1 + Math.min(r, E1RM_MAX_REPS) / 30))

export function saveSet(date: ISO, ex: number, weight: unknown, reps: unknown, id: number | null = null): number {
  const w = fnum(weight), r = fnum(reps)
  if (w < 0 || !Number.isInteger(r) || r <= 0) throw new Error('El peso debe ser mayor o igual a 0 y las repeticiones mayores que 0.')
  if (exerciseMeta(ex)[0] === null) throw new Error('Selecciona un ejercicio válido.')
  if (id === null) return st.execute('INSERT INTO sets(id,date,ex,w,r) VALUES(?,?,?,?,?)', [st.newId(), date, ex, w, r])
  return st.tx(() => {
    st.con.run('UPDATE sets SET w=?,r=? WHERE id=? AND date=? AND ex=?', [w, r, id, date, ex])
    if (st.changes() !== 1) throw new Error('La serie seleccionada ya no existe para este día y ejercicio.')
    return id
  })
}
export const deleteSet = (id: number) => { st.execute('DELETE FROM sets WHERE id=?', [id]) }

export function status(completed: number, planned: number): string {
  if (planned <= 0) return '—'
  return `${completed}/${planned} · ${completed <= 0 ? 'Pendiente' : completed < planned ? 'Parcial' : 'Completo'}`
}

export function parseRange(raw: string): [number, number] | null {
  const n = (raw.match(/\d+/g) ?? []).map(Number)
  if (!n.length) return null
  const lo = n[0], hi = n[n.length - 1]
  return lo >= 1 && lo <= hi ? [lo, hi] : null
}

/** Sugerencia de doble progresión a partir del historial real. */
export function suggest(ex: number | null, before: ISO, workout: Day | null): string {
  if (!ex || !workout) return ''
  const name = exerciseMeta(ex)[0]
  const target = workout.exercises.find(r => r[0] === name)
  if (!target) return 'Ejercicio adicional: registra una carga que controles dejando 1–2 repeticiones en reserva.'
  const n = target[1], range = parseRange(target[2])
  if (!range) return ''
  const [low, high] = range
  const prior = st.query('SELECT MAX(date) FROM sets WHERE ex=? AND date<?', [ex, before])[0][0]
  if (!prior) return `Objetivo: ${n} × ${low}–${high} reps · comienza con 1–2 RIR.`
  const useful = daySets(prior, ex).slice(-n)
  const weight = useful[useful.length - 1][1]
  if (useful.length < n) return `Anterior: ${useful.length}/${n} series · completa el volumen previsto antes de aumentar carga.`
  if (Math.min(...useful.map(s => s[2])) >= high)
    return weight <= 0
      ? `Última sesión: ${high}+ reps en todas las series · añade lastre solo cuando puedas hacerlo con buena técnica.`
      : `Meta cumplida en la última sesión · aumenta la carga mínima disponible (orientativamente 2–5 %) y vuelve a ${low} reps.`
  if (useful.some(s => s[2] < low)) return `Algunas series quedaron bajo ${low} reps · mantén o reduce el peso y recupera el rango con buena técnica.`
  return `Progresión: conserva ~${g(weight)} kg y suma repeticiones hasta ${high} en todas las series antes de subir peso.`
}

export interface SetRow { id: number; w: number; r: number; rm: number; record: boolean }
/** Series del día con récords respecto a todo el historial anterior. */
export function dayRows(date: ISO, ex: number): SetRow[] {
  const [bw, br] = st.query('SELECT MAX(w),MAX(CASE WHEN r<=1 THEN w ELSE w*(1+MIN(r,?)/30.0) END) FROM sets WHERE ex=? AND date<?', [E1RM_MAX_REPS, ex, date])[0]
  let bestW = bw ?? 0, bestR = br ?? 0
  return daySets(date, ex).map(([id, w, r]) => {
    const rm = e1rm(w, r), record = w > bestW || rm > bestR
    bestW = Math.max(bestW, w)
    bestR = Math.max(bestR, rm)
    return { id, w, r, rm, record }
  })
}

/** Valores iniciales del formulario: última serie previa o mínimo del rango. */
export function prefill(date: ISO, ex: number): [number, number] {
  const last = lastSet(ex, date)
  if (last) return [last[0], last[1]]
  const name = exerciseMeta(ex)[0]
  const target = workoutFor(date)?.exercises.find(r => r[0] === name)?.[2] ?? '8'
  return [0, Number(target.match(/\d+/)?.[0] ?? 8)]
}

export const METRICS = ['Peso máximo', '1RM estimado', 'Fuerza relativa (1RM/peso)', 'Volumen kg × reps', 'Reps máximas', 'Repeticiones totales',
  'Series por sesión', 'Carga media (kg)', 'Mejor serie (kg × reps)', 'Progreso del 1RM (%)', 'Volumen móvil (7 días)'] as const

export function chartSeries(ex: number): { dates: ISO[]; metrics: number[][] } {
  const by = new Map<ISO, [number, number][]>()
  for (const [d, w, r] of st.query('SELECT date,w,r FROM sets WHERE ex=? ORDER BY date,id', [ex]))
    if (w !== null && r !== null && w >= 0 && r > 0) by.set(d, [...(by.get(d) ?? []), [w, r]])
  const dates = [...by.keys()], metrics: number[][] = METRICS.map(() => [])
  let first: number | null = null, rolling = 0
  const window: [ISO, number][] = []
  for (const d of dates) {
    const s = by.get(d)!
    const rm = Math.max(...s.map(([w, r]) => e1rm(w, r)))
    if (first === null && rm > 0) first = rm
    const tonnage = sum(s.map(([w, r]) => w * r))
    while (window.length && window[0][0] < addDays(d, -6)) rolling -= window.shift()![1]
    window.push([d, tonnage])
    rolling += tonnage
    const values = [Math.max(...s.map(x => x[0])), rm, rm, tonnage, Math.max(...s.map(x => x[1])), sum(s.map(x => x[1])), s.length,
      sum(s.map(x => x[0])) / s.length, Math.max(...s.map(([w, r]) => w * r)), first ? 100 * (rm / first - 1) : 0, Math.max(0, rolling)]
    values.forEach((v, i) => metrics[i].push(v))
  }
  return { dates, metrics }
}

// ── CSV ─────────────────────────────────────────────────────────────────────

export function parseCSV(text: string, sep = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  text = text.replace(/^\ufeff/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []; cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.length > 1 || row[0] !== '') rows.push(row)
  return rows
}
const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (rows: unknown[][]) => rows.map(r => r.map(cell).join(',') + '\r\n').join('')

export const exportTraining = () => csv([['Date', 'Exercise', 'Category', 'Weight (kgs)', 'Reps'],
  ...st.query('SELECT s.date,e.name,c.name,s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex JOIN cats c ON c.id=e.cat ORDER BY s.date,s.id')])
export const exportBody = () => csv([['Date', 'Weight (kgs)', 'Body fat %', 'IMC de la báscula', 'Grasa visceral (nivel)', 'Metabolismo basal (kcal)', 'Gasto energético total (kcal)'],
  ...st.query('SELECT b.date,b.w,b.fat,s.bmi,s.visceral,s.bmr,s.tdee FROM body b LEFT JOIN scale s ON s.date=b.date ORDER BY b.date')])

export async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), b => b.toString(16).padStart(2, '0')).join('')
}

/** Devuelve [importadas, ignoradas]. Un archivo ya importado no se repite. */
export async function importTraining(text: string): Promise<[number, number]> {
  const signature = await sha256(text)
  if (st.query('SELECT 1 FROM imported_training_files WHERE sha256=?', [signature]).length) return [0, 0]
  const [head = [], ...rows] = parseCSV(text)
  const allowed = new Map(visibleExercises().map(([id, name]) => [name, id]))
  const good: [ISO, number, number, number][] = []
  let ignored = 0
  for (const r of rows) {
    const get = (k: string) => r[head.indexOf(k)] || ''
    try {
      const id = allowed.get(standardName(get('Exercise'))), day = get('Date').slice(0, 10)
      const w = fnum(get('Weight (kgs)') || get('Weight') || 0), reps = fnum(get('Reps') || 0)
      if (!id || !isDate(day) || w < 0 || !Number.isInteger(reps) || reps <= 0) throw new Error('Fila inválida')
      good.push([day, id, w, reps])
    } catch { ignored++ }
  }
  if (good.length) st.tx(() => {
    for (const r of good) st.con.run('INSERT INTO sets(id,date,ex,w,r) VALUES(?,?,?,?,?)', [st.newId(), ...r])
    st.con.run('INSERT OR IGNORE INTO imported_training_files(sha256) VALUES(?)', [signature])
  })
  return [good.length, ignored]
}
