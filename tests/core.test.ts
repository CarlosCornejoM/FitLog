import { beforeEach, describe, expect, it } from 'vitest'
import initSqlJs from 'sql.js'
import * as storage from '../src/core/storage'
import { addDays, setToday } from '../src/core/fechas'
import { parseBodyPeriods, defaultBodyPeriods, computeBodyPeriods, weeklyRates, weeklyRangeText } from '../src/core/analitica'
import { bodyRows, saveBody, deleteBody, saveMeasurements, measSeries, estimateBf, buttPotential, scaleStats } from '../src/core/cuerpo'
import { targets, weightSnapshot, automaticPhase, automaticTargets, trainingSnapshot, bmrSnapshot } from '../src/core/nutricion'
import { applyRoutine, DEFAULT_PLAN } from '../src/core/rutina'
import { loadSimulation, clearSimulation, simulated } from '../src/core/simulacion'

const DAY = '2026-01-05'

beforeEach(async () => {
  const SQL = await initSqlJs()
  storage.open(SQL)
  setToday(DAY)
  storage.setSetting('protocol_start_date', DAY)
  applyRoutine(DEFAULT_PLAN)
})

describe('fechas y etapas corporales', () => {
  it('genera un plan ordenado y continuo con duraciones esperadas', () => {
    const p = defaultBodyPeriods(DAY)
    expect(p).toHaveLength(11)
    expect(p[0]).toEqual(['bulk', DAY, addDays(DAY, 280)])
    expect(p.every((x, i) => i === 0 || p[i - 1][2] === x[1])).toBe(true)
    expect(p[p.length - 1][2] > p[0][1]).toBe(true)
  })

  it('interpreta alias, espacios y comentarios', () => {
    expect(parseBodyPeriods('Volumen 2026-01-05 2026-02-02 # etapa\nDefinición 2026-02-02 2026-03-02'))
      .toEqual([['bulk', '2026-01-05', '2026-02-02'], ['cut', '2026-02-02', '2026-03-02']])
  })

  it.each([
    'bulk 2026-02-30 2026-03-01',
    'bulk 2026-02-01 2026-01-01',
    'bulk 2026-01-01 2026-02-01\ncut 2026-01-20 2026-03-01',
    'unknown 2026-01-01 2026-02-01',
    'bulk 2026-01-01',
  ])('rechaza etapas inválidas: %s', raw => {
    expect(() => parseBodyPeriods(raw)).toThrow()
  })

  it('ordena las etapas por inicio sin alterar los intervalos', () => {
    expect(parseBodyPeriods('cut 2026-02-01 2026-03-01\nbulk 2026-01-01 2026-02-01')[0][0]).toBe('bulk')
  })

  it('calcula bandas crecientes/decrecientes y ancla al peso medido', () => {
    const p = [['bulk', '2026-01-01', '2026-02-01']] as const
    const b = computeBodyPeriods(p as any, ['2025-12-30', '2026-01-01', '2026-01-31'], [70, 71, 73])[0]
    expect(b.sw).toBeCloseTo(70.5)
    expect(b.sw_meas).toBe(true)
    expect(b.low).toHaveLength(32)
    expect(b.high[31].every((v, i) => v >= b.low[31][i])).toBe(true)
  })

  it('expone tasas coherentes por fase', () => {
    expect(weeklyRates({ kind: 'bulk', sw: 70 }).every(([a, b]) => a > 0 && b > a)).toBe(true)
    expect(weeklyRates({ kind: 'cut', sw: 70 }).every(([a, b]) => a < 0 && b < 0 && b > a)).toBe(true)
    expect(weeklyRates({ kind: 'normo', sw: 70 })).toEqual([[0, 0], [0, 0], [0, 0]])
    expect(weeklyRangeText({ kind: 'normo', sw: 70 })).toContain('mantenimiento')
  })
})

describe('peso, medidas y composición corporal', () => {
  it('valida, redondea, actualiza y elimina pesajes sin duplicar fechas', () => {
    saveBody(DAY, { w: '70,126', fat: '15.5', bmr: '1650' })
    saveBody(DAY, { w: 71 })
    expect(bodyRows()).toHaveLength(1)
    expect(bodyRows()[0][1]).toBe(71)
    expect(bodyRows()[0][2]).toBeNull()
    expect(() => saveBody(DAY, { w: 19 })).toThrow()
    expect(() => saveBody(DAY, { w: 'abc' })).toThrow()
    deleteBody(DAY)
    expect(bodyRows()).toHaveLength(0)
  })

  it('guarda, reemplaza y elimina medidas por sitio y fecha', () => {
    saveMeasurements(DAY, { Cintura: 80, Pecho: 95 })
    saveMeasurements(DAY, { Cintura: 81, Pecho: '' })
    expect(measSeries('Cintura')).toEqual({ dates: [DAY], vals: [81] })
    expect(measSeries('Pecho').dates).toEqual([])
    expect(() => saveMeasurements(DAY, { Cintura: 0 })).toThrow()
  })

  it('estima grasa con métodos aplicables y rechaza datos inválidos', () => {
    const e = estimateBf({ height: 176, weight: 70, waist: 80, neck: 37, hip: 95, age: 25 })
    expect(e['US Navy']).toBeGreaterThan(0)
    expect(e['RFM']).toBeGreaterThan(0)
    expect(Number.isFinite(e['YMCA'])).toBe(true)
    expect(() => estimateBf({ height: -1 })).toThrow()
  })

  it('calcula potencial corporal finito y reporta rangos de referencia', () => {
    const p = buttPotential(176, 17.2, 22)
    expect(p.lbm).toBeGreaterThan(0)
    expect(p.weight).toBeGreaterThan(p.lbm)
    expect(Object.values(p.circ).every(Number.isFinite)).toBe(true)
    expect(buttPotential(100, 5, 5).warn.length).toBeGreaterThan(0)
  })

  it('calcula estadísticas de peso y evita datos futuros', () => {
    const rows = [
      ['2026-01-01', 70, 15], ['2026-01-02', 71, 15.1], ['2026-01-03', 69, 15.2],
      ['2026-01-08', 72, 15.3], ['2026-01-09', 72, 15.4], ['2026-01-10', 72, 15.5],
      ['2026-01-20', 99, 16],
    ] as any
    const s = scaleStats(rows, '2026-01-10', 176)
    expect(s.current).toBe(72)
    expect(s.n7).toBe(3)
    expect(s.bmi).toBeCloseTo(72 / 1.76 ** 2)
  })
})

