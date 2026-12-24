/** Informes por escala y paquete de datos para el análisis con IA. */
import { assessPeriods } from './asesor'
import { addDays, diff, monday, today, weekday, type ISO } from './fechas'
import { casefold, cmp, fixed, mean, median, round, sum } from './py'
import { periods, workoutFor, type Period } from './rutina'
import { e1rm } from './series'
import * as st from './storage'
import { weeklyMuscleVolume, type Entry } from './volumen'

export const SCALES = { '7 días': 7, '30 días': 30, '90 días': 90, '365 días': 365, 'Todo el historial': null } as const
export type Scale = keyof typeof SCALES
type SetRow = [id: number, date: ISO, name: string, group: string, w: number, r: number]
type Body = [ISO, number | null, number | null]
type Meas = [ISO, string, number]

const inside = (d: ISO, a: ISO | null, b: ISO) => (a === null || d >= a) && d <= b
export const allSets = () => st.query(`SELECT s.id,s.date,e.name,COALESCE(c.name,'Sin categoría'),s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex
  LEFT JOIN cats c ON c.id=e.cat ORDER BY s.date,s.id`) as SetRow[]
const allBody = () => st.query('SELECT date,w,fat FROM body ORDER BY date') as Body[]
const allMeas = () => st.query('SELECT date,site,v FROM meas ORDER BY date,site') as Meas[]

export function analysisAnchor(): ISO {
  const [[a], [b]] = [st.query('SELECT MAX(s.date) FROM sets s JOIN exs e ON e.id=s.ex')[0], st.query('SELECT MAX(date) FROM body')[0]]
  return [today(), a, b].filter(Boolean).reduce((x, y) => (x > y ? x : y))
}
function push<K, V>(m: Map<K, V[]>, k: K, v: V) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]) }
const fmt = (n: number | null, d = 1) => (n !== null && Number.isFinite(n) ? fixed(n, d) : '—')

function slopePerWeek(rows: [ISO, number][]): number | null {
  if (rows.length < 3) return null
  const xs = rows.map(r => diff(r[0], rows[0][0]) / 7), ys = rows.map(r => r[1]), ax = mean(xs), ay = mean(ys)
  const den = sum(xs.map(x => (x - ax) ** 2))
  return den ? sum(xs.map((x, i) => (x - ax) * (ys[i] - ay))) / den : null
}

