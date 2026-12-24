import type { Database, SqlJsStatic, SqlValue } from 'sql.js'
import { OUTBOX, SCHEMA } from './esquema'
import catalogo from './datos/catalogo'
import rutina from './datos/rutina.json'

export let SQL: SqlJsStatic
export let con: Database
export type Row = any[]

const listeners = new Set<() => void>()
/** Se invoca tras cada escritura confirmada (persistencia y refresco de pantalla). */
export const onChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const emit = () => listeners.forEach(fn => fn())

export function open(sql: SqlJsStatic, bytes?: Uint8Array | null) {
  SQL = sql
  con?.close()
  con = new sql.Database(bytes ?? undefined)
  migrate()
}

export function migrate() {
  con.exec(SCHEMA)
  // El catálogo de fábrica existe en todos los dispositivos: no se registra como cambio local.
  con.exec(OUTBOX)
  muted(() => {
    if (!query('SELECT 1 FROM exs LIMIT 1').length) {
      con.run("INSERT OR IGNORE INTO cats(id,name) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)", [JSON.stringify(catalogo.cats)])
      con.run("INSERT OR IGNORE INTO exs(id,name,cat) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)", [JSON.stringify(catalogo.exs)])
    }
    const groups = new Set<string>()
    for (const day of Object.values(rutina.days)) for (const row of day.exercises) groups.add(row[6] as string)
    for (const name of groups) con.run('INSERT OR IGNORE INTO cats(name) VALUES(?)', [name])
    for (const day of Object.values(rutina.days)) for (const row of day.exercises)
      con.run('INSERT OR IGNORE INTO exs(name,cat,protocol) VALUES(?,(SELECT id FROM cats WHERE name=?),1)', [row[0], row[6]] as SqlValue[])
  })
}

export function muted<T>(fn: () => T): T {
  con.run("UPDATE _sync SET v='1' WHERE k='mute'")
  try { return fn() } finally { con.run("UPDATE _sync SET v='0' WHERE k='mute'") }
}

export function query(sql: string, args: SqlValue[] = []): Row[] {
  const st = con.prepare(sql)
  try {
    st.bind(args)
    const out: Row[] = []
    while (st.step()) out.push(st.get())
    return out
  } finally { st.free() }
}

let depth = 0
/** Transacción atómica; anidable. */
export function tx<T>(fn: () => T): T {
  if (depth) return fn()
  con.run('BEGIN')
  depth++
  let result: T
  try {
    result = fn()
    con.run('COMMIT')
  } catch (e) {
    con.run('ROLLBACK')
    throw e
  } finally { depth-- }
  emit()
  return result
}

export function execute(sql: string, args: SqlValue[] = []): number {
  con.run(sql, args)
  const id = query('SELECT last_insert_rowid()')[0][0]
  if (!depth) emit()
  return id
}
export const changes = () => con.getRowsModified()

let idFactory: (() => number) | null = null
/** Identificadores crecientes y únicos entre dispositivos (ms·1000 + azar). Null = autoincremento. */
export function useDistributedIds(on: boolean) {
  let last = 0
  idFactory = on ? () => (last = Math.max(last + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000))) : null
}
export const newId = (): number | null => idFactory?.() ?? null

export function getSetting(key: string, fallback = ''): string {
  const rows = query('SELECT v FROM kv WHERE k=?', [key])
  return rows.length ? rows[0][0] : fallback
}
export function setSetting(key: string, value: unknown) {
  if (getSetting(key, '\0') === String(value)) return
  execute('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)', [key, String(value)])
}