describe('nutrición y snapshots', () => {
  it('calcula macros, distribución y carbohidratos', () => {
    const t = targets(70, 'bulk', 2500, 75)
    expect(t.protein_g).toBeGreaterThan(t.protein_min_g)
    expect(t.protein_g).toBeLessThan(t.protein_max_g)
    expect(t.fat_g).toBe(56)
    expect(t.carbs_g).toBeCloseTo((2500 - 4 * t.protein_g - 9 * 56) / 4)
    expect(t.prep_protein_g + t.other_meals_protein_g).toBeCloseTo(t.protein_g)
  })

  it('valida peso, fase, calorías y porcentaje de preparación', () => {
    for (const args of [[19, 'bulk'], [70, 'unknown'], [70, 'bulk', 400], [70, 'bulk', null, 101]] as any[])
      expect(() => targets(args[0], args[1] as any, args[2], args[3])).toThrow()
    expect(targets(70, 'cut').carbs_g).toBeNull()
  })

  it('selecciona fase automáticamente según la etapa guardada', () => {
    storage.setSetting('body_periods', 'cut 2026-01-01 2026-02-01')
    expect(automaticPhase('2026-01-10', null)[0]).toBe('cut')
    expect(automaticPhase('2026-02-01', null)[0]).toBe('maintain')
  })

  it('usa media semanal cuando hay tres o más pesajes y marca antigüedad', () => {
    saveBody('2026-01-08', { w: 70, fat: 15 })
    saveBody('2026-01-09', { w: 71 })
    saveBody('2026-01-10', { w: 72 })
    const snap = weightSnapshot('2026-01-10')!
    expect(snap.weight_kg).toBeCloseTo(71)
    expect(snap.source).toContain('media')
    expect(snap.fat_bia_pct).toBe(15)
    expect(weightSnapshot('2026-03-01')!.stale).toBe(true)
    expect(weightSnapshot('2025-12-01')).toBeNull()
  })

  it('filtra BMR antiguo y mide frecuencia de sesiones', () => {
    storage.con.run('INSERT INTO scale(date,bmr) VALUES(?,?)', ['2026-01-01', 1600])
    expect(bmrSnapshot('2026-01-10')?.value).toBe(1600)
    expect(bmrSnapshot('2026-03-01')).toBeNull()
    expect(trainingSnapshot('2026-01-10').reliable).toBe(false)
  })

  it('produce objetivos automáticos si existe peso', () => {
    saveBody(DAY, { w: 70 })
    const t = automaticTargets(DAY)
    expect(t).not.toBeNull()
    expect(t!.weight_kg).toBe(70)
    expect(t!.protein_g).toBeGreaterThan(0)
  })
})

describe('simulación y limpieza de datos', () => {
  it('genera datos simulados reproducibles, los marca y permite retirarlos', () => {
    const n = loadSimulation()
    expect(n.body).toBeGreaterThan(300)
    expect(n.meas).toBeGreaterThan(0)
    expect(n.sets).toBeGreaterThan(0)
    expect(simulated()).toBe(true)
    const bodyCount = storage.query('SELECT COUNT(*) FROM body')[0][0]
    expect(bodyCount).toBe(n.body)
    const removed = clearSimulation()
    expect(removed.body).toBe(n.body)
    expect(simulated()).toBe(false)
    expect(storage.query('SELECT COUNT(*) FROM body')[0][0]).toBe(0)
  })

  it('conserva pesajes propios al regenerar y no duplica fechas', () => {
    saveBody(DAY, { w: 82 })
    loadSimulation()
    expect(storage.query('SELECT w FROM body WHERE date=?', [DAY])[0][0]).toBe(82)
    const before = storage.query('SELECT COUNT(*) FROM body')[0][0]
    loadSimulation()
    expect(storage.query('SELECT COUNT(*) FROM body')[0][0]).toBe(before)
    expect(storage.query('SELECT COUNT(*) FROM body WHERE date=?', [DAY])[0][0]).toBe(1)
    clearSimulation()
    expect(storage.query('SELECT w FROM body WHERE date=?', [DAY])[0][0]).toBe(82)
  })
})