export function report(scale: Scale = '90 días', end: ISO = today()) {
  const days = SCALES[scale], start = days ? addDays(end, 1 - days) : null
  const sets = allSets().filter(r => inside(r[1], start, end))
  const weights = allBody().filter(r => inside(r[0], start, end))
  const measures = allMeas().filter(r => inside(r[0], start, end))
  const byDay = new Set<ISO>(), byEx = new Map<string, [ISO, number, number, string][]>(), byWeek = new Map<ISO, Entry[]>()
  for (const [, day, name, group, kg, reps] of sets) {
    byDay.add(day)
    push(byEx, name, [day, kg, Math.trunc(reps), group])
    push(byWeek, monday(day), [day, name, group, 1])
  }
  const groups = [...weeklyMuscleVolume(sets.map(r => [r[1], r[2], r[3], 1] as Entry))].map(([grupo, v]) =>
    ({ grupo, directas: v.direct, indirectas: v.indirect, equivalentes: v.total, dias_estimulados: v.freq })).sort((a, b) => b.equivalentes - a.equivalentes)
  const exercises = [...byEx].map(([ejercicio, s]) => {
    const best = new Map<ISO, number>()
    for (const [d, w, r] of s) best.set(d, Math.max(best.get(d) ?? -Infinity, e1rm(w, r)))
    const vals = [...best].sort((a, b) => cmp(a[0], b[0])).map(x => x[1]), n = Math.min(3, vals.length)
    const initial = mean(vals.slice(0, n)), recent = mean(vals.slice(-n))
    return { ejercicio, grupo: s[0][3], series: s.length, sesiones: best.size, peso_maximo: Math.max(...s.map(x => x[1])), reps_maximas: Math.max(...s.map(x => x[2])),
      e1rm_inicial: round(initial, 2), e1rm_final: round(recent, 2), delta_1rm: best.size >= 2 ? round(recent - initial, 2) : null,
      carga_externa_kg_reps: round(sum(s.map(x => x[1] * x[2])), 1) }
  }).sort((a, b) => b.series - a.series)
  const weekly = [...byWeek].sort((a, b) => cmp(a[0], b[0])).map(([semana, rows]) => ({ semana, series: rows.length, sesiones: new Set(rows.map(r => r[0])).size,
    volumen_fraccional: sum([...weeklyMuscleVolume(rows).values()].map(v => v.total)) }))
  const w = weights.filter(r => r[1] !== null).map(r => [r[0], r[1]] as [ISO, number])
  const fat = weights.filter(r => r[2] !== null && r[2] > 0).map(r => [r[0], r[2]] as [ISO, number])
  const sites = new Map<string, number[]>()
  for (const [, s, v] of measures) push(sites, s, v)
  const measurements = [...sites].sort((a, b) => cmp(a[0], b[0])).map(([medida, v]) => ({ medida, n: v.length, primera: v[0], ultima: v[v.length - 1],
    delta: v.length >= 2 ? round(v[v.length - 1] - v[0], 2) : null }))
  const n = sets.length, first = <T,>(a: [ISO, T][]) => (a.length ? a[0][1] : null), last = <T,>(a: [ISO, T][]) => (a.length ? a[a.length - 1][1] : null)
  const metrics = { fuente: 'Historial completo', escala: scale, desde: start ?? 'inicio', hasta: end, series: n, dias_entrenados: byDay.size,
    ejercicios_distintos: byEx.size, semanas_con_sesiones: byWeek.size, kg_x_reps_carga_externa: round(sum(sets.map(r => r[4] * Math.trunc(r[5]))), 1),
    sesiones_por_semana_observada: byWeek.size ? round(byDay.size / byWeek.size, 2) : null, series_por_sesion: byDay.size ? round(n / byDay.size, 2) : null,
    pesajes: w.length, peso_inicial: first(w), peso_final: last(w), delta_peso: w.length > 1 ? round(last(w)! - first(w)!, 2) : null,
    tendencia_peso_kg_semana: slopePerWeek(w), grasa_inicial: first(fat), grasa_final: last(fat), tendencia_grasa_pct_semana: slopePerWeek(fat),
    medidas_registradas: measures.length, planes_guardados: periods().length }
  return { metrics, groups, exercises, weekly, measurements, raw_sets: sets, raw_body: weights, raw_measures: measures }
}
export type Report = ReturnType<typeof report>

/** Resumen en texto del informe (para leer o compartir sin IA). */
export function reportText({ metrics: m, groups, exercises, measurements }: Report): string {
  return [`ANÁLISIS · ${m.escala.toUpperCase()} · ${m.fuente}`,
    `Ventana: ${m.desde} — ${m.hasta} | series: ${m.series} | sesiones: ${m.dias_entrenados} | semanas con sesiones: ${m.semanas_con_sesiones}`,
    '', 'ENTRENAMIENTO', `Series por sesión: ${fmt(m.series_por_sesion)} · Sesiones/semana observada: ${fmt(m.sesiones_por_semana_observada)}`,
    `Trabajo registrado (carga externa × repeticiones): ${fmt(m.kg_x_reps_carga_externa, 0)} kg·rep`,
    'Las series indirectas cuentan ×0,5. Las series físicas registradas no se duplican.',
    '', 'COMPOSICIÓN CORPORAL', `Peso: ${fmt(m.peso_inicial)} → ${fmt(m.peso_final)} kg | Δ ${fmt(m.delta_peso)} kg`,
    `Tendencia lineal: ${fmt(m.tendencia_peso_kg_semana, 3)} kg/semana`, `Grasa registrada: ${fmt(m.grasa_inicial)} → ${fmt(m.grasa_final)} %`,
    '', 'VOLUMEN POR MÚSCULO (ventana seleccionada)',
    ...groups.map(i => `${i.grupo}: ${i.directas} directas + 0,5×${i.indirectas} indirectas = ${fmt(i.equivalentes)} equivalentes`),
    '', 'PROGRESO DE FUERZA: ÚLTIMAS VS PRIMERAS SESIONES OBSERVADAS',
    ...[...exercises].sort((a, b) => Math.abs(b.delta_1rm ?? 0) - Math.abs(a.delta_1rm ?? 0)).slice(0, 25)
      .map(e => `${e.ejercicio}: ${e.sesiones} sesiones | e1RM ${fmt(e.e1rm_inicial)} → ${fmt(e.e1rm_final)} kg | Δ ${fmt(e.delta_1rm)} kg`),
    '', 'MEDIDAS ANTROPOMÉTRICAS', ...measurements.map(e => `${e.medida}: ${fmt(e.primera)} → ${fmt(e.ultima)} cm (Δ ${fmt(e.delta, 2)} cm)`)].join('\n')
}

