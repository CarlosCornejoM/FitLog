/** El port debe devolver lo mismo que las funciones Python originales (tests/golden, scripts/golden.py). */
import { beforeAll, describe, expect, it } from 'vitest'
import * as an from '../src/core/analitica'
import { assessPeriods } from '../src/core/asesor'
import * as cu from '../src/core/cuerpo'
import { addDays, type ISO } from '../src/core/fechas'
import * as fu from '../src/core/fuerza'
import * as inf from '../src/core/informe'
import { standardName } from '../src/core/nombres'
import * as nu from '../src/core/nutricion'
import * as py from '../src/core/py'
import * as ru from '../src/core/rutina'
import * as se from '../src/core/series'
import * as st from '../src/core/storage'
import { attempt, differences, fixture, G } from './ayuda'

const same = (want: any, got: any, tol?: number) => expect(differences(want, got, '', [], tol)).toEqual([])
beforeAll(fixture)

describe('números', () => {
  it('redondeo y formato', () => same(G.num, G.num.map(([v]: number[]) => [v, py.round(v, 2), py.round(v, 1), py.round(v), py.fixed(v, 2), py.fixed(v, 0), py.g(v),
    py.roundSignificant(v, 2), py.roundDecimalPlaces(v, 2), py.formatDecimalPlaces(v, 2), py.formatSignificant(v, 2)]), 0))
  it('1RM', () => same(G.e1rm, G.e1rm.map(([w, r]: number[]) => [w, r, se.e1rm(w, r)]), 0))
})

describe('rutina y series', () => {
  it('inicio, grupos y catálogo visible', () => {
    expect(ru.protocolStart()).toBe(G.start)
    expect(ru.state.categoryOrder).toEqual(G.category_order)
    same(G.visible, ru.visibleExercises())
  })
  it('calendario', () => same(G.calendar, G.calendar.map(([d]: [ISO]) => [d, ru.workoutKey(d), ru.workoutFor(d)?.name ?? null])))
  it('volumen semanal', () => same(G.weeks, G.weeks.map(([m]: [ISO]) => [m, an.weekCompare(m)])))
  it('gráficos por ejercicio (11 métricas)', () => same(G.charts, Object.fromEntries(Object.keys(G.charts).map(id => { const c = se.chartSeries(Number(id)); return [id, [c.dates, c.metrics]] }))))
  it('progresión', () => same(G.suggest, G.suggest.map(([d, id]: [ISO, number]) => [d, id, se.suggest(id, d, ru.workoutFor(d))])))
  it('última serie', () => same(G.last, G.last.map(([d, id]: [ISO, number]) => [d, id, ru.lastSet(id, d)])))
  it('estado y rangos', () => {
    same(G.status, G.status.map(([a, b]: number[]) => [a, b, se.status(a, b)]))
    same(G.ranges, G.ranges.map(([r]: string[]) => [r, se.parseRange(r)]))
  })
  it('nombres normalizados', () => same(G.standard_name, G.standard_name.map(([n]: string[]) => [n, standardName(n)])))
  it('exportación CSV', () => {
    same(G.export_training.split(/\r?\n/), se.exportTraining().split('\r\n').map(numbers))
    same(G.export_body.split(/\r?\n/), se.exportBody().split('\r\n').map(numbers))
    expect(se.parseCSV(se.exportTraining())).toHaveLength(st.query('SELECT COUNT(*) FROM sets')[0][0] + 1)
  })
})
// Python escribe los REAL enteros como «80.0»; el valor es el mismo.
const TRAIN = G.export_training.startsWith('Date')
function numbers(line: string, i: number) {
  if (!TRAIN || i === 0 || !line) return line
  const cells = line.split(','), real = cells.length === 7 ? [1, 2, 3, 4, 5, 6] : [cells.length - 2]
  return cells.map((c, j) => (real.includes(j) && /^-?\d+$/.test(c) ? c + '.0' : c)).join(',')
}

