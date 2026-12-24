/** Rutina semanal, períodos versionados, calendario y catálogo de ejercicios. */
import FABRICA from './datos/rutina.json'
import { addDays, diff, isDate, monday, pdate, today, weekday, type ISO } from './fechas'
import { standardName } from './nombres'
import { casefold, clone, cmp } from './py'
import * as st from './storage'

/** [nombre, series, reps, patrón, implementos, nota, grupo] */
export type ExRow = [string, number, string, string, string, string, string]
export interface Day { name: string; subtitle: string; exercises: ExRow[] }
export interface Plan { short: string; title: string; description: string; days: Record<string, Day> }
export interface Period { id: string; name: string; start: ISO; end: ISO | null; routine: Plan }

const KEY = 'routine_periods_v1', SELECTED = 'routine_period_selected'
export const DEFAULT_PLAN = FABRICA as unknown as Plan

export const state = {
  plan: clone(DEFAULT_PLAN),
  categoryOrder: [] as string[],
  all: new Map<string, { group: string; pattern: string; equipment: string }>(),
}

export function normalizeDays(info: any): Plan {
  if (!info || typeof info !== 'object' || !info.days || typeof info.days !== 'object')
    throw new Error('El archivo no contiene días de rutina válidos.')
  const days: Record<string, Day> = {}
  for (const [key, day] of Object.entries<any>(info.days)) {
    const wd = Number(key)
    if (!Number.isInteger(wd) || wd < 0 || wd > 6 || !day || typeof day !== 'object') throw new Error(`Día de rutina inválido: ${key}`)
    days[wd] = {
      name: String(day.name ?? '').trim() || `Sesión ${wd + 1}`,
      subtitle: String(day.subtitle ?? ''),
      exercises: (day.exercises ?? []).map((source: any[]) => {
        const r = [...source]
        if (r.length === 8) r.splice(5, 1)
        if (r.length !== 7) throw new Error(`Ejercicio mal formado en ${day.name ?? key}.`)
        const name = standardName(r[0]), series = Math.trunc(Number(r[1]))
        if (!name || !(series >= 1 && series <= 30)) throw new Error('Nombre o número de series inválido.')
        return [name, series, String(r[2]), String(r[3]), String(r[4]), '', String(r[6])] as ExRow
      }),
    }
  }
  return { short: 'SEM', title: 'PROGRAMA SEMANAL', description: String(info.description ?? ''), days }
}

/** Admite la rutina actual y los JSON antiguos de una o varias fases. */
export function normalizePhases(data: any): Plan {
  if (!data || typeof data !== 'object' || !Object.keys(data).length) throw new Error('La rutina está vacía.')
  if (data.routine && typeof data.routine === 'object') data = data.routine
  const info = 'days' in data ? data : data['Programa semanal'] ?? Object.values(data)[0]
  if (!info || typeof info !== 'object' || !('days' in info)) throw new Error('Formato de rutina desconocido.')
  return normalizeDays(info)
}

const planDays = (p: Plan) => Object.keys(p.days).map(Number).sort((a, b) => a - b).map(k => p.days[k])

function rebuildCatalog() {
  state.categoryOrder = []
  state.all = new Map()
  const all = planDays(state.plan)
  if (saved()) for (const p of periods()) all.push(...planDays(p.routine))
  for (const day of all) for (const [name, , , pattern, equipment, , group] of day.exercises) {
    if (!state.categoryOrder.includes(group)) state.categoryOrder.push(group)
    if (!state.all.has(name)) state.all.set(name, { group, pattern, equipment })
  }
}

/** Activa un plan. No elimina series, medidas ni fotos. */
export function applyRoutine(data: any) {
  state.plan = normalizePhases(data)
  rebuildCatalog()
  st.tx(() => {
    for (const c of state.categoryOrder)
      if (!st.query('SELECT 1 FROM cats WHERE name=?', [c]).length) st.con.run('INSERT INTO cats(id,name) VALUES(?,?)', [st.newId(), c])
    for (const [name, info] of state.all) {
      const cat = st.query('SELECT id FROM cats WHERE name=?', [info.group])[0][0]
      const old = st.query('SELECT id,cat FROM exs WHERE name=?', [name])
      if (!old.length) st.con.run('INSERT INTO exs(id,name,cat,protocol) VALUES(?,?,?,1)', [st.newId(), name, cat])
      else if (old[0][1] !== cat) st.con.run('UPDATE exs SET cat=? WHERE id=?', [cat, old[0][0]])
    }
    // Visible = en el plan, personalizado o con historial. Solo se tocan las filas que cambian.
    const visible = new Set(state.all.keys())
    const used = new Set(st.query('SELECT DISTINCT ex FROM sets WHERE ex IS NOT NULL').map(r => r[0]))
    for (const [id, name, protocol, custom] of st.query('SELECT id,name,COALESCE(protocol,0),COALESCE(custom,0) FROM exs')) {
      const next = visible.has(name) || custom === 1 || used.has(id) ? 1 : 0
      if (next !== protocol) st.con.run('UPDATE exs SET protocol=? WHERE id=?', [next, id])
    }
  })
  for (const [c] of st.query('SELECT DISTINCT c.name FROM exs e JOIN cats c ON c.id=e.cat WHERE COALESCE(e.protocol,0)=1'))
    if (!state.categoryOrder.includes(c)) state.categoryOrder.push(c)
}

