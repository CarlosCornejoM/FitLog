/** Peso, composición corporal, medidas y estimaciones de grasa. */
import BENCH from './datos/benchmark.json'
import { addDays, diff, ord, pdate, type ISO } from './fechas'
import { fnum, g, interp, mean, roundDecimalPlaces } from './py'
import * as st from './storage'

export const SITES = ['Cuello', 'Hombros', 'Pecho', 'Brazo', 'Antebrazo', 'Cintura', 'Cadera', 'Muslo', 'Pantorrilla'] as const
export const SCALE_FIELDS = [
  ['bmi', 'IMC', 'IMC de la báscula', 'kg/m²', 100], ['visceral', 'Visceral', 'Grasa visceral (nivel)', '', 60],
  ['bmr', 'BMR kcal', 'Metabolismo basal (kcal)', 'kcal', 6000], ['tdee', 'TDEE kcal', 'Gasto energético total (kcal)', 'kcal', 12000]] as const
export const FAT_RANGE = [3, 60] as const
export const WEIGHT_METRIC = 'Peso corporal (kg)'
const LB = 0.45359237
const BUTT: Record<string, string> = { Cuello: 'neck', Pecho: 'chest', Brazo: 'biceps', Antebrazo: 'forearm', Muslo: 'thigh', Pantorrilla: 'calf' }
export type BodyRow = [date: ISO, w: number, fat: number | null]

export const bodyRows = () => st.query('SELECT date,w,fat FROM body ORDER BY date') as BodyRow[]
export const roundScale = (w: number) => roundDecimalPlaces(w, 2)

export function optionalNumber(text: unknown, lo: number, hi: number, label: string): number | null {
  if (!String(text ?? '').trim()) return null
  const v = fnum(text)
  if (!(lo <= v && v <= hi)) throw new Error(`${label}: escribe un valor entre ${g(lo)} y ${g(hi)}.`)
  return v
}

export function saveBody(date: ISO, f: Record<string, unknown>) {
  const w = optionalNumber(f.w, 20, 400, 'Peso')
  if (w === null) throw new Error('Escribe el peso corporal.')
  const fat = optionalNumber(f.fat, ...FAT_RANGE, 'Grasa')
  const extra = SCALE_FIELDS.map(([k, label, , , max]) => optionalNumber(f[k], k === 'bmi' ? 5 : 0, max, label))
  st.tx(() => {
    st.con.run('INSERT OR REPLACE INTO body(date,w,fat) VALUES(?,?,?)', [date, roundScale(w), fat])
    st.con.run('INSERT OR REPLACE INTO scale(date,bmi,visceral,bmr,tdee) VALUES(?,?,?,?,?)', [date, ...extra])
  })
}
export const deleteBody = (date: ISO) => st.tx(() => {
  st.con.run('DELETE FROM body WHERE date=?', [date])
  st.con.run('DELETE FROM scale WHERE date=?', [date])
})
export function scaleRow(date: ISO): Record<string, number | null> {
  const r = st.query('SELECT bmi,visceral,bmr,tdee FROM scale WHERE date=?', [date])[0] ?? []
  return Object.fromEntries(SCALE_FIELDS.map(([k], i) => [k, r[i] ?? null]))
}

export function saveMeasurements(date: ISO, values: Record<string, unknown>) {
  const parsed = Object.entries(values).map(([site, t]) => [site, optionalNumber(t, 1, 300, site)] as const)
  st.tx(() => {
    for (const [site, v] of parsed) {
      if (v === null) st.con.run('DELETE FROM meas WHERE date=? AND site=?', [date, site])
      else st.con.run('INSERT OR REPLACE INTO meas(date,site,v) VALUES(?,?,?)', [date, site, v])
    }
  })
}
export const measSeries = (site: string) => {
  const r = st.query('SELECT date,v FROM meas WHERE site=? ORDER BY date', [site])
  return { dates: r.map(x => x[0] as ISO), vals: r.map(x => x[1] as number) }
}
export const female = () => st.getSetting('strengthlevel_gender', 'male') === 'female'
export function kvFloat(key: string): number | null {
  try { const v = fnum(st.getSetting(key)); return v > 0 ? v : null } catch { return null }
}

