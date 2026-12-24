/** SQL compartido por la app (SQLite local) y la API (Turso) para replicar filas. */
import { TABLES } from './esquema.js'

/** [tabla, clave primaria como json_array, fila completa | null si se borró] */
export type Change = [tbl: string, pk: string, row: (string | number | null)[] | null]
export interface SyncRequest { device: string; cursor: number; push: Change[] }
export interface SyncResponse { cursor: number; more: boolean; rows: Change[]; reset?: boolean }

const pick = (cols: string[]) => cols.map((_, i) => `json_extract(value,'$[${i}]')`).join(',')
/** En Turso cada fila pertenece a un usuario (?2); en el teléfono la base es de una sola cuenta. */
type Scoped = boolean
/** ?1 = JSON con un arreglo de filas. */
export const upsertSQL = (t: string, scoped: Scoped = false) => {
  const { pk, cols } = TABLES[t], rest = cols.filter(c => !pk.includes(c))
  return `INSERT INTO ${t}(${scoped ? 'user_id,' : ''}${cols.join(',')}) SELECT ${scoped ? '?2,' : ''}${pick(cols)} FROM json_each(?1) WHERE true ON CONFLICT(${scoped ? 'user_id,' : ''}${pk.join(',')}) DO ` +
    (rest.length ? `UPDATE SET ${rest.map(c => `${c}=excluded.${c}`).join(',')}` : 'NOTHING')
}
/** ?1 = JSON con un arreglo de claves. */
export const deleteSQL = (t: string, scoped: Scoped = false) => {
  const { pk } = TABLES[t]
  return `DELETE FROM ${t} WHERE ${scoped ? 'user_id=?2 AND ' : ''}(${pk.join(',')}) IN (SELECT ${pick(pk)} FROM json_each(?1))`
}
/** Filas vigentes de las claves indicadas: [pk, existe, ...columnas]. */
export const readSQL = (t: string, scoped: Scoped = false) => {
  const { pk, cols } = TABLES[t]
  return `SELECT k.value AS _pk, t.${pk[0]} IS NOT NULL AS _ok, ${cols.map(c => 't.' + c).join(',')} FROM json_each(?1) k LEFT JOIN ${t} t ON ` +
    (scoped ? 't.user_id=?2 AND ' : '') + pk.map((c, i) => `t.${c}=json_extract(k.value,'$[${i}]')`).join(' AND ')
}

/** Tablas con nombre único y la columna que las referencia. */
export const NAMED: Record<string, [table: string, column: string]> = { exs: ['sets', 'ex'], cats: ['exs', 'cat'] }

export interface Merge { tbl: string; loser: number; winner: number }
/**
 * Dos dispositivos pueden crear el mismo ejercicio sin conexión. Gana siempre el identificador menor.
 * `existing` = [id, nombre] ya guardados con alguno de los nombres recibidos.
 */
export function mergeNames(tbl: string, incoming: Change[], existing: [number, string][]): { rows: Change[]; merges: Merge[] } {
  const ids = new Set(incoming.map(c => JSON.parse(c[1])[0])), byName = new Map(existing.filter(([id]) => !ids.has(id)).map(([id, n]) => [n, id]))
  const merges: Merge[] = [], rows = incoming.filter(c => {
    const id = JSON.parse(c[1])[0], other = c[2] ? byName.get(c[2][1] as string) : undefined
    if (other === undefined) return true
    merges.push({ tbl, loser: Math.max(id, other), winner: Math.min(id, other) })
    return id < other
  })
  return { rows, merges }
}
/** Libera los nombres de las filas que se van a reescribir (permite intercambios). */
export const freeNamesSQL = (t: string, scoped: Scoped = false) => `UPDATE ${t} SET name='~'||id WHERE ${scoped ? 'user_id=?2 AND ' : ''}id IN (SELECT json_extract(value,'$[0]') FROM json_each(?1))`

export function group(changes: Change[]) {
  const up = new Map<string, Change[]>(), del = new Map<string, Change[]>()
  for (const c of changes) {
    const m = c[2] ? up : del
    if (!m.has(c[0])) m.set(c[0], [])
    m.get(c[0])!.push(c)
  }
  return { up, del }
}
export const pks = (c: Change[]) => `[${c.map(x => x[1]).join(',')}]`
export const values = (c: Change[]) => JSON.stringify(c.map(x => x[2]))

/** Solo puede haber una estimación de grasa elegida por fecha. */
export const unselectSQL = (scoped: Scoped = false) => `UPDATE fat_estimates SET selected=0 WHERE ${scoped ? 'user_id=?2 AND ' : ''}selected=1 AND date IN (SELECT json_extract(value,'$[0]') FROM json_each(?1))`
