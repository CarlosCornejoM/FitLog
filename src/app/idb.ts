import { account } from './red'

/** Almacén del teléfono: base SQLite, imágenes en caché y cola de subida. */
type Store = 'base' | 'imagenes' | 'cola'
/** Una base por cuenta: varias personas pueden usar el mismo equipo. */
const name = () => `fitlog-${account()?.id ?? 'sin-cuenta'}`
let opening: Promise<IDBDatabase> | null = null
const open = () => (opening ??= new Promise((ok, fail) => {
  const r = indexedDB.open(name(), 1)
  r.onupgradeneeded = () => { for (const s of ['base', 'imagenes', 'cola']) r.result.createObjectStore(s) }
  r.onsuccess = () => ok(r.result)
  r.onerror = () => { opening = null; fail(r.error) }
}))
async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((ok, fail) => {
    const t = db.transaction(store, mode), r = fn(t.objectStore(store))
    t.oncomplete = () => ok(r.result)
    t.onerror = t.onabort = () => fail(t.error ?? r.error)
  })
}
export async function eraseLocal() {
  const n = name()
  if (opening) (await opening).close()
  opening = null
  await new Promise<void>(ok => { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = () => ok() })
}
export const idb = {
  get: <T,>(s: Store, k: string) => run<T | undefined>(s, 'readonly', o => o.get(k)),
  set: (s: Store, k: string, v: unknown) => run(s, 'readwrite', o => o.put(v, k)),
  del: (s: Store, k: string) => run(s, 'readwrite', o => o.delete(k)),
  keys: (s: Store) => run<IDBValidKey[]>(s, 'readonly', o => o.getAllKeys()),
}