export function scaleStats(rows: BodyRow[], asof: ISO, height: number | null) {
  const out = { current: null, bmi: null, avg7: null, n7: 0, delta: null, delta_pct: null, fat7: null } as
    { current: number | null; bmi: number | null; avg7: number | null; n7: number; delta: number | null; delta_pct: number | null; fat7: number | null }
  const pts = rows.filter(([d, w]) => w !== null && d <= asof)
  if (!pts.length) return out
  out.current = pts[pts.length - 1][1]
  if (height) out.bmi = out.current / (height / 100) ** 2
  const age = (d: ISO) => diff(asof, d)
  const cur = pts.filter(([d]) => age(d) <= 6), prev = pts.filter(([d]) => age(d) >= 7 && age(d) <= 13)
  const fats = cur.filter(p => p[2] !== null && p[2] > 0).map(p => p[2]!)
  if (cur.length) { out.avg7 = mean(cur.map(p => p[1])); out.n7 = cur.length }
  if (fats.length) out.fat7 = mean(fats)
  if (cur.length >= 3 && prev.length >= 3) {
    const m0 = mean(prev.map(p => p[1]))
    out.delta = out.avg7! - m0
    out.delta_pct = (out.delta / m0) * 100
  }
  return out
}

// ── Ecuaciones ──────────────────────────────────────────────────────────────

export function navyBf(h: number, waist: number, neck: number) {
  if (waist <= neck) throw new Error('la cintura debe ser mayor que el cuello.')
  return 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(h)) - 450
}
export const ymcaBf = (waist: number, kg: number) => ((-98.42 + 4.15 * (waist / 2.54) - 0.082 * (kg / LB)) / (kg / LB)) * 100
export const rfmBf = (h: number, waist: number) => 64 - (20 * h) / waist
export const taylorBf = (abd: number, kg: number) => -27.05 + 2.06 * (abd / 2.54) - 0.12 * (kg / LB)
export const taylorHipBf = (abd: number, hip: number, kg: number) => -41.39 + 1.89 * (abd / 2.54) + 0.74 * (hip / 2.54) - 0.17 * (kg / LB)
export const deurenbergBf = (age: number, kg: number, h: number) => 1.2 * (kg / (h / 100) ** 2) + 0.23 * age - 16.2

export const FAT_INPUTS = ['height', 'weight', 'waist', 'neck', 'hip', 'age'] as const
export type FatInputs = Partial<Record<(typeof FAT_INPUTS)[number], unknown>>
function cleanInputs(m: FatInputs) {
  return Object.fromEntries(FAT_INPUTS.map(k => {
    const raw = m[k]
    if (raw === null || raw === undefined || String(raw).trim() === '') return [k, null]
    const v = fnum(raw)
    if (!(v > 0)) throw new Error(`${k}: introduce un número positivo y finito.`)
    return [k, v]
  })) as Record<(typeof FAT_INPUTS)[number], number | null>
}
export function estimateBf(m: FatInputs): Record<string, number> {
  const { height: h, weight: w, waist, neck, hip, age } = cleanInputs(m)
  const r: Record<string, number> = {}
  if (h && waist && neck && waist > neck) r['US Navy'] = navyBf(h, waist, neck)
  if (waist && w) {
    r['YMCA'] = ymcaBf(waist, w)
    r['Taylor 2024 · abdomen+peso'] = taylorBf(waist, w)
    if (hip) r['Taylor 2024 · abdomen+cadera+peso'] = taylorHipBf(waist, hip, w)
  }
  if (h && waist) r['RFM'] = rfmBf(h, waist)
  if (age && age >= 16 && w && h) r['Deurenberg (adultos)'] = deurenbergBf(age, w, h)
  return r
}
/** Guarda todas las ecuaciones de la fecha con una elegida; no toca la lectura de la báscula. */
export function saveFatEstimates(date: ISO, inputs: FatInputs, selected: string) {
  pdate(date)
  const clean = cleanInputs(inputs), results = estimateBf(clean)
  if (!(results[selected] >= 3 && results[selected] <= 60)) throw new Error('La estimación seleccionada está fuera del intervalo admitido (3–60 %).')
  const json = JSON.stringify(Object.fromEntries(Object.entries(clean).sort()))
  st.tx(() => {
    st.con.run('DELETE FROM fat_estimates WHERE date=?', [date])
    for (const [m, v] of Object.entries(results))
      st.con.run('INSERT INTO fat_estimates(date,method,value_pct,selected,inputs_json) VALUES(?,?,?,?,?)', [date, m, v, m === selected ? 1 : 0, json])
  })
}
export const selectedEstimates = () => st.query('SELECT date,method,value_pct FROM fat_estimates WHERE selected=1 ORDER BY date') as [ISO, string, number][]