export function saveRoutineState() {
  st.tx(() => {
    updateSelected(state.plan)
    st.setSetting('routine_json', JSON.stringify(state.plan))
  })
}

export function loadSavedRoutine() {
  if (saved()) return applyRoutine(byId(selectedId())!.routine)
  const raw = st.getSetting('routine_json')
  if (!raw) { applyRoutine(DEFAULT_PLAN); return }
  try { applyRoutine(JSON.parse(raw)) } catch { applyRoutine(DEFAULT_PLAN) }
}

/** Guarda una edición del plan activo. */
export function commit(plan: Plan) {
  applyRoutine(plan)
  saveRoutineState()
}

// ── Períodos ────────────────────────────────────────────────────────────────

export const saved = () => Boolean(st.getSetting(KEY))

let cache: { raw: string; data: Period[] } | null = null
export function periods(): Period[] {
  const raw = st.getSetting(KEY)
  if (!raw) {
    const start = st.getSetting('protocol_start_date')
    return [{ id: 'initial', name: 'Plan inicial', start: isDate(start) ? start : today(), end: null, routine: clone(state.plan) }]
  }
  if (cache?.raw !== raw) {
    try {
      const data = JSON.parse(raw)
      validate(data)
      cache = { raw, data: data.map((p: Period) => ({ ...p, end: p.end ?? null, routine: normalizeDays(p.routine) })) }
    } catch {
      throw new Error('El calendario de rutinas guardado está dañado. Restaura un respaldo antes de editarlo.')
    }
  }
  return clone(cache!.data)
}

export function validate(data: any): asserts data is Period[] {
  if (!Array.isArray(data) || !data.length) throw new Error('Debe existir al menos un período de rutina.')
  const ids = new Set()
  for (const p of data) {
    if (!p?.id || ids.has(p.id)) throw new Error('Identificadores de períodos inválidos.')
    ids.add(p.id)
    pdate(p.start)
    if (p.end && pdate(p.end) < p.start) throw new Error('El fin de un período debe ser posterior o igual al inicio.')
    if (!String(p.name ?? '').trim()) throw new Error('Cada período necesita un nombre.')
    normalizeDays(p.routine)
  }
  const o = [...data].sort((a, b) => cmp(a.start, b.start))
  for (let i = 0; i + 1 < o.length; i++)
    if (!o[i].end || o[i + 1].start <= o[i].end) throw new Error(`Los períodos «${o[i].name}» y «${o[i + 1].name}» se superponen.`)
}

export function savePeriods(data: Period[]) {
  validate(data)
  const ordered = clone(data).sort((a, b) => cmp(a.start, b.start)).map(p => ({ ...p, routine: normalizeDays(p.routine) }))
  st.tx(() => {
    st.setSetting(KEY, JSON.stringify(ordered))
    st.setSetting('protocol_start_date', ordered[0].start)
  })
}

export function selectedId(): string {
  const ps = periods(), sel = st.getSetting(SELECTED)
  if (ps.some(p => p.id === sel)) return sel
  return (periodFor(today()) ?? ps[ps.length - 1]).id
}
export const periodFor = (day: ISO) => periods().find(p => p.start <= day && (!p.end || day <= p.end)) ?? null
export const byId = (id: string) => periods().find(p => p.id === id) ?? null

export function choosePeriod(id: string) {
  const p = byId(id)
  if (!p) throw new Error('El período ya no existe.')
  st.setSetting(SELECTED, id)
  applyRoutine(p.routine)
  st.setSetting('routine_json', JSON.stringify(state.plan))
}

function updateSelected(plan: Plan) {
  if (!saved()) return
  const id = selectedId()
  savePeriods(periods().map(p => (p.id === id ? { ...p, routine: clone(plan) } : p)))
}

