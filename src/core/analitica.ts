/** Períodos corporales, bandas objetivo y carga semanal. */
import { addDays, diff, isDate, ord, type ISO } from './fechas'
import { casefold, fixed, mean } from './py'
import { state, workoutFor } from './rutina'
import * as st from './storage'
import { weeklyMuscleVolume, type Entry } from './volumen'

export type Kind = 'bulk' | 'cut' | 'normo'
export type BodyPeriod = [kind: Kind, start: ISO, end: ISO]
export const KIND_NAMES: Record<Kind, string> = { bulk: 'Volumen', cut: 'Definición', normo: 'Mantenimiento' }
const BULK = [[0.0025, 0.0035], [0.0035, 0.004], [0.004, 0.005]]
const CUT = [[0.003, 0.005], [0.005, 0.0075], [0.0075, 0.01]]
const NORMO = [0.03, 0.02, 0.01]
const PLAN: [Kind, number][] = [['bulk', 40], ['cut', 12], ['normo', 4], ['bulk', 28], ['cut', 20], ['normo', 4], ['bulk', 26], ['cut', 22], ['normo', 4], ['bulk', 26], ['cut', 22]]
const ALIASES: Record<string, Kind> = { bulk: 'bulk', volumen: 'bulk', cut: 'cut', definicion: 'cut', 'definición': 'cut', cut_slow: 'cut', 'cut-slow': 'cut', cutslow: 'cut', 'cut lento': 'cut', normo: 'normo',
  normocalorica: 'normo', normocalórica: 'normo', normocalórico: 'normo', mantenimiento: 'normo' }

export function parseBodyPeriods(text: string): BodyPeriod[] {
  const out: BodyPeriod[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.split('#')[0].trim()
    if (!line) return
    const tok = line.split(/[,;\s]+/).filter(Boolean), n = i + 1
    if (tok.length < 3) throw new Error(`Línea ${n}: usa «tipo fecha_inicio fecha_fin».`)
    const label = tok.slice(0, -2).join(' '), kind = ALIASES[casefold(label)]
    if (!kind) throw new Error(`Línea ${n}: tipo «${label}» no válido (bulk, cut o normo).`)
    const [a, b] = tok.slice(-2)
    if (!isDate(a) || !isDate(b)) throw new Error(`Línea ${n}: las fechas deben ser AAAA-MM-DD.`)
    if (b <= a) throw new Error(`Línea ${n}: la fecha final debe ser posterior a la inicial.`)
    out.push([kind, a, b])
  })
  out.sort((a, b) => ord(a[1]) - ord(b[1]))
  for (let i = 0; i + 1 < out.length; i++)
    if (out[i + 1][1] < out[i][2]) throw new Error(`Los periodos ${out[i][1]}→${out[i][2]} y ${out[i + 1][1]}→${out[i + 1][2]} se solapan.`)
  return out
}
export const serializeBodyPeriods = (p: BodyPeriod[]) => p.map(x => x.join(' ')).join('\n')
export function defaultBodyPeriods(first: ISO): BodyPeriod[] {
  let cur = first
  return PLAN.map(([k, w]) => { const start = cur; cur = addDays(cur, w * 7); return [k, start, cur] })
}
export function loadBodyPeriods(first: ISO): BodyPeriod[] {
  try {
    const p = parseBodyPeriods(st.getSetting('body_periods'))
    if (p.length > 1) return p
    if (p.length === 1) {
      // Una etapa aislada sirve como punto de partida, pero la planificación
      // inicial se completa con ciclos posteriores para simular varios años.
      return [...p, ...defaultBodyPeriods(p[0][2])]
    }
  } catch { /* texto dañado: plan por defecto */ }
  return defaultBodyPeriods(first)
}

export interface Band { kind: Kind; d0: ISO; d1: ISO; low: number[][]; high: number[][]; target: number[]; sw: number; ew: number
  sw_meas: boolean; ew_meas: boolean; sw_proj: boolean; ew_proj: boolean }