describe('cuerpo', () => {
  it('estadísticas de báscula', () => { const rows = cu.bodyRows(); same(G.scale_stats, G.scale_stats.map(([d, h]: [ISO, number]) => [d, h, cu.scaleStats(rows, d, h)])) })
  it('ecuaciones de grasa', () => same(G.bodyfat, G.bodyfat.map(([m]: [any]) => [m, attempt(() => cu.estimateBf(m))])))
  it('potencial muscular', () => same(G.butt, G.butt.map(([h, w, a]: number[]) => [h, w, a, cu.buttPotential(h, w, a)])))
  it('texto de períodos', () => same(G.body_periods, G.body_periods.map(([t]: string[]) => [t, attempt(() => an.parseBodyPeriods(t))])))
  it('nutrición automática', () => same(G.nutrition.map(([d, r]: any) => [d, r && (({ target_kind: _, ...x }) => x)(r)]), G.nutrition.map(([d]: [ISO]) => [d, nu.automaticTargets(d)])))
  it('objetivos de macros', () => same(G.targets, G.targets.map(([w, p, k, z]: any[]) => [w, p, k, z, attempt(() => nu.targets(w, p, k, z))])))
})

describe('fuerza', () => {
  it('emparejamiento y nombres en inglés', () => same(G.strength.map((r: any[]) => r.slice(0, 3)), G.strength.map(([n]: string[]) => [n, fu.exerciseStandard(n), fu.englishName(n)])))
  it('umbrales', () => same(G.thresholds, G.thresholds.map(([s, w]: [string, number]) => [s, w, fu.thresholds(s, w)])))
  it('niveles', () => same(G.levels, G.levels.map(([v]: number[]) => [v, fu.levelFor(v, [40, 60, 85, 110, 140])])))
  it('búsqueda de técnica', () => {
    const bad = G.strength.filter(([n, , , en]: string[]) => new URL(fu.videoFor(-1, n).url).searchParams.get('search_query') !== `Jeff Nippard ${en} exercise form`)
    expect(bad.slice(0, 5)).toEqual([])
  })
})

describe('informes e IA', () => {
  it('cinco escalas', () => {
    for (const s of Object.keys(inf.SCALES) as inf.Scale[]) {
      const { raw_sets: _a, raw_body: _b, raw_measures: _c, ...r } = inf.report(s, '2026-10-15')
      const { notes, ...want } = G.reports[s]
      same(want, r)
      expect(notes.startsWith(inf.reportText(inf.report(s, '2026-10-15')))).toBe(true)
    }
  })
  it('asesor', () => same(G.coach, assessPeriods(ru.periods(), '2026-07-01')))
  it('paquete de datos', () => {
    for (const [scale, end, detail, want] of G.datasets) {
      const got: any = inf.buildDataset(scale, end ?? undefined, detail)
      // El recorte final depende de la longitud del texto («80.0» frente a «80»): se compara la parte común.
      const n = Math.min(want.series_individuales.length, got.series_individuales.length)
      expect(got.series_individuales.length).toBeGreaterThanOrEqual(want.series_individuales.length)
      same(want.series_individuales.slice(want.series_individuales.length - n), got.series_individuales.slice(got.series_individuales.length - n))
      const strip = (d: any) => ({ ...d, series_individuales: 0, filas_omitidas_por_limite: { ...d.filas_omitidas_por_limite, series_ventana: 0 } })
      same(strip(want), strip(got))
    }
  })
})

describe('composición corporal (modifica la base)', () => {
  it('todas las fuentes de % de grasa y bandas', () => {
    for (const v of G.body) {
      v.sql.forEach((s: string) => st.execute(s))
      const rows = cu.bodyRows()
      if (!v.metrics) continue
      const m = cu.bodyMetrics(rows)
      expect(differences(v.metrics, { source: m.source, series: Object.fromEntries(m.series) }), v.name).toEqual([])
      const bands = an.computeBodyPeriods(an.loadBodyPeriods(rows[0][0]), rows.map(r => r[0]), rows.map(r => r[1]))
      const every = <T,>(a: T[]) => a.filter((_, i) => i % 20 === 0)
      expect(differences(v.bands, bands.map(b => ({ ...b, low: every(b.low), high: every(b.high), target: every(b.target), rates: an.weeklyRates(b), text: an.weeklyRangeText(b) }))), v.name).toEqual([])
    }
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
  })
})
