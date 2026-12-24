/** Objetivos de energía y macros. Son recomendaciones, no consumo observado. */
import FASES from './datos/proteina.json'
import { defaultBodyPeriods, parseBodyPeriods } from './analitica'
import { addDays, diff, type ISO } from './fechas'
import { fnum, g, round, sum } from './py'
import * as st from './storage'
import { simulationStart } from './simulacion'

export type Phase = 'bulk' | 'maintain' | 'cut'
export const PHASES = FASES as Record<Phase, { name: string; low: number; target: number; high: number }>

function num(v: unknown, label: string, max = 10000): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null
  let n: number
  try { n = fnum(v) } catch { throw new Error(`${label}: introduce un número válido.`) }
  if (n < 0 || n > max) throw new Error(`${label}: escribe un número entre 0 y ${g(max)}.`)
  return n
}

export function weightSnapshot(day: ISO) {
  const rows = st.query('SELECT date,w,fat FROM body WHERE date<=? AND w>=20 AND w<=400 ORDER BY date', [day]) as [ISO, number, number | null][]
  if (!rows.length) return null
  const [lastDate, last] = rows[rows.length - 1]
  const recent = rows.filter(r => r[0] >= addDays(day, -6)).map(r => r[1])
  const prev = rows.filter(r => r[0] >= addDays(day, -13) && r[0] <= addDays(day, -7)).map(r => r[1])
  const avg = (v: number[]) => sum(v) / v.length
  const fats = rows.filter(r => r[2] !== null && r[2] >= 3 && r[2] <= 60), fat = fats[fats.length - 1]
  return { weight_kg: recent.length >= 3 ? avg(recent) : last, last_weight_kg: last, last_date: lastDate, age_days: diff(day, lastDate),
    source: recent.length >= 3 ? `media de ${recent.length} pesajes en 7 días` : 'último pesaje disponible',
    fat_bia_pct: fat?.[2] ?? null, fat_bia_date: fat?.[0] ?? null, stale: diff(day, lastDate) > 30,
    delta_week_kg: recent.length >= 3 && prev.length >= 3 ? avg(recent) - avg(prev) : null }
}
type Snapshot = NonNullable<ReturnType<typeof weightSnapshot>>

export function targets(weight: unknown, phase: Phase = 'bulk', kcalGoal: unknown = null, prepPct: unknown = 75) {
  const w = num(weight, 'Peso', 400)
  if (w === null) throw new Error('Peso: falta el dato.')
  if (w < 20) throw new Error('Peso: se requiere un valor de al menos 20 kg.')
  const c = PHASES[phase]
  if (!c) throw new Error('Fase no reconocida.')
  const prep = num(prepPct, 'Porcentaje meal prep', 100) ?? 75, kcal = num(kcalGoal, 'Objetivo energético')
  if (kcal !== null && kcal < 500) throw new Error('El objetivo energético debe ser de al menos 500 kcal.')
  const p = w * c.target, fat = 0.8 * w
  const residual = kcal === null ? null : kcal - 4 * p - 9 * fat
  return { weight_kg: w, phase, protein_min_g: w * c.low, protein_g: p, protein_max_g: w * c.high, fat_min_g: 0.6 * w, fat_g: fat, fat_max_g: w,
    carbs_g: residual !== null && residual >= 0 ? residual / 4 : null, kcal_goal: kcal, kcal_conflict: residual !== null && residual < 0,
    prep_pct: prep, prep_protein_g: (p * prep) / 100, other_meals_protein_g: (p * (100 - prep)) / 100, protein_kcal: 4 * p }
}