/** Bandas y objetivos anclados a mediciones reales (±3 días). */
export function computeBodyPeriods(periods: BodyPeriod[], ds: ISO[], ws: number[]): Band[] {
  const window = (day: ISO) => {
    const v = ws.filter((_, i) => Math.abs(diff(ds[i], day)) <= 3)
    return v.length ? mean(v) : null
  }
  const nearest = (day: ISO, from: ISO | null, to: ISO | null) => {
    const near = ds.map((d, i) => [Math.abs(diff(d, day)), ws[i], d] as const).filter(([, , d]) => !from || (from <= d && d <= to!))
    near.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    return near.length ? near[0][1] : null
  }
  let prev: number | null = null
  return periods.map(([kind, d0, d1]) => {
    let sw = window(d0), swMeas = sw !== null
    if (sw === null) {
      sw = nearest(d0, addDays(d0, -7), d1)
      if (sw !== null) swMeas = true
      else sw = prev ?? nearest(d0, null, null)!
    }
    const start = sw, n = diff(d1, d0), low: number[][] = [], high: number[][] = [], target: number[] = []
    for (let e = 0; e <= n; e++) {
      const wk = e / 7
      const lo = kind === 'bulk' ? BULK.map(r => start * (1 + wk * r[0])) : kind === 'cut' ? CUT.map(r => start * Math.max(0.35, 1 - wk * r[1])) : NORMO.map(t => start * (1 - t))
      const hi = kind === 'bulk' ? BULK.map(r => start * (1 + wk * r[1])) : kind === 'cut' ? CUT.map(r => start * Math.max(0.35, 1 - wk * r[0])) : NORMO.map(t => start * (1 + t))
      low.push(lo)
      high.push(hi)
      target.push((Math.min(...lo) + Math.max(...hi)) / 2)
    }
    let ew = window(d1), ewMeas = ew !== null, part = false
    if (ew === null) {
      const inside = ws.filter((_, i) => d0 < ds[i] && ds[i] <= d1)
      if (inside.length) { ew = inside[inside.length - 1]; ewMeas = part = true } else ew = target[n]
    }
    prev = ew
    return { kind, d0, d1, low, high, target, sw: start, ew, sw_meas: swMeas, ew_meas: ewMeas, sw_proj: !swMeas, ew_proj: part || !ewMeas }
  })
}

export function weeklyRates(p: Pick<Band, 'sw' | 'kind'>): [number, number][] {
  if (p.kind === 'bulk') return BULK.map(([a, b]) => [p.sw * a, p.sw * b])
  if (p.kind === 'cut') return CUT.map(([a, b]) => [-p.sw * b, -p.sw * a])
  return NORMO.map(() => [0, 0])
}
export function weeklyRangeText(p: Pick<Band, 'sw' | 'kind'>, decimals = 2): string {
  if (p.kind === 'normo') return '0,00 kg/sem (mantenimiento)'
  const r = weeklyRates(p), f = (n: number) => ((n >= 0 ? '+' : '') + fixed(n, decimals)).replace('.', ',')
  return `${f(Math.min(...r.map(x => x[0])))} a ${f(Math.max(...r.map(x => x[1])))} kg/sem`
}

// ── Carga semanal ───────────────────────────────────────────────────────────

export interface WeekRow { group: string; plan: number; done: number; plan_indirect: number; done_indirect: number; plan_indirect_equiv: number
  done_indirect_equiv: number; plan_volume: number; done_volume: number; plan_freq: number; done_freq: number; plan_volume_freq: number; done_volume_freq: number }

export function weekCompare(mon: ISO) {
  const scheduled: Entry[] = []
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i)
    for (const [name, count, , , , , group] of workoutFor(d)?.exercises ?? []) scheduled.push([d, name, group, count])
  }
  const observed = st.query(`SELECT s.date, e.name, COALESCE(c.name,'Sin categoría'), COUNT(*) FROM sets s JOIN exs e ON e.id=s.ex
    LEFT JOIN cats c ON c.id=e.cat WHERE s.date BETWEEN ? AND ? GROUP BY s.date, e.id, e.name, c.name`, [mon, addDays(mon, 6)]) as Entry[]
  const planned = weeklyMuscleVolume(scheduled), done = weeklyMuscleVolume(observed)
  const names = [...new Set([...state.categoryOrder.filter(c => planned.has(c) || done.has(c)), ...planned.keys(), ...done.keys()])]
  const rows: WeekRow[] = names.map(group => {
    const p = planned.get(group), r = done.get(group)
    return { group, plan: p?.direct ?? 0, done: r?.direct ?? 0, plan_indirect: p?.indirect ?? 0, done_indirect: r?.indirect ?? 0,
      plan_indirect_equiv: p?.indirect_equiv ?? 0, done_indirect_equiv: r?.indirect_equiv ?? 0, plan_volume: p?.total ?? 0, done_volume: r?.total ?? 0,
      plan_freq: p?.direct_freq ?? 0, done_freq: r?.direct_freq ?? 0, plan_volume_freq: p?.freq ?? 0, done_volume_freq: r?.freq ?? 0 }
  })
  const total = (v: number[]) => v.reduce((a, b) => a + b, 0)
  return { rows, plan_total: total(scheduled.map(s => s[3])), done_total: total(observed.map(s => s[3])),
    plan_volume_total: total(rows.map(r => r.plan_volume)), done_volume_total: total(rows.map(r => r.done_volume)) }
}
const LARGE = new Set(['Pecho', 'Espalda', 'Cuádriceps', 'Isquiotibiales', 'Hombros', 'Glúteos'])
export const advisoryRange = (group: string): [number, number] => (LARGE.has(group) ? [10, 20] : [6, 16])
export { monday as mondayOf } from './fechas'