/** Potencial muscular natural (Casey Butt). */
export function buttPotential(h: number, wrist: number, ankle: number, bf = 10) {
  const H = h / 2.54, W = wrist / 2.54, A = ankle / 2.54
  const lbm = H ** 1.5 * (Math.sqrt(W) / 22.667 + Math.sqrt(A) / 17.0104) * (bf / 224 + 1) * LB
  const c: Record<string, number> = { chest: 1.6817 * W + 1.3759 * A + 0.3314 * H, biceps: 1.2033 * W + 0.1236 * H, forearm: 0.9626 * W + 0.0989 * H,
    neck: 1.1424 * W + 0.1236 * H, thigh: 1.3868 * A + 0.1805 * H, calf: 0.9298 * A + 0.121 * H }
  const warn: string[] = []
  if (!(H >= 60 && H <= 84)) warn.push('estatura fuera del rango de referencia del modelo (152–213 cm)')
  if (!(W >= 5.2 && W <= 10)) warn.push('muñeca fuera del rango de referencia (13,2–25,4 cm)')
  if (!(A >= 6.8 && A <= 12.3)) warn.push('tobillo fuera del rango de referencia (17,3–31,2 cm)')
  return { lbm, weight: lbm / (1 - bf / 100), circ: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v * 2.54])), warn }
}

// ── Series derivadas ────────────────────────────────────────────────────────

export interface Curve { label: string; dates: ISO[]; vals: number[]; mask: boolean[]; lower: number[] | null; upper: number[] | null; rmse: number | null }
export interface Series { dates: ISO[]; vals: number[]; meas: boolean[]; unit: string; dec: number; refs: [number, string][]; direct: boolean; eq: string | null; calc: Curve[]; base_label: string | null }