export function automaticPhase(day: ISO, snap: Snapshot | null): [Phase, string] {
  const raw = st.getSetting('body_periods').trim()
  let periods: ReturnType<typeof parseBodyPeriods> = []
  if (raw) { try { periods = parseBodyPeriods(raw) } catch { /* texto dañado */ } } else {
    const first = simulationStart() ?? st.query('SELECT MIN(date) FROM body WHERE w>=20 AND w<=400')[0][0]
    if (first) periods = defaultBodyPeriods(first)
  }
  const cur = periods.find(([, a, b]) => a <= day && day < b)
  if (cur) return [cur[0] === 'normo' ? 'maintain' : cur[0], `Etapas del plan corporal · ${cur[1]} a ${cur[2]}`]
  const previous = st.getSetting('nutrition_phase').trim()
  if (previous in PHASES) return [previous as Phase, 'Estrategia nutricional guardada']
  if (snap && snap.delta_week_kg !== null) {
    const min = 0.002 * snap.weight_kg
    if (snap.delta_week_kg > min) return ['bulk', 'Tendencia de peso al alza durante las dos últimas semanas']
    if (snap.delta_week_kg < -min) return ['cut', 'Tendencia de peso a la baja durante las dos últimas semanas']
    return ['maintain', 'Tendencia de peso aproximadamente estable']
  }
  return ['maintain', 'Mantenimiento de referencia (sin etapa definida)']
}

export function trainingSnapshot(day: ISO) {
  const n = st.query('SELECT COUNT(DISTINCT date) FROM sets WHERE date>=? AND date<=?', [addDays(day, -27), day])[0][0] as number
  return { sessions_28d: n, sessions_week: n / 4, reliable: n >= 4 }
}
export function bmrSnapshot(day: ISO) {
  const r = st.query('SELECT date,bmr FROM scale WHERE date<=? AND bmr BETWEEN 900 AND 4000 ORDER BY date DESC LIMIT 1', [day])[0]
  if (!r || diff(day, r[0]) > 45) return null
  return { value: r[1] as number, date: r[0] as ISO, age_days: diff(day, r[0]) }
}

