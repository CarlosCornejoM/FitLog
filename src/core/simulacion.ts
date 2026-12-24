/** Historial simulado, idéntico al del programa original. Vive solo en este dispositivo: no se sincroniza. */
import { Random } from './azar'
import { buttPotential, FAT_RANGE, kvFloat, roundScale } from './cuerpo'
import { addDays, weekday, type ISO } from './fechas'
import { defaultBodyPeriods, parseBodyPeriods, serializeBodyPeriods } from './analitica'
import { round } from './py'
import { protocolStart, state, workoutFor } from './rutina'
import * as st from './storage'

type Kind = 'bulk' | 'cut' | 'normo'
export const PLAN: [Kind, number][] = [['bulk', 40], ['cut', 12], ['normo', 4], ['bulk', 28], ['cut', 20], ['normo', 4], ['bulk', 26], ['cut', 22], ['normo', 4], ['bulk', 26], ['cut', 22]]
const DAYS = PLAN.reduce((a, p) => a + p[1] * 7, 0)
export const YEARS = DAYS / 364
const BULK = [0.004, 0.0036, 0.0035, 0.0035], CUT_BF = [0.12, 0.11], CUT_Q = [0.15, 0.08], CUT_BAND = [0.003, 0.01] as const
const clip = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b), at = <T,>(a: T[], i: number) => a[Math.min(i, a.length - 1)]
const RAW = [0, -0.05, -0.1, -0.05, 0.05, 0.2, 0.25], AVG = RAW.reduce((a, b) => a + b, 0) / 7, WEEKDAY = RAW.map(x => x - AVG)
const BASE: Record<string, number> = { Pecho: 45, Espalda: 55, Hombros: 25, Bíceps: 25, Tríceps: 22, Cuádriceps: 55, Isquiotibiales: 50, Glúteos: 55, Pantorrillas: 35, Core: 15 }
const potential = () => buttPotential(kvFloat('height_cm') || 176, kvFloat('wrist_cm') || 17.2, kvFloat('ankle_cm') || 22)

function simulateBody(start: ISO, W0: number, periods: ReturnType<typeof parseBodyPeriods>) {
  const rng = new Random('1234'), days: { d: ISO; w: number; L: number; F: number }[] = []
  const horizon = Math.max(1, ...periods.map(([, , end]) => Math.max(0, (new Date(end + 'T00:00:00Z').getTime() - new Date(start + 'T00:00:00Z').getTime()) / 86400000)))
  let L = W0 * (1 - 0.15), F = W0 * 0.15, current = '', kind: Kind = 'normo', dW = 0, target = 0, bulk = 0, cut = 0, q = CUT_Q[0], water = 0, noise = 0
  const L0 = L, pot = Math.max(potential().lbm, L0 / 0.85)
  for (let day = 0; day <= horizon; day++) {
    const d = addDays(start, day)
    const index = periods.findIndex(([, a, b]) => a <= d && d < b)
    const nextKind: Kind = index < 0 ? 'normo' : periods[index][0]
    const key = index < 0 ? 'gap' : `period:${index}`
    if (key !== current) {
      current = key; kind = nextKind
      const durationDays = index < 0 ? 7 : Math.max(7, (new Date(periods[index][2] + 'T00:00:00Z').getTime() - new Date(periods[index][1] + 'T00:00:00Z').getTime()) / 86400000)
      let rate = 0
      const sign = kind === 'bulk' ? 1 : kind === 'cut' ? -1 : 0
      if (kind === 'bulk') rate = at(BULK, bulk++)
      else if (kind === 'cut') {
        const bf = at(CUT_BF, cut)
        q = at(CUT_Q, cut++)
        rate = clip(Math.max(F - (bf / (1 - bf)) * L, 0) / (1 - q) / ((L + F) * (durationDays / 7)), ...CUT_BAND)
      }
      dW = sign * rate * (L + F) / 7
      target = 0.6 * sign
    }
    noise = 0.6 * noise + rng.normal(0, 0.22)
    days.push({ d, w: round(Math.max(35, day === 0 ? W0 : L + F + water + noise + WEEKDAY[weekday(d)]), 2), L, F })
    const bf = F / (L + F), lean = 0.3 * Math.exp(-(day / 7) / 95) * clip((pot - L) / (0.1 * pot), 0, 1)
    const dL = kind === 'normo' ? (0.5 * lean) / 7 : kind === 'bulk' ? Math.min(lean / 7, 0.75 * dW) * clip(1.15 - 2 * bf, 0.7, 1.05) : (0.25 * lean) / 7 - q * (1 + Math.max(0, 0.13 - bf) * 10) * Math.abs(dW)
    L += dL
    F = Math.max(F + dW - dL, 0.04 * (L + F))
    water += (target - water) / 8
  }
  return { days, L0, pot }
}
type Sim = ReturnType<typeof simulateBody>

