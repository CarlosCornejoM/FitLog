import { readFileSync } from 'node:fs'
import initSqlJs from 'sql.js'
import { setToday } from '../src/core/fechas'
import { loadSavedRoutine } from '../src/core/rutina'
import * as st from '../src/core/storage'

/** GOLDEN_DIR permite comparar con otro conjunto de referencia (p. ej. los datos propios). */
export const DIR = process.env.GOLDEN_DIR ?? 'tests/golden'
export const G = JSON.parse(readFileSync(`${DIR}/golden.json`, 'utf8'))
export const file = (n: string) => new Uint8Array(readFileSync(`${DIR}/${n}`))
export const sql = await initSqlJs()
export function fixture() {
  setToday(G.today)
  st.open(sql, file('fixture.db'))
  loadSavedRoutine()
}

/** Diferencias entre lo esperado (Python) y lo obtenido; números con tolerancia relativa de 1e-11. */
export function differences(want: any, got: any, path = '', out: string[] = [], tol = 1e-11): string[] {
  if (out.length > 12) return out
  if (typeof got === 'number' && Number.isNaN(got)) got = 'NaN'
  if (typeof want === 'number' && typeof got === 'number') {
    if (Math.abs(want - got) > tol * Math.max(1, Math.abs(want))) out.push(`${path}: ${want} ≠ ${got}`)
  } else if (Array.isArray(want) && Array.isArray(got)) {
    if (want.length !== got.length) out.push(`${path}: longitud ${want.length} ≠ ${got.length}`)
    else want.forEach((w, i) => differences(w, got[i], `${path}[${i}]`, out, tol))
  } else if (want && got && typeof want === 'object' && typeof got === 'object') {
    for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) differences(want[k], got[k], `${path}.${k}`, out, tol)
  } else if ((want ?? null) !== (got ?? null)) out.push(`${path}: ${JSON.stringify(want)} ≠ ${JSON.stringify(got)}`)
  return out
}
export const attempt = (fn: () => any) => { try { return { ok: fn() } } catch { return { error: true } } }