export function addPeriod(name: string, start: ISO, end: ISO | null = null, template?: Plan): Period {
  const ps = periods()
  pdate(start)
  if (end && pdate(end) < start) throw new Error('La fecha final es anterior al inicio.')
  if (!name.trim()) throw new Error('Indica un nombre.')
  for (const p of ps) if (!p.end && p.start < start) p.end = addDays(start, -1)
  if (!template) {
    const previous = ps.filter(p => p.start <= start)
    template = clone((previous[previous.length - 1] ?? ps[0]).routine)
  }
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('')
  const p: Period = { id, name: name.trim(), start, end, routine: normalizeDays(template) }
  savePeriods([...ps, p])
  return p
}

export function updatePeriod(id: string, name: string, start: ISO, end: ISO | null) {
  const ps = periods(), p = ps.find(x => x.id === id)
  if (!p) throw new Error('Período inexistente.')
  Object.assign(p, { name: name.trim(), start, end: end || null })
  savePeriods(ps)
}

export function deletePeriod(id: string) {
  const ps = periods().filter(p => p.id !== id)
  if (!ps.length) throw new Error('No se puede eliminar el último plan.')
  savePeriods(ps)
  choosePeriod(ps[ps.length - 1].id)
}

/** Conserva el inicio local: las fechas importadas se desplazan juntas. */
export function importPeriods(data: any) {
  validate(data)
  const original = protocolStart()
  const imported = clone(data).sort((a, b) => cmp(a.start, b.start))
  const offset = diff(original, imported[0].start)
  for (const p of imported) {
    p.start = addDays(p.start, offset)
    if (p.end) p.end = addDays(p.end, offset)
  }
  savePeriods(imported)
  choosePeriod(imported[0].id)
}

// ── Calendario ──────────────────────────────────────────────────────────────

export function protocolStart(): ISO {
  if (saved()) return periods()[0].start
  const s = st.getSetting('protocol_start_date')
  if (isDate(s)) return s
  return st.query('SELECT MIN(date) FROM sets WHERE date IS NOT NULL')[0][0] ?? today()
}

function moves(): Record<ISO, number> {
  try {
    const d = JSON.parse(st.getSetting('calendar_moves') || '{}')
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {}
  } catch { return {} }
}
export const beforeStart = (d: ISO) => d < protocolStart()

export function workoutKey(date: ISO): number | null {
  if (beforeStart(date)) return null
  const days = periodFor(date)?.routine.days
  if (!days) return null
  const key = moves()[date] ?? weekday(date)
  return days[key] ? key : null
}
export function workoutFor(date: ISO): Day | null {
  const key = workoutKey(date)
  return key === null ? null : periodFor(date)!.routine.days[key]
}

export function moveWorkout(src: ISO, dst: ISO): boolean {
  const ks = workoutKey(src), kd = workoutKey(dst)
  if (ks === null || src === dst || beforeStart(dst)) return false
  const m = moves()
  m[dst] = ks
  m[src] = kd ?? -1
  for (const d of [src, dst]) {
    const natural = periodFor(d)?.routine.days[weekday(d)] ? weekday(d) : -1
    if (m[d] === natural) delete m[d]
  }
  st.setSetting('calendar_moves', JSON.stringify(m))
  return true
}
export function resetWeek(date: ISO) {
  const first = monday(date), last = addDays(first, 6)
  st.setSetting('calendar_moves', JSON.stringify(Object.fromEntries(Object.entries(moves()).filter(([k]) => k < first || k > last))))
}

// ── Ejercicios ──────────────────────────────────────────────────────────────

export type Exercise = [id: number, name: string, group: string]

export const visibleExercises = (group?: string) => (group
  ? st.query(`SELECT e.id,e.name,c.name FROM exs e JOIN cats c ON c.id=e.cat WHERE COALESCE(e.protocol,0)=1 AND c.name=? ORDER BY e.name`, [group])
  : st.query(`SELECT e.id,e.name,c.name FROM exs e JOIN cats c ON c.id=e.cat WHERE COALESCE(e.protocol,0)=1 ORDER BY c.id,e.name`)) as Exercise[]

export function sortByPlan(rows: Exercise[]): Exercise[] {
  const pos = new Map<string, number>()
  for (const day of planDays(state.plan)) for (const [name] of day.exercises) {
    const k = casefold(name.trim())
    if (k && !pos.has(k)) pos.set(k, pos.size)
  }
  const at = (r: Exercise) => pos.get(casefold(r[1])) ?? Infinity
  return [...rows].sort((a, b) => (at(a) !== at(b) ? at(a) - at(b) : cmp(casefold(a[2]), casefold(b[2])) || cmp(casefold(a[1]), casefold(b[1]))))
}

