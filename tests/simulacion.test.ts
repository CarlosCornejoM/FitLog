import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { Random } from '../src/core/azar'
import { saveBody } from '../src/core/cuerpo'
import { importDesktop } from '../src/core/importar'
import { loadSavedRoutine } from '../src/core/rutina'
import { clearSimulation, loadSimulation, simulated } from '../src/core/simulacion'
import * as st from '../src/core/storage'
import { collect, pendingCount, resetSync } from '../src/core/sync'
import { DIR, sql } from './ayuda'

const G = JSON.parse(readFileSync(`${DIR}/simulacion.json`, 'utf8')), REAL = process.env.REAL_DB
const Q: Record<string, string> = { sets: 'SELECT s.date,e.name,s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex ORDER BY s.id', body: 'SELECT date,w,fat FROM body ORDER BY date', scale: 'SELECT date,visceral,bmr FROM scale ORDER BY date', meas: 'SELECT date,site,v FROM meas ORDER BY date,site' }
const sha = (x: string | Uint8Array) => createHash('sha256').update(x).digest('hex')
const text = (k: string) => st.query(Q[k]).map(r => r.map(v => (v === null ? '' : typeof v === 'string' ? v : v.toFixed(2))).join('|')).join('\n')
async function prepare() {
  st.open(sql)
  if (REAL) { await importDesktop(new Uint8Array(readFileSync(REAL))); return }
  st.setSetting('protocol_start_date', '2026-01-14')
  st.con.run("INSERT INTO body(date,w) VALUES('2026-01-10',74.3),('2026-02-01',75)")
  st.con.run("INSERT INTO meas(date,site,v) VALUES('2026-05-14','Cintura',80)")
  loadSavedRoutine()
}

test('el azar coincide con numpy en 400.000 extracciones', () => {
  const r = new Random('42'), out = new Float64Array(400_000)
  for (let i = 0; i < 200_000; i++) { out[2 * i] = r.normal(); out[2 * i + 1] = r.integer(6, 6 + (i % 9)) }
  expect(sha(Array.from(out, x => x.toFixed(9)).join(','))).toBe(G.azar)
})
test('la simulación es idéntica a la original y repetirla no la duplica', async () => {
  await prepare()
  for (let i = 0; i < 2; i++) {
    const n = loadSimulation()
    for (const k of Object.keys(Q)) { expect(st.query(Q[k]).slice(0, 5), k).toEqual(G[k].first); expect(st.query(Q[k]).length, k).toBe(G[k].n); expect(sha(text(k)), k).toBe(G[k].sha) }
    expect(n).toEqual({ sets: G.clear.sets, body: G.clear.weights, meas: G.clear.measures })
  }
})
test('no se sincroniza y al quitarla quedan intactos los registros propios', async () => {
  await prepare()
  const before = Object.keys(Q).map(text), pending = pendingCount()
  loadSimulation()
  expect(pendingCount()).toBe(pending)
  resetSync()
  while (true) { const { changes, sent } = collect(); if (!sent.length) break; for (const c of changes) if (Q[c[0]]) expect(c[0] === 'sets' ? before[0] : before.join('\n')).toContain(JSON.parse(c[1])[0]); st.con.run('DELETE FROM _outbox WHERE rowid IN (SELECT rowid FROM _outbox ORDER BY rowid LIMIT ?)', [sent.length]) }
  clearSimulation()
  expect(simulated()).toBe(false)
  expect(pendingCount()).toBe(0)
  expect(Object.keys(Q).map(text)).toEqual(before)
})
test('un pesaje simulado que se edita pasa a ser propio y se sincroniza', async () => {
  await prepare()
  loadSimulation()
  st.con.run('DELETE FROM _outbox')
  saveBody('2027-03-03', { w: '80', fat: '' })
  expect(collect().changes.map(c => c[1])).toContain('["2027-03-03"]')
  clearSimulation()
  expect(st.query("SELECT w FROM body WHERE date='2027-03-03'")).toEqual([[80]])
})