function scaleReadings({ days }: Sim) {
  const rng = new Random('2468')
  let noise = 0
  return days.map(({ d, w, F }) => {
    noise = 0.4 * noise + rng.normal(0, 0.6)
    const kg = roundScale(w), bf = round(clip((100 * F) / w + noise, FAT_RANGE[0] + 0.1, FAT_RANGE[1]), 1)
    return { d, kg, bf, visceral: clip(round(0.6 * F - 1.5), 1, 59), bmr: round(370 + 21.6 * kg * (1 - bf / 100)) }
  })
}
function addMonths(s: ISO, n: number): ISO {
  const m = Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1 + n, y = Math.floor(m / 12), last = new Date(Date.UTC(y, (m % 12) + 1, 0)).getUTCDate()
  return `${y}-${String((m % 12) + 1).padStart(2, '0')}-${String(Math.min(Number(s.slice(8)), last)).padStart(2, '0')}`
}
function tape({ days, L0, pot }: Sim): [ISO, string, number][] {
  const c = potential().circ, rng = new Random('777'), out: [ISO, string, number][] = [], byDate = new Map(days.map(x => [x.d, x]))
  const spec: [string, number, number, number][] = [['Cuello', 35.5, c.neck * 0.93, 0.12], ['Pecho', 94, c.chest * 0.92, 0.35], ['Brazo', 30.5, c.biceps * 0.92, 0.1], ['Antebrazo', 27, c.forearm * 0.94, 0.03], ['Muslo', 53, c.thigh * 0.94, 0.45], ['Pantorrilla', 35, c.calf * 0.94, 0.08]]
  for (let k = 0; ; k += 4) {
    const x = byDate.get(addMonths(days[0].d, k))
    if (!x) return out
    const p = clip((x.L - L0) / Math.max(pot - L0, 1e-6), -0.1, 1), df = x.F - days[0].F, dl = x.L - L0
    for (const [site, v0, max, fat] of spec) out.push([x.d, site, round(v0 + (max - v0) * p + fat * df + rng.normal(0, 0.25), 1)])
    out.push([x.d, 'Cintura', round(77 + 1.1 * df + 0.08 * dl + rng.normal(0, 0.4), 1)])
  }
}
function training(start: ISO, horizon: number): [ISO, number, number, number][] {
  const ids = new Map(st.query('SELECT name,id FROM exs').map(r => [r[0], r[1]] as [string, number])), rng = new Random('42'), out: [ISO, number, number, number][] = []
  for (let i = 0; i <= horizon; i++) {
    const d = addDays(start, i), workout = workoutFor(d)
    if (!workout) continue
    const months = Math.floor(i / 7) / 4.345, grow = months < 12 ? 1 + 0.015 * months : months < 24 ? 1.18 + 0.008 * (months - 12) : 1.276 + 0.0015 * Math.min(months - 24, 36)
    for (const [name, sets, range] of workout.exercises) {
      const id = ids.get(name)
      if (id === undefined) throw new Error(`Falta el ejercicio de la rutina: ${name}.`)
      const base = name.includes('Flexiones declinadas con pies en banco') ? 0 : name.includes('Crunch') ? 25 : name.includes('Dominadas') ? 70 : BASE[state.all.get(name)?.group ?? ''] ?? 30
      const n = (String(range).match(/\d+/g) ?? []).slice(0, 2).map(Number), lo = n.length ? Math.min(...n) : 8, hi = n.length ? Math.max(...n) : 12
      for (let s = 0; s < sets; s++) { const reps = rng.integer(lo, hi); out.push([d, id, Math.max(0, round(base * grow * (1 + 0.015 * rng.normal()), 1)), reps]) }
    }
  }
  return out
}

