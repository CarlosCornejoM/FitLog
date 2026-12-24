/** Mismas operaciones de escritura e importación en ambas versiones → mismas tablas. */
import { beforeAll, describe, expect, it } from 'vitest'
import * as ba from '../src/core/bascula'
import * as cu from '../src/core/cuerpo'
import { addDays, localISO } from '../src/core/fechas'
import * as ru from '../src/core/rutina'
import * as se from '../src/core/series'
import * as st from '../src/core/storage'
import { differences, file, fixture, G } from './ayuda'

const same = (want: any, got: any) => expect(differences(want, got)).toEqual([])
const stamp = (d: Date) => `${localISO(d)}T${[d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':')}`
const rec = (r: ba.Weighing) => ({ ...r, when: stamp(r.when) })
const days = (m: Map<string, ba.Weighing>) => Object.fromEntries([...m].map(([k, v]) => [k, rec(v)]))
beforeAll(fixture)

it('CSV de báscula', () => {
  for (const [text, records, skipped, ...picks] of G.scale_csv) {
    const [recs, n] = ba.readScaleCSV(text)
    same(records, recs.map(rec))
    expect(n).toBe(skipped)
    same(picks, [ba.pickPerDay(recs, null, 'first'), ba.pickPerDay(recs, 'ana', 'first'), ba.pickPerDay(recs, null, 'latest'), ba.pickPerDay(recs, 'ana', 'latest')].map(days))
  }
})

describe('openScale con WAL pendiente', () => {
  it('lee, filtra y elige el último pesaje', () => {
    const r = ba.readOpenScale(file('openscale_wal.zip')), sel = ba.importSelection(r.field_catalog), flt = ba.filterRecords(r.records, sel)
    const { selection, filtered, latest, ...want } = G.openscale
    // «when» conserva milisegundos en ambos lados; se compara hasta el segundo.
    const cut = (x: any) => JSON.parse(JSON.stringify(x), (k, v) => (k === 'when' ? v.slice(0, 19) : v))
    same(cut(want), { ...r, records: r.records.map(rec) })
    same(selection, sel)
    same(cut(filtered), flt.map(rec))
    same(cut(latest), days(ba.pickPerDay(flt, 'ANA', 'latest')))
  })
  it('sin el WAL faltan las mediciones pendientes', () => expect(G.openscale.records.length).toBeGreaterThan(100))
})

it('escenario completo de edición', () => {
  const { ids, moved, tables, calendar } = G.write
  const [d0, d1] = ['2026-12-21', '2026-12-23']
  const sid = se.saveSet(d0, ids[0], '82,5', 8)
  se.saveSet(d0, ids[0], 80, 10)
  se.saveSet(d0, ids[1], 0, 12)
  se.saveSet(d0, ids[0], '85', 6, sid)
  cu.saveBody(d0, { w: '80,456', fat: '18,3', bmi: '24.6', visceral: '7', bmr: '1750', tdee: '' })
  cu.saveMeasurements(d0, { Cintura: '82,5', Cuello: '', Brazo: '35' })
  const id = ru.createExercise('Remo inventado con barra', 'Espalda')
  se.saveSet(d1, id, 60, 10)
  ru.updateExercise(id, 'Remo inventado renombrado', 'Hombros')
  ru.updateExercise(ids[2], 'Nombre nuevo de prueba', 'Pecho')
  ru.deleteExercise(ids[5])
  expect([ru.moveWorkout('2026-12-21', '2026-12-23'), ru.moveWorkout('2026-12-22', '2026-12-26'), ru.moveWorkout('2026-12-28', '2026-12-29')]).toEqual(moved)
  ru.resetWeek('2026-12-29')
  const r = ba.readOpenScale(file('openscale_wal.zip'))
  ba.applyWeighings(ba.pickPerDay(ba.filterRecords(r.records, ba.importSelection(r.field_catalog)), 'Ana', 'latest'))
  ru.addPeriod('Tercero', '2027-01-04')
  const noId = (p: any[]) => p.map(({ id: _i, ...x }) => x)
  same({ ...tables, periods: noId(tables.periods) }, {
    sets: st.query('SELECT s.date,e.name,s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex ORDER BY s.date,s.id'),
    body: st.query('SELECT date,w,fat FROM body ORDER BY date'), scale: st.query('SELECT date,visceral,bmr,bmi,tdee FROM scale ORDER BY date'),
    meas: st.query('SELECT date,site,v FROM meas ORDER BY date,site'), extra: st.query('SELECT date,identity,label,unit,value FROM scale_extra ORDER BY date,identity'),
    exs: st.query('SELECT e.name,c.name,COALESCE(e.protocol,0) FROM exs e LEFT JOIN cats c ON c.id=e.cat ORDER BY e.name'),
    periods: noId(ru.periods()), moves: JSON.parse(st.getSetting('calendar_moves', '{}') || '{}') })
  same(calendar, Array.from({ length: 40 }, (_, i) => { const d = addDays('2026-12-14', i); return [d, ru.workoutKey(d)] }))
})

describe('validación e integridad', () => {
  const count = () => st.query('SELECT COUNT(*) FROM sets')[0][0]
  it('rechaza series inválidas sin escribir', () => {
    const ex = ru.visibleExercises()[0][0], n = count()
    for (const [w, r] of [[-1, 8], [50, 0], [50, 2.5], ['x', 8], ['', 8]]) expect(() => se.saveSet('2026-12-01', ex, w, r)).toThrow()
    expect(() => se.saveSet('2026-12-01', -5, 50, 8)).toThrow()
    expect(() => se.saveSet('2026-12-01', ex, 50, 8, 999999999)).toThrow('ya no existe')
    expect(count()).toBe(n)
  })
  it('una transacción fallida no deja restos', () => {
    const n = count()
    expect(() => st.tx(() => { st.con.run("INSERT INTO sets(date,ex,w,r) VALUES('2026-01-01',1,1,1)"); throw new Error('x') })).toThrow()
    expect(count()).toBe(n)
  })
  it('reimportar el mismo CSV no duplica', async () => {
    const csv = se.exportTraining(), n = count()
    const [ok, bad] = await se.importTraining(csv)
    expect([ok, bad, count()]).toEqual([n, 0, 2 * n])
    expect(await se.importTraining(csv)).toEqual([0, 0])
    expect(count()).toBe(2 * n)
  })
  it('récords y valores iniciales', () => {
    const ex = ru.visibleExercises()[0][0]
    se.saveSet('2027-05-01', ex, 500, 5); se.saveSet('2027-05-01', ex, 400, 5); se.saveSet('2027-05-01', ex, 400, 10)
    expect(se.dayRows('2027-05-01', ex).map(r => r.record)).toEqual([true, false, false])
    expect(se.prefill('2027-05-02', ex)).toEqual([400, 10])
  })
  it('un ZIP dañado o ajeno da un error claro', () => {
    expect(() => ba.readOpenScale(new Uint8Array([1, 2, 3]))).toThrow()
  })
})