// ── Paquete para la IA ──────────────────────────────────────────────────────

const subset = <T,>(a: T[], n: number): [T[], number] => (a.length <= n ? [a, 0] : [a.slice(-n), a.length - n])
function sampleHistory<T>(a: T[], limit: number): [T[], number] {
  const n = a.length
  if (n <= limit) return [a, 0]
  const tail = Math.min(50, Math.floor(limit / 4)), spread = limit - tail, idx = new Set<number>()
  for (let i = 0; i < spread; i++) idx.add(round((i * (n - 1)) / (spread - 1)))
  for (let i = n - tail; i < n; i++) idx.add(i)
  return [[...idx].sort((x, y) => x - y).map(i => a[i]), n - idx.size]
}

function temporalSummary(sets: SetRow[], body: Body[]) {
  type B = { series: number; days: Set<ISO>; load: number; w: number[]; f: number[] }
  const out = { mes: new Map<string, B>(), trimestre: new Map<string, B>(), año: new Map<string, B>() }
  const recs = (d: ISO) => ([['mes', d.slice(0, 7)], ['trimestre', `${Number(d.slice(0, 4))}-T${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`], ['año', String(Number(d.slice(0, 4)))]] as const)
    .map(([k, name]) => { if (!out[k].has(name)) out[k].set(name, { series: 0, days: new Set(), load: 0, w: [], f: [] }); return out[k].get(name)! })
  for (const [, d, , , w, r] of sets) for (const b of recs(d)) { b.series++; b.days.add(d); b.load += w * Math.trunc(r) }
  for (const [d, w, f] of body) for (const b of recs(d)) { if (w !== null) b.w.push(w); if (f !== null && f > 0) b.f.push(f) }
  const avg = (v: number[]) => (v.length ? round(sum(v) / v.length, 2) : null), delta = (v: number[]) => (v.length >= 2 ? round(v[v.length - 1] - v[0], 2) : null)
  return Object.fromEntries(Object.entries(out).map(([k, m]) => [k, [...m].sort((a, b) => cmp(a[0], b[0])).map(([periodo, b]) => ({ periodo, series: b.series, sesiones: b.days.size,
    carga_externa_kg_reps: round(b.load, 1), pesajes: b.w.length, peso_medio_kg: avg(b.w), delta_peso_kg: delta(b.w), grasa_media_pct: avg(b.f), delta_grasa_pp: delta(b.f) }))]))
}

function planPeriods(sets: SetRow[], ps: Period[]) {
  return ps.map(p => {
    const rows = sets.filter(r => r[1] >= p.start && (p.end === null || r[1] <= p.end)), days = [...new Set(rows.map(r => r[1]))].sort(cmp)
    return { plan: p.name, inicio_programado: p.start, fin_programado: p.end, series_registradas: rows.length, sesiones_registradas: days.length,
      primera_sesion: days[0] ?? null, ultima_sesion: days[days.length - 1] ?? null,
      observacion: days.length ? 'Sesiones observadas; no equivalen a adherencia sin semanas completas.' : 'No hay sesiones en este período de la fuente consultada.' }
  })
}