export function exerciseByName(name: string): [number, string] | null {
  return (st.query('SELECT id,name FROM exs WHERE name=? AND COALESCE(protocol,0)=1', [standardName(name)])[0] as any) ?? null
}
export function exerciseMeta(id: number): [string | null, string | null] {
  return (st.query('SELECT e.name,c.name FROM exs e JOIN cats c ON c.id=e.cat WHERE e.id=? AND COALESCE(e.protocol,0)=1', [id])[0] as any) ?? [null, null]
}
export function lastSet(id: number, before?: ISO): [number, number, ISO] | null {
  return (st.query(`SELECT w,r,date FROM sets WHERE ex=? ${before ? 'AND date<?' : ''} ORDER BY date DESC,id DESC LIMIT 1`, before ? [id, before] : [id])[0] as any) ?? null
}
export const daySets = (date: ISO, id: number) =>
  st.query('SELECT id,w,r FROM sets WHERE date=? AND ex=? ORDER BY id', [date, id]) as [number, number, number][]

function categoryId(name: string): number {
  const c = st.query('SELECT id FROM cats WHERE name=?', [name])
  if (c.length) return c[0][0]
  st.con.run('INSERT INTO cats(id,name) VALUES(?,?)', [st.newId(), name])
  return st.query('SELECT id FROM cats WHERE name=?', [name])[0][0]
}

export function createExercise(rawName: string, rawGroup: string): number {
  const name = standardName(rawName), group = rawGroup.trim()
  if (!name || !group) throw new Error('Escribe el nombre y la categoría.')
  if (exerciseByName(name)) throw new Error('Ya existe un ejercicio con ese nombre.')
  st.tx(() => {
    const cat = categoryId(group), old = st.query('SELECT id FROM exs WHERE name=?', [name])
    if (old.length) st.con.run('UPDATE exs SET cat=?, protocol=1, custom=1 WHERE id=?', [cat, old[0][0]])
    else st.con.run('INSERT INTO exs(id,name,cat,protocol,custom) VALUES(?,?,?,1,1)', [st.newId(), name, cat])
  })
  applyRoutine(state.plan)
  return st.query('SELECT id FROM exs WHERE name=?', [name])[0][0]
}

function replaceInPlan(old: string, change: ((r: ExRow) => ExRow) | null): boolean {
  let changed = false
  for (const day of Object.values(state.plan.days))
    day.exercises = day.exercises.flatMap(r => (r[0] !== old ? [r] : ((changed = true), change ? [change(r)] : [])))
  return changed
}

export function updateExercise(id: number, rawName: string, rawGroup: string) {
  const name = standardName(rawName), group = rawGroup.trim()
  if (!name || !group) throw new Error('Escribe el nombre y la categoría.')
  const [old] = exerciseMeta(id)
  if (old === null) throw new Error('El ejercicio ya no existe.')
  const clash = st.query('SELECT id,COALESCE(protocol,0) FROM exs WHERE name=? AND id<>?', [name, id])[0]
  if (clash?.[1]) throw new Error('Ya existe otro ejercicio con ese nombre.')
  if (clash && st.query('SELECT 1 FROM sets WHERE ex=? LIMIT 1', [clash[0]]).length)
    throw new Error('Existe otro ejercicio con ese nombre que tiene registros históricos.')
  st.tx(() => {
    if (clash) st.con.run('DELETE FROM exs WHERE id=?', [clash[0]])
    st.con.run('UPDATE exs SET name=?, cat=? WHERE id=?', [name, categoryId(group), id])
    if (name !== old) {
      const image = st.query('SELECT path FROM exercise_images WHERE k=?', [`exercise:${old}`])[0]
      if (image) {
        st.con.run('INSERT OR REPLACE INTO exercise_images(k,path) VALUES(?,?)', [`exercise:${name}`, image[0]])
        st.con.run('DELETE FROM exercise_images WHERE k=?', [`exercise:${old}`])
      }
    }
  })
  replaceInPlan(old, r => [name, r[1], r[2], r[3], r[4], r[5], group])
  saveRoutineState()
  applyRoutine(state.plan)
}

export function deleteExercise(id: number) {
  const [name] = exerciseMeta(id)
  st.tx(() => {
    st.con.run('DELETE FROM kv WHERE k=?', [`exercise_technique_video:${id}`])
    st.con.run('DELETE FROM sets WHERE ex=?', [id])
    st.con.run('DELETE FROM exs WHERE id=?', [id])
    if (name) st.con.run('DELETE FROM exercise_images WHERE k=?', [`exercise:${name}`])
  })
  if (name && replaceInPlan(name, null)) saveRoutineState()
  applyRoutine(state.plan)
}
export const setCount = (id: number): number => st.query('SELECT COUNT(*) FROM sets WHERE ex=?', [id])[0][0]