/** Todas las métricas graficables. NaN = sin dato válido en esa fecha. */
export function bodyMetrics(rows: BodyRow[]): { series: Map<string, Series>; source: string } {
  const h = kvFloat('height_cm'), wr = kvFloat('wrist_cm'), an = kvFloat('ankle_cm'), manual = kvFloat('manual_bf'), age = kvFloat('age')
  const dates = rows.map(r => r[0]), w = rows.map(r => r[1]), xs = dates.map(ord)
  const pot = h && wr && an && !female() ? buttPotential(h, wr, an) : null
  const site = (s: string) => { const m = measSeries(s); return { ...m, x: m.dates.map(ord) } }
  const waist = site('Cintura'), neck = site('Cuello'), hip = site('Cadera')
  const within = (x: number, v: number[]) => x >= v[0] && x <= v[v.length - 1]
  const clip = (v: number) => (v >= 3 && v <= 60 ? v : NaN)

  type Eq = { label: string; bf: number[]; mask: boolean[]; needs: string }
  const eqs: Eq[] = []
  const add = (label: string, needs: string, fn: (i: number) => number, mask: (x: number) => boolean) =>
    eqs.push({ label, needs, bf: xs.map((_, i) => clip(fn(i))), mask: xs.map(mask) })
  // Las ecuaciones con cinta y el potencial de Butt se validaron en hombres.
  if (waist.x.length && !female()) {
    const at = xs.map(x => interp(x, waist.x, waist.vals)), ok = xs.map(x => within(x, waist.x)), day = (x: number) => waist.x.includes(x)
    if (h && neck.x.length) {
      const nk = xs.map(x => interp(x, neck.x, neck.vals)), valid = xs.map((x, i) => at[i] > nk[i] && ok[i] && within(x, neck.x))
      eqs.push({ label: 'US Navy', needs: 'cintura, cuello y estatura', bf: xs.map((_, i) => (valid[i] ? clip(navyBf(h, at[i], nk[i])) : NaN)),
        mask: xs.map((x, i) => valid[i] && day(x) && neck.x.includes(x)) })
    }
    add('YMCA', 'cintura y peso', i => (ok[i] ? ymcaBf(at[i], w[i]) : NaN), day)
    add('Taylor 2024 · abdomen+peso', 'abdomen al ombligo y peso', i => (ok[i] ? taylorBf(at[i], w[i]) : NaN), day)
    if (h) add('RFM', 'cintura y estatura', i => (ok[i] ? rfmBf(h, at[i]) : NaN), day)
    if (hip.x.length) add('Taylor 2024 · abdomen+cadera+peso', 'abdomen, cadera y peso',
      i => (ok[i] && within(xs[i], hip.x) ? taylorHipBf(at[i], interp(xs[i], hip.x, hip.vals), w[i]) : NaN), x => day(x) && hip.x.includes(x))
  }
  if (age !== null && age >= 16 && h && !female()) add('Deurenberg (adultos)', 'peso, estatura y edad (edad fija de referencia)', i => deurenbergBf(age, w[i], h), () => true)

  const stored = selectedEstimates(), byMethod = new Map<string, Map<number, number>>()
  for (const [d, m, v] of stored) byMethod.set(m, (byMethod.get(m) ?? new Map()).set(ord(d), v))
  for (const [m, pts] of byMethod) eqs.push({ label: 'Guardada · ' + m, needs: 'mediciones originales conservadas por fecha', bf: xs.map(x => pts.get(x) ?? NaN), mask: xs.map(x => pts.has(x)) })

  let bf: number[] | null = null, source = '', kind = '', eq: string | null = null, meas = xs.map(() => false)
  const curve = (px: number[], py: number[]) => { bf = xs.map(x => (within(x, px) ? interp(x, px, py) : NaN)); meas = xs.map(x => px.includes(x)) }
  const fat = rows.filter(r => r[2] !== null && r[2] > 0)
  if (fat.length) {
    curve(fat.map(r => ord(r[0])), fat.map(r => r[2]!))
    kind = 'registered'; eq = 'Báscula BIA · % grasa'
    source = 'Báscula (bioimpedancia; no es DXA ni valor exacto)' + (fat.length > 1 ? ' · interpolado SOLO entre pesajes' : '')
  } else if (stored.length) {
    curve(stored.map(s => ord(s[0])), stored.map(s => s[2]))
    kind = 'estimated'; eq = 'Estimaciones con cinta fechadas'
    source = 'Estimaciones seleccionadas, con método y fecha guardados (interpolación entre fechas)'
  } else if (manual) {
    bf = xs.map(() => manual); kind = 'manual'; eq = '% grasa manual'
    source = '% grasa manual (constante; referencia antigua)'
  } else {
    const e = eqs.find(c => c.bf.some(Number.isFinite))
    if (e) { bf = e.bf; meas = e.mask; kind = 'equation'; eq = e.label; source = `Calculado · ${e.label} (${e.needs})` }
  }

  const S = new Map<string, Series>()
  const put = (name: string, ds: ISO[], vals: number[], unit: string, dec: number, extra: Partial<Series> = {}) =>
    S.set(name, { dates: ds, vals, unit, dec, meas: vals.map(() => true), refs: [], direct: true, eq: null, calc: [], base_label: null, ...extra })
  const curves = (fn: (b: number, i: number) => number): Curve[] => eqs.map(e => {
    const rmse = (BENCH as Record<string, { rmse: number }>)[e.label.replace(/^Guardada · /, '')]?.rmse ?? null
    const band = (s: number) => e.bf.map((b, i) => fn(b + s * rmse!, i))
    const a = rmse === null ? null : band(-1), b = rmse === null ? null : band(1)
    return { label: e.label, dates, vals: e.bf.map(fn), mask: e.mask, rmse, lower: a && a.map((v, i) => Math.min(v, b![i])), upper: a && a.map((v, i) => Math.max(v, b![i])) }
  })

  const refs: [number, string][] = []
  if (pot) refs.push([pot.weight, 'Peso máx. Butt (10 % grasa)'])
  if (h) refs.push([h - 100, 'Escenario orientativo: estatura − 100 (no límite fisiológico)'])
  put(WEIGHT_METRIC, dates, w, 'kg', 1, { refs })
  if (bf) {
    const b: number[] = bf
    const derived = kind === 'registered' ? `Derivado de ${eq} (BIA; no DXA)` : kind === 'manual' ? `Calculado · ${eq}` : null
    const label = kind === 'registered' ? 'Báscula BIA (estimación del dispositivo; interpolación entre pesajes)' : kind === 'manual' ? '% grasa manual (constante)' : null
    const der = (name: string, unit: string, fn: (x: number, i: number) => number, r: [number, string][] = []) =>
      put(name, dates, b.map(fn), unit, 1, { meas, direct: false, eq, base_label: derived, refs: r, calc: curves(fn) })
    put('% grasa', dates, b, '%', 1, { meas, direct: kind === 'registered', eq, calc: curves(x => x), base_label: label })
    der('Masa magra (kg)', 'kg', (x, i) => w[i] * (1 - x / 100), pot ? [[pot.lbm, 'Magra máx. Butt (10 % grasa)']] : [])
    der('Masa grasa (kg)', 'kg', (x, i) => (w[i] * x) / 100)
    if (h) {
      const hm = h / 100, ffmi = (x: number, i: number) => (w[i] * (1 - x / 100)) / hm ** 2
      der('FFMI', '', ffmi)
      der('FFMI normalizado', '', (x, i) => ffmi(x, i) + 6.3 * (1.8 - hm), [[25, '≈25 FFMI norm. (muestra Kouri 1995; no límite universal)']])
    }
  }
  if (h) put('IMC', dates, w.map(v => v / (h / 100) ** 2), '', 1)
  for (const s of SITES) {
    const m = measSeries(s)
    if (m.dates.length) put(`${s} (cm)`, m.dates, m.vals, 'cm', 1, { refs: pot && BUTT[s] ? [[pot.circ[BUTT[s]], `Máx. Butt (${s.toLowerCase()})`]] : [] })
  }
  for (const [k, , name, unit] of SCALE_FIELDS) {
    const r = st.query(`SELECT date,${k} FROM scale WHERE ${k} IS NOT NULL ORDER BY date`)
    if (r.length) put(name, r.map(x => x[0]), r.map(x => x[1]), unit, 1)
  }
  if (h && waist.dates.length) put('Cintura / estatura', waist.dates, waist.vals.map(v => v / h), '', 2, { refs: [[0.5, '0.50 · umbral de riesgo']] })
  return { series: S, source }
}

/** Cambios reales entre registros observados de cada período. */
export function periodDeltas(periods: { d0: ISO; d1: ISO }[], s: Series) {
  const obs = s.dates.map((d, i) => [d, s.vals[i]] as [ISO, number]).filter((_, i) => s.meas[i])
  return periods.flatMap((p, index) => {
    const inside = obs.filter(([d]) => p.d0 <= d && d <= p.d1)
    if (!inside.length) return []
    const near = obs.filter(([d]) => Math.abs(diff(d, p.d0)) <= 7)
    const first = near.length ? near.reduce((a, b) => (Math.abs(diff(b[0], p.d0)) < Math.abs(diff(a[0], p.d0)) ? b : a)) : inside[0]
    const last = inside[inside.length - 1]
    return last[0] > first[0] ? [{ index, date: last[0], from: first[1], to: last[1] }] : []
  })
}
export const cutoffFor = (dates: ISO[], days: number | null) => (days && dates.length ? addDays(dates.reduce((a, b) => (a > b ? a : b)), -days) : null)