const BODYWEIGHT = ['dominada', 'flexi', 'fondo', 'pull-up', 'push-up']
/** ejercicio → fecha → mejor e1RM externo (1–12 repeticiones, sin autocargas). */
function externalBest(sets: SetRow[]) {
  const out = new Map<string, Map<ISO, number>>()
  for (const [, d, name, , w, r0] of sets) {
    const r = Math.trunc(r0)
    if (r < 1 || r > 12 || w <= 0 || BODYWEIGHT.some(x => casefold(name).includes(x))) continue
    if (!out.has(name)) out.set(name, new Map())
    const m = out.get(name)!
    m.set(d, Math.max(m.get(d) ?? 0, r === 1 ? w : w * (1 + r / 30)))
  }
  return out
}
function medianWindow(sets: SetRow[], anchor: ISO, days = 28) {
  const cs = addDays(anchor, 1 - days), ps = addDays(cs, -days)
  return [...externalBest(sets)].flatMap(([ejercicio, m]) => {
    const cur = [...m].filter(([d]) => cs <= d && d <= anchor).map(x => x[1]), prev = [...m].filter(([d]) => ps <= d && d < cs).map(x => x[1])
    if (!cur.length && !prev.length) return []
    const e: Record<string, unknown> = { ejercicio, sesiones_ventana_actual: cur.length, sesiones_ventana_previa: prev.length, e1rm_externo_no_incluye_peso_corporal: true,
      metodo: 'mediana del mejor e1RM por sesión, solo cargas >0 y 1–12 reps' }
    if (cur.length >= 3 && prev.length >= 3) {
      const a = median(prev), b = median(cur)
      Object.assign(e, { delta_mediana_kg: round(b - a, 2), delta_relativo_pct: a ? round(((b - a) / a) * 100, 2) : null, mad_previa_kg: round(median(prev.map(v => Math.abs(v - a))), 2),
        mad_actual_kg: round(median(cur.map(v => Math.abs(v - b))), 2), interpretacion: 'Comparación descriptiva; no prueba fatiga ni meseta.' })
    } else e.interpretacion = 'Muestra insuficiente para comparación entre ventanas.'
    return [e]
  }).sort((a, b) => (b.sesiones_ventana_actual as number) - (a.sesiones_ventana_actual as number)).slice(0, 30)
}
function annualDynamics(sets: SetRow[], max = 40) {
  return [...externalBest(sets)].map(([ejercicio, m]) => {
    const years = new Map<string, number[]>()
    for (const [d, v] of [...m].sort((a, b) => cmp(a[0], b[0]))) push(years, d.slice(0, 4), v)
    return { n: m.size, ejercicio, años: [...years].map(([año, p]) => ({ año, sesiones_comparables: p.length, ...(p.length >= 3
      ? { mediana_e1rm_externo_kg: round(median(p), 2), mediana_primeras_tres_kg: round(median(p.slice(0, 3)), 2), mediana_ultimas_tres_kg: round(median(p.slice(-3)), 2) }
      : { interpretacion: 'Menos de 3 sesiones; comparación no evaluable.' }) })) }
  }).sort((a, b) => b.n - a.n || cmp(a.ejercicio, b.ejercicio)).slice(0, max).map(({ ejercicio, años }) => ({ ejercicio, años }))
}

