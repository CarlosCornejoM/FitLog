/** Dos teléfonos y una base Turso (libSQL en archivo) deben converger al mismo contenido. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TABLES } from '../src/core/esquema'
import { sql } from './ayuda'

const dir = mkdtempSync(join(tmpdir(), 'fitlog-'))
let n = 0, token = '', api: typeof import('../api/sync'), auth: typeof import('../api/auth'), server: typeof import('../api/_lib/db')
async function signUp(email: string) {
  const r = await auth.POST(new Request('http://localhost:5173/api/auth?ruta=sign-up/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://localhost' }, body: JSON.stringify({ name: 'Prueba', email, password: 'contraseña-larga' }) }))
  expect(r.status).toBe(200)
  return r.headers.get('set-auth-token')!
}
const fresh = async () => { process.env.TURSO_DATABASE_URL = `file:${join(dir, `t${n++}.db`).replace(/\\/g, '/')}`; token = await signUp('a@prueba.cl') }
async function device(key = token) {
  vi.resetModules()
  const st = await import('../src/core/storage'), ru = await import('../src/core/rutina'), sy = await import('../src/core/sync'), se = await import('../src/core/series')
  st.open(sql)
  st.useDistributedIds(true)
  ru.loadSavedRoutine()
  const send = async (body: unknown) => {
    const r = await api.POST(new Request('http://x/api/sync', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }))
    const data = await r.json()
    if (!r.ok) throw new Error(data.error)
    return data
  }
  const sync = () => sy.syncAll(send)
  const dump = () => Object.fromEntries(Object.entries(TABLES).map(([t, { cols, pk }]) => [t, st.query(`SELECT ${cols.join(',')} FROM ${t} ${t === 'kv' ? "WHERE k NOT LIKE 'local.%'" : ''} ORDER BY ${pk.join(',')}`)]))
  return { st, ru, sy, se, sync, dump, send }
}
const stored = async () => { const d = await serverDump(); return { sets: d.sets, kv: d.kv } }
const changedOnly = (d: any) => ({ sets: d.sets, kv: d.kv })
const serverDump = async () => {
  const c = await server.db(), out: any = {}
  for (const [t, { cols, pk }] of Object.entries(TABLES)) out[t] = (await c.execute(`SELECT ${cols.join(',')} FROM ${t} ORDER BY ${pk.join(',')}`)).rows.map(r => cols.map(k => r[k]))
  return out
}
beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = 'q8Zr2vLk0XyB7nWc4TfJ1mHs6PdGa9EuRiOoVt3K'
  api = await import('../api/sync'); server = await import('../api/_lib/db'); auth = await import('../api/auth')
})
beforeEach(fresh)
afterAll(() => { try { rmSync(dir, { recursive: true, force: true }) } catch { /* Windows mantiene el archivo abierto */ } })

