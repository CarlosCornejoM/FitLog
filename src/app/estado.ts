/** Arranque, persistencia local y sincronización en segundo plano. */
import { useSyncExternalStore } from 'react'
import initSqlJs from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { loadSavedRoutine } from '../core/rutina'
import * as st from '../core/storage'
import { pendingCount, syncAll } from '../core/sync'
import { eraseLocal, idb } from './idb'
import { flushImages, queued } from './media'
import { authCall, configured, post, setAccount } from './red'

let version = 0
const subs = new Set<() => void>()
const notify = () => { version++; subs.forEach(f => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** Vuelve a dibujar cuando cambia la base. */
export const useDB = () => useSyncExternalStore(subscribe, () => version)

let timer = 0, dirty = false, writing: Promise<unknown> = Promise.resolve()
export function persist(): Promise<unknown> {
  window.clearTimeout(timer)
  if (!dirty || left) return writing
  dirty = false
  const bytes = st.con.export()
  return (writing = writing.catch(() => {}).then(() => idb.set('base', 'fitlog', bytes)).catch(e => { dirty = true; setSync({ error: 'No se pudo guardar en el teléfono: ' + String(e?.message ?? e) }) }))
}

export interface SyncState { state: 'idle' | 'busy' | 'error' | 'off'; error: string; last: number; pending: number }
let sync: SyncState = { state: 'off', error: '', last: 0, pending: 0 }
const setSync = (x: Partial<SyncState>) => { sync = { ...sync, ...x }; subs.forEach(f => f()) }
export const useSync = () => useSyncExternalStore(subscribe, () => sync)

let running: Promise<void> | null = null, later = 0
export function syncNow(): Promise<void> {
  if (!configured()) { setSync({ state: 'off', pending: 0 }); return Promise.resolve() }
  return (running ??= (async () => {
    setSync({ state: 'busy', error: '' })
    try {
      await flushImages()
      if (await syncAll(body => post('/api/sync', body))) { loadSavedRoutine(); notify() }
      dirty = true
      await persist()
      setSync({ state: 'idle', last: Date.now(), pending: pendingCount() + (await queued()) })
    } catch (e) {
      setSync({ state: 'error', error: (e as Error).message, pending: pendingCount() })
      throw e
    } finally { running = null }
  })())
}
export const syncQuietly = (delay = 0) => {
  window.clearTimeout(later)
  later = window.setTimeout(() => { syncNow().catch(() => {}) }, delay)
}

/** Cierra la sesión y borra los datos de esta cuenta del dispositivo (siguen en el servidor). */
export async function leave(force = false) {
  if (!force) { await syncNow(); if (pendingCount() || (await queued())) throw new Error('Quedan cambios sin subir.') }
  await authCall('sign-out', {}).catch(() => {})
  window.clearTimeout(timer)
  dirty = false
  left = true
  await eraseLocal()
  setAccount(null)
  window.location.hash = ''
  window.location.reload()
}
let left = false

export async function boot() {
  const sql = await initSqlJs({ locateFile: () => wasm })
  st.open(sql, await idb.get<Uint8Array>('base', 'fitlog'))
  st.useDistributedIds(true)
  loadSavedRoutine()
  st.onChange(() => {
    dirty = true
    notify()
    window.clearTimeout(timer)
    timer = window.setTimeout(persist, 150)
    if (!running && configured() && pendingCount()) syncQuietly(3000)
  })
  document.addEventListener('visibilitychange', () => { if (document.hidden) { persist(); if (pendingCount()) syncQuietly() } else syncQuietly(300) })
  window.addEventListener('pagehide', () => { persist() })
  window.addEventListener('online', () => syncQuietly(500))
  window.setInterval(() => { if (!document.hidden && navigator.onLine !== false) syncQuietly() }, 5 * 60_000)
  syncQuietly(500)
}