const MAX_CHARS = 160_000
export function buildDataset(scale: Scale = 'Todo el historial', end: ISO = analysisAnchor(), detail: 'profundo' | 'rapido' = 'profundo') {
  const reports = Object.fromEntries((Object.keys(SCALES) as Scale[]).map(s => [s, report(s, end)])) as Record<Scale, Report>
  const sel = reports[scale], sets = sel.raw_sets
  const [rows, omittedSets] = subset(sets, detail === 'profundo' ? 2600 : 600)
  const [weights, omittedW] = sampleHistory(sel.raw_body, 200), [meas, omittedM] = subset(sel.raw_measures, 260)
  const escalas = Object.fromEntries(Object.entries(reports).map(([k, r]) => [k, { metricas: r.metrics, grupos: r.groups, ejercicios: r.exercises.slice(0, 100),
    resumen_por_semana: r.weekly.slice(-110), medidas: r.measurements, ejercicios_omitidos: Math.max(0, r.exercises.length - 100), semanas_omitidas: Math.max(0, r.weekly.length - 110) }]))
  const sessions = [...new Set(sets.map(r => r[1]))].sort(cmp)
  let shown = sessions
  if (sessions.length > 80) {
    const stride = Math.max(1, Math.floor((sessions.length - 1) / 19))
    shown = [...new Set([...sessions.slice(0, 12), ...sessions.filter((_, i) => i % stride === 0), ...sessions.slice(-12)])].sort(cmp)
  }
  const names = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
  const calendario = shown.map(d => ({ fecha: d, dia_semana: names[weekday(d)], plan_programado: workoutFor(d)?.name ?? null, sesion_registrada: true }))
  const ps = periods(), all = [...new Set([...sessions, ...sel.raw_body.map(r => r[0])])].sort(cmp), lastDate = all[all.length - 1]
  const weeks = all.length ? diff(monday(lastDate), monday(all[0])) / 7 + 1 : 0
  const per = (v: number) => (weeks ? round(v / weeks, 2) : null)
  const data = {
    origen: 'Historial de FitLog',
    cobertura_observada: { primera_fecha: all[0] ?? null, ultima_fecha: lastDate ?? null, fecha_consulta_local: today(), fecha_final_automatica: end,
      sesiones_con_dia_auditado: sessions.length, dias_mostrados_en_calendario_auditable: calendario.length },
    series_temporales: temporalSummary(sets, sel.raw_body),
    resumen_por_plan: planPeriods(sets, ps),
    comparaciones_interpretativas: { datos_historicos_unificados: true, planes_distintos_guardados: ps.length, comparacion_entre_planes_evaluable: ps.length >= 2,
      periodo_observado_semanas_calendario_con_parciales: weeks,
      normalizacion: 'Semanas calendario desde primer hasta último registro; extremos parciales cuando corresponda.',
      series_musculares_por_semana_calendario_aproximadas: sel.groups.map(r => ({ grupo: r.grupo, series_directas_semana_calendario: per(r.directas),
        series_indirectas_equivalentes_semana_calendario: per(0.5 * r.indirectas), series_equivalentes_semana_calendario: per(r.equivalentes) })),
      variacion_robusta_e1rm_28_dias: medianWindow(sets, sessions[sessions.length - 1] ?? end),
      progresion_por_ejercicio_por_año: annualDynamics(sets),
      interpretacion_e1rm: 'Estimación comparativa por Epley; valores de autocarga no se comparan solo mediante lastre externo.' },
    metodologia: { volumen_equivalente: 'Directas + 0,5 × indirectas por grupo; no es total de series físicas',
      volumen_referencia: 'Los rangos son orientativos; frecuentemente proceden de estudios de series directas',
      e1rm: 'Epley: kg × (1 + repeticiones / 30) para r > 1; r = 1 equivale a kg',
      autocargas: 'La resistencia total en autocargas combina masa corporal movilizada y lastre externo' },
    fuente: 'Historial completo', fecha_corte: end, escala_principal: scale, escalas_calculadas_automaticamente: Object.keys(SCALES), ponderacion_indirecta: 0.5,
    calendario_auditable: calendario,
    regla_comparaciones_temporales: 'Si hay una sola observación, no calcular cambio a partir de dos puntos inexistentes.',
    escalas, planes_guardados: ps, asesor_hipertrofia: assessPeriods(ps, end),
    series_individuales: rows.map(([, fecha, ejercicio, grupo, kg_externos, reps]) => ({ fecha, ejercicio, grupo, kg_externos, reps })),
    peso_y_grasa: weights.map(([fecha, kg, grasa_pct]) => ({ fecha, kg, grasa_pct })),
    medidas_registradas: meas.map(([fecha, sitio, cm]) => ({ fecha, sitio, cm })),
    filas_omitidas_por_limite: { series_ventana: omittedSets, peso_y_grasa_ventana: omittedW, medidas_ventana: omittedM },
    privacidad: 'No se incluyen fotografías ni identificadores personales.',
  }
  while (JSON.stringify(data).length > MAX_CHARS && data.series_individuales.length) {
    const before = data.series_individuales.length
    data.series_individuales = data.series_individuales.slice(Math.floor(before / 2))
    data.filas_omitidas_por_limite.series_ventana += before - data.series_individuales.length
  }
  if (JSON.stringify(data).length > MAX_CHARS) throw new Error('El resumen aún supera el tamaño permitido; reduce la escala.')
  return data
}

const REQUEST = 'Actúa como asesor experto para MAXIMIZAR HIPERTROFIA: evalúa todos los protocolos por período, su dosis y distribución por músculo, ejercicios, progresión y relación con la evolución. Interpreta EXHAUSTIVAMENTE el historial como válido y formula mejoras realizables basadas en los estudios suministrados, citados solo al final del informe bajo «Referencias», con comparación actual→propuesto y seguimiento. Dedica varios párrafos analíticos a cada sección con datos suficientes; interpreta la evolución por ejercicios, músculos, períodos, dosis y respuesta, sin limitarte a un resumen ejecutivo. No audites ni cuestiones los datos, no repitas información, no sustituyas el análisis por una descripción de valores. No modifiques planes.'
export const aiPrompt = (data: unknown, question = '', prior = '') =>
  `CONTEXTO ESTRUCTURADO FITLOG (JSON):\n${JSON.stringify(data)}\n\nSOLICITUD DEL USUARIO:\n${question.trim() || REQUEST}` +
  (prior ? `\n\nINFORME ANTERIOR (para una pregunta de seguimiento):\n${prior.slice(-5000)}` : '')