export function automaticTargets(day: ISO) {
  const snap = weightSnapshot(day)
  if (!snap) return null
  const [phase, phaseSource] = automaticPhase(day, snap)
  const training = trainingSnapshot(day), bmr = bmrSnapshot(day), w = snap.weight_kg
  let prep = 75
  try { prep = Math.max(0, Math.min(100, fnum(st.getSetting('nutrition_prep_pct', '75')))) } catch { /* valor por defecto */ }
  const factor = training.reliable ? Math.min(1.65, 1.35 + 0.05 * training.sessions_week) : 1.45
  const maintain = bmr ? bmr.value * factor : w * 33
  const lo = bmr ? maintain * 0.82 : w * 28, hi = bmr ? maintain * 1.18 : w * 38
  const adj = { bulk: 200, maintain: 0, cut: -300 }[phase]
  const kcal = round((maintain + adj) / 25) * 25, low = Math.max(0, lo + adj), high = Math.max(0, hi + adj)
  const usable = kcal >= 1200 && low >= 1000
  const plan = targets(w, phase, usable ? kcal : null, prep)
  const carbs = usable && plan.carbs_g !== null
  return { ...plan,
    carbs_min_g: carbs ? Math.max(0, (low - 4 * plan.protein_max_g - 9 * plan.fat_max_g) / 4) : null,
    carbs_max_g: carbs ? Math.max(0, (high - 4 * plan.protein_min_g - 9 * plan.fat_min_g) / 4) : null,
    day, phase_source: phaseSource, bmr, training, kcal_estimated: usable, kcal_low: usable ? low : null, kcal_high: usable ? high : null,
    energy_source: bmr ? 'BMR estimado por balanza × factor de actividad heurístico; no es gasto energético medido'
      : '33 kcal/kg/día, intervalo 28–38; regla de aproximación sin BMR reciente ni actividad cotidiana medida',
    activity_factor: bmr ? factor : null,
    prep_carbs_g: plan.carbs_g !== null ? (plan.carbs_g * prep) / 100 : null, prep_fat_g: (plan.fat_g * prep) / 100 }
}
/** Explicación reproducible de los objetivos calculados para mostrarlos bajo demanda. */
export function nutritionEquations(t: NonNullable<ReturnType<typeof automaticTargets>>): string[] {
  const f = (v: number, d = 2) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: d }).format(v)
  const phase = PHASES[t.phase], adjustment = ({ bulk: 200, maintain: 0, cut: -300 } as const)[t.phase]
  const out = [
    `Peso de referencia: ${f(t.weight_kg)} kg. Se usa la media de 7 días si hay al menos 3 pesajes; en caso contrario, el último peso disponible.`,
    t.bmr
      ? `Mantenimiento estimado = BMR de báscula (${f(t.bmr.value, 0)} kcal) × factor de actividad (${f(t.activity_factor ?? 1.45, 2)}) = ${f(t.bmr.value * (t.activity_factor ?? 1.45), 0)} kcal.`
      : `Mantenimiento estimado = peso × 33 kcal/kg = ${f(t.weight_kg)} × 33 = ${f(t.weight_kg * 33, 0)} kcal.`,
    t.bmr
      ? `Intervalo energético previo: mantenimiento × 0,82 a 1,18. El BMR se acepta solo si tiene 45 días o menos.`
      : `Intervalo energético previo: peso × 28 a 38 kcal/kg, al no existir BMR reciente.`,
    t.kcal_low !== null && t.kcal_high !== null
      ? `Intervalo energético después del ajuste de etapa: ${f(t.kcal_low, 0)}–${f(t.kcal_high, 0)} kcal/día.`
      : 'No se muestra un intervalo calórico porque la estimación no superó los criterios mínimos de uso.',
    `Ajuste por etapa: ${phase.name} = ${adjustment > 0 ? '+' : ''}${adjustment} kcal/día.`,
    t.kcal_goal !== null
      ? `Objetivo energético = redondear((mantenimiento + ajuste) / 25) × 25 = ${f(t.kcal_goal, 0)} kcal/día.`
      : `No se fija un objetivo calórico: los datos disponibles no permiten validar un intervalo energético suficiente.`,
    `Proteína = peso × ${f(phase.target, 2)} g/kg = ${f(t.protein_g)} g/día (rango ${f(phase.low, 2)}–${f(phase.high, 2)} g/kg).`,
    `Grasa = peso × 0,8 g/kg = ${f(t.fat_g)} g/día (rango orientativo 0,6–1,0 g/kg).`,
    t.carbs_g !== null
      ? `Carbohidratos = (kcal − 4 × proteína − 9 × grasa) / 4 = ${f(t.carbs_g)} g/día.`
      : 'Carbohidratos: no se calculan mientras no exista un objetivo energético utilizable.',
    `Distribución energética: proteína 4 kcal/g, carbohidratos 4 kcal/g y grasa 9 kcal/g.`,
    t.training.reliable
      ? `Factor de actividad = mínimo(1,65; 1,35 + 0,05 × sesiones/semana) = ${f(t.activity_factor ?? 1.45, 2)}. Se considera fiable con al menos 4 sesiones en 28 días.`
      : `Factor de actividad por defecto = 1,45 (menos de 4 sesiones en 28 días). Es una aproximación, no mide pasos, trabajo ni actividad cotidiana.`,
    t.carbs_min_g !== null && t.carbs_max_g !== null
      ? `Rango de carbohidratos = (kcal baja − 4 × proteína máxima − 9 × grasa máxima)/4 a (kcal alta − 4 × proteína mínima − 9 × grasa mínima)/4 = ${f(t.carbs_min_g)}–${f(t.carbs_max_g)} g/día.`
      : 'No se calcula un rango de carbohidratos sin intervalo energético utilizable.',
    `Preparación de comidas: ${f(t.prep_pct, 0)} % de la proteína (${f(t.prep_protein_g)} g) y carbohidratos (${f(t.prep_carbs_g ?? 0)} g) objetivo; el resto queda para otras comidas. Grasa para meal prep: ${f(t.prep_fat_g)} g.`,
    'Son estimaciones y rangos de planificación, no mediciones de gasto energético ni una prescripción clínica.'
  ]
  return out
}