describe('sincronización', () => {
  it('rechaza peticiones sin clave o con tablas ajenas', async () => {
    const call = (body: unknown, key = token) => api.POST(new Request('http://x/api/sync', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }))
    expect((await call({}, 'mala')).status).toBe(401)
    for (const push of [[['sync_log', '[1]', null]], [['__proto__', '[1]', null]], [['sets', '[1]', [2, 'a', 1, 1, 1]]], [['sets', '[1]', [1]]], [['kv', '["a"]', ['a', { x: 1 }]]], [['sets', 'x', null]]])
      expect((await call({ device: 'd', cursor: 0, push })).status).toBe(400)
    expect((await call({ device: 'd', cursor: -1, push: [] })).status).toBe(400)
  })

  it('un teléfono nuevo recibe todo; las ediciones y borrados viajan en ambos sentidos', async () => {
    const a = await device(), ex = a.ru.visibleExercises()[0][0]
    const s1 = a.se.saveSet('2026-12-01', ex, 80.5, 8), s2 = a.se.saveSet('2026-12-01', ex, 82.5, 6)
    a.st.setSetting('height_cm', '175'); a.st.setSetting('local.access_key', 'secreta')
    await a.sync()
    expect(a.sy.pendingCount()).toBe(0)
    const b = await device()
    await b.sync()
    expect(b.dump()).toEqual(a.dump())
    expect(b.st.getSetting('local.access_key')).toBe('')
    expect((await serverDump()).kv.some((r: any[]) => String(r[0]).startsWith('local.'))).toBe(false)
    b.se.saveSet('2026-12-01', ex, 90, 5, s1); b.se.deleteSet(s2)
    await b.sync(); await a.sync()
    expect(a.dump()).toEqual(b.dump())
    expect(a.st.query('SELECT w,r FROM sets')).toEqual([[90, 5]])
    expect(await stored()).toEqual(changedOnly(a.dump()))
  })

  it('el mismo ejercicio creado en dos teléfonos se une sin perder series', async () => {
    const a = await device(), b = await device()
    const ia = a.ru.createExercise('Remo Yates prueba', 'Espalda'), ib = b.ru.createExercise('Remo Yates prueba', 'Espalda')
    const ga = a.ru.createExercise('Raro', 'Grupo nuevo'), gb = b.ru.createExercise('Raro dos', 'Grupo nuevo')
    a.se.saveSet('2026-12-02', ia, 60, 10); b.se.saveSet('2026-12-03', ib, 65, 9); a.se.saveSet('2026-12-02', ga, 1, 1); b.se.saveSet('2026-12-02', gb, 2, 2)
    await b.sync(); await a.sync()
    b.se.saveSet('2026-12-04', ib, 70, 8)
    await b.sync(); await a.sync(); await b.sync()
    expect(a.dump()).toEqual(b.dump())
    expect(await stored()).toEqual(changedOnly(a.dump()))
    expect(a.st.query("SELECT COUNT(*) FROM exs WHERE name='Remo Yates prueba'")[0][0]).toBe(1)
    expect(a.st.query("SELECT s.w FROM sets s JOIN exs e ON e.id=s.ex WHERE e.name='Remo Yates prueba' ORDER BY s.date").flat()).toEqual([60, 65, 70])
    expect(a.st.query('SELECT COUNT(*) FROM sets s LEFT JOIN exs e ON e.id=s.ex WHERE e.id IS NULL')[0][0]).toBe(0)
    expect(a.st.query("SELECT COUNT(*) FROM cats WHERE name='Grupo nuevo'")[0][0]).toBe(1)
    expect(a.st.query("SELECT COUNT(*) FROM exs e JOIN cats c ON c.id=e.cat WHERE c.name='Grupo nuevo'")[0][0]).toBe(2)
  })

  it('un cambio hecho mientras viaja la petición no se pierde', async () => {
    const a = await device(), ex = a.ru.visibleExercises()[0][0], id = a.se.saveSet('2026-12-01', ex, 80, 8)
    let first = true
    await a.sy.syncAll(async body => { const r = await a.send(body); if (first) { first = false; a.se.saveSet('2026-12-01', ex, 100, 3, id) } return r })
    await a.sync()
    expect((await serverDump()).sets.map((r: any[]) => r.slice(3))).toEqual([[100, 3]])
  })

  it('cada cuenta ve solo sus datos, aunque compartan identificadores', async () => {
    const a = await device(), other = await signUp('b@prueba.cl'), ex = a.ru.visibleExercises()[0][0]
    a.se.saveSet('2026-12-01', ex, 80, 8); a.st.setSetting('height_cm', '180')
    await a.sync()
    const b = await device(other)
    await b.sync()
    expect(b.st.query('SELECT COUNT(*) FROM sets')[0][0]).toBe(0)
    expect(b.st.getSetting('height_cm')).toBe('')
    const [[id]] = a.st.query('SELECT id FROM sets')
    b.st.con.run('INSERT INTO sets(id,date,ex,w,r) VALUES(?,?,?,?,?)', [id, '2026-12-05', ex, 5, 5]); b.st.setSetting('height_cm', '160')
    await b.sync(); b.se.deleteSet(id); await b.sync(); await a.sync()
    expect(a.st.query('SELECT w FROM sets')).toEqual([[80]])
    expect(a.st.getSetting('height_cm')).toBe('180')
  })

  it('eliminar la cuenta borra sus datos y no los ajenos', async () => {
    const a = await device(), b = await device(await signUp('b@prueba.cl')), ex = a.ru.visibleExercises()[0][0]
    a.se.saveSet('2026-12-01', ex, 80, 8); b.se.saveSet('2026-12-01', ex, 90, 8)
    await a.sync(); await b.sync()
    const r = await auth.POST(new Request('http://localhost:5173/api/auth?ruta=delete-user', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://localhost', authorization: `Bearer ${token}` }, body: JSON.stringify({ password: 'contraseña-larga' }) }))
    expect(r.status).toBe(200)
    expect((await serverDump()).sets.map((x: any[]) => x[3])).toEqual([90])
    await expect(a.sync()).rejects.toThrow('Inicia sesión')
  })

  it('sin conexión los cambios quedan en espera', async () => {
    const a = await device(), ex = a.ru.visibleExercises()[0][0]
    a.se.saveSet('2026-12-01', ex, 80, 8)
    await expect(a.sy.syncAll(async () => { throw new Error('sin red') })).rejects.toThrow('sin red')
    expect(a.sy.pendingCount()).toBeGreaterThan(0)
  })

  it('historiales grandes en varios lotes y base nueva en el servidor', async () => {
    const a = await device(), ex = a.ru.visibleExercises()[0][0]
    a.st.tx(() => { for (let i = 0; i < 1700; i++) a.st.con.run('INSERT INTO sets(id,date,ex,w,r) VALUES(?,?,?,?,?)', [a.st.newId(), '2026-01-01', ex, i / 4, 5]) })
    await a.sync()
    const b = await device()
    await b.sync()
    expect(b.dump()).toEqual(a.dump())
    // Restauración del servidor: se pierde el registro y el teléfono vuelve a subir todo.
    await server.wipeUser((await (await server.db()).execute('SELECT id FROM "user"')).rows[0].id as string)
    await a.sync()
    expect(await stored()).toEqual(changedOnly(a.dump()))
  })

  it('ediciones aleatorias en tres teléfonos convergen', async () => {
    const d = [await device(), await device(), await device()]
    let seed = 12345
    const rnd = (k: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k
    for (let step = 0; step < 400; step++) {
      const x = d[rnd(3)], day = `2026-12-0${1 + rnd(9)}`, exs = x.ru.visibleExercises(), ex = exs[rnd(exs.length)][0], rows = x.st.query('SELECT id FROM sets')
      const op = rnd(10)
      if (op < 3) x.se.saveSet(day, ex, rnd(100), 1 + rnd(12))
      else if (op < 4 && rows.length) x.se.deleteSet(rows[rnd(rows.length)][0])
      else if (op < 5) x.st.execute('INSERT OR REPLACE INTO body(date,w,fat) VALUES(?,?,?)', [day, 70 + rnd(9), null])
      else if (op < 6) x.st.execute('INSERT OR REPLACE INTO meas(date,site,v) VALUES(?,?,?)', [day, ['Cintura', 'Cuello'][rnd(2)], 30 + rnd(60)])
      else if (op < 7) { const name = `Prueba ${rnd(6)}`; if (!x.ru.exerciseByName(name)) x.se.saveSet(day, x.ru.createExercise(name, ['Pecho', 'Otro'][rnd(2)]), 10, 10) }
      else if (op < 8) x.st.tx(() => { x.st.con.run('DELETE FROM fat_estimates WHERE date=?', [day]); const s = rnd(2); for (let i = 0; i < 2; i++) x.st.con.run("INSERT INTO fat_estimates VALUES(?,?,?,?,'{}','x')", [day, `m${i}`, rnd(40), i === s ? 1 : 0]) })
      else await x.sync()
    }
    for (let i = 0; i < 3; i++) for (const x of d) await x.sync()
    const want = d[0].dump()
    expect(d[1].dump()).toEqual(want)
    expect(d[2].dump()).toEqual(want)
    { const { exs, cats, ...rest } = await serverDump(), { exs: e, cats: c, ...local } = want; expect(rest).toEqual(local); for (const r of exs) expect(e).toContainEqual(r); for (const r of cats) expect(c).toContainEqual(r) }
    expect(d[0].st.query('SELECT COUNT(*) FROM sets s LEFT JOIN exs e ON e.id=s.ex WHERE e.id IS NULL')[0][0]).toBe(0)
  })
})