export interface Loaded { sets: number; body: number; meas: number }
const TABLES = [['sets', 'json_array(id)'], ['body', 'json_array(date)'], ['scale', 'json_array(date)'], ['meas', 'json_array(date,site)']] as const
const counts = (): Loaded => { const c = Object.fromEntries(st.query('SELECT tbl,COUNT(*) FROM _demo GROUP BY tbl')); return { sets: c.sets ?? 0, body: c.body ?? 0, meas: c.meas ?? 0 } }
export const simulated = () => st.query('SELECT 1 FROM _demo LIMIT 1').length > 0
export const simulationStart = (): ISO | null => {
  const value = st.query("SELECT json_extract(pk,'$[1]') FROM _demo WHERE tbl='meta' AND json_extract(pk,'$[0]')='simulation_start' LIMIT 1")[0]?.[0]
  return typeof value === 'string' ? value as ISO : null
}
const wipe = () => { for (const [t, pk] of TABLES) st.con.run(`DELETE FROM ${t} WHERE ${pk} IN (SELECT pk FROM _demo WHERE tbl='${t}')`); st.con.run('DELETE FROM _demo') }

/** Quita solo lo simulado que no se haya editado. */
export const clearSimulation = (): Loaded => st.tx(() => st.muted(() => { const n = counts(); wipe(); return n }))
/** Carga la simulación; reemplaza la anterior y nunca pisa registros propios. */
export const loadSimulation = (): Loaded => st.tx(() => st.muted(() => {
  wipe()
  const start = protocolStart()
  // Las etapas guardadas gobiernan el modelo: ya no se simula con un ciclo fijo separado.
  const currentPeriods = st.getSetting('body_periods').trim()
  let periods: ReturnType<typeof parseBodyPeriods> = []
  try { periods = parseBodyPeriods(currentPeriods) } catch { /* plan inválido: se usa el predeterminado */ }
  if (!periods.length) periods = defaultBodyPeriods(start)
  // Desplaza el calendario completo conservando orden, tipos, duraciones y pausas,
  // de modo que la primera etapa coincida exactamente con el inicio simulado.
  const shift = Math.round((new Date(start + 'T00:00:00Z').getTime() - new Date(periods[0][1] + 'T00:00:00Z').getTime()) / 86400000)
  periods = periods.map(([kind, a, b]): (typeof periods)[number] => [kind, addDays(a, shift), addDays(b, shift)])
  const serialized = serializeBodyPeriods(periods)
  st.setSetting('body_periods', serialized)
  st.setSetting('local.simulation_body_periods', serialized)
  const horizon = Math.max(1, ...periods.map(([, , end]) => Math.max(0, (new Date(end + 'T00:00:00Z').getTime() - new Date(start + 'T00:00:00Z').getTime()) / 86400000)))
  st.con.run("INSERT INTO _demo(tbl,pk) VALUES('meta',?)", [JSON.stringify(['simulation_start', start])])
  const sim = simulateBody(start, st.query('SELECT w FROM body WHERE date<=? ORDER BY date DESC LIMIT 1', [start])[0]?.[0] ?? 68, periods), scale = scaleReadings(sim)
  const first = (st.newId() ?? st.query('SELECT COALESCE(MAX(id),0)+1 FROM sets')[0][0]) as number, rows = training(start, horizon).map((r, i) => [first + i, ...r])
  const put = (t: string, cols: string[], pk: string[], data: unknown[][]) => {
    const j = JSON.stringify(data), v = (c: string) => `json_extract(value,'$[${cols.indexOf(c)}]')`, key = `json_array(${pk.map(v).join(',')})`
    // La marca se escribe después: cualquier escritura posterior sobre la fila la borra y el dato pasa a ser propio.
    const fresh = st.query(`SELECT value FROM json_each(?) WHERE ${key} NOT IN (SELECT json_array(${pk.join(',')}) FROM ${t})`, [j]).map(r => r[0]).join(',')
    st.con.run(`INSERT INTO ${t}(${cols.join(',')}) SELECT ${cols.map(v).join(',')} FROM json_each(?)`, [`[${fresh}]`])
    st.con.run(`INSERT INTO _demo(tbl,pk) SELECT '${t}',${key} FROM json_each(?)`, [`[${fresh}]`])
  }
  put('sets', ['id', 'date', 'ex', 'w', 'r'], ['id'], rows)
  put('body', ['date', 'w', 'fat'], ['date'], scale.map(x => [x.d, x.kg, x.bf]))
  put('scale', ['date', 'visceral', 'bmr'], ['date'], scale.map(x => [x.d, x.visceral, x.bmr]))
  put('meas', ['date', 'site', 'v'], ['date', 'site'], tape(sim))
  return counts()
}))
