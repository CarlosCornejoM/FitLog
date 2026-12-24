/** Sincronización de la base local con Turso a través de la API. */
import { LOCAL_PREFIX, TABLES } from './esquema'
import { deleteSQL, freeNamesSQL, group, mergeNames, NAMED, pks, readSQL, unselectSQL, upsertSQL, values, type Change, type Merge, type SyncRequest, type SyncResponse } from './replica'
import * as st from './storage'

const MAX_ROWS = 400, MAX_BYTES = 2_500_000
export type Transport = (body: SyncRequest) => Promise<SyncResponse>

export function deviceId(): string {
  const key = LOCAL_PREFIX + 'device'
  if (!st.getSetting(key)) st.setSetting(key, Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''))
  return st.getSetting(key)
}
export const pendingCount = () => st.query('SELECT COUNT(*) FROM _outbox')[0][0] as number
const cursor = () => Number(st.query("SELECT v FROM _sync WHERE k='cursor'")[0][0])

/** Primer lote de cambios locales, leyendo el estado actual de cada fila. */
export function collect(): { changes: Change[]; sent: [string, string, number][] } {
  const changes: Change[] = [], sent: [string, string, number][] = []
  let bytes = 0
  // Lo simulado no sale del dispositivo.
  st.con.run('DELETE FROM _outbox WHERE EXISTS(SELECT 1 FROM _demo d WHERE d.tbl=_outbox.tbl AND d.pk=_outbox.pk)')
  for (const [tbl, pk, n] of st.query('SELECT tbl,pk,n FROM _outbox ORDER BY rowid LIMIT ?', [MAX_ROWS])) {
    const r = st.query(readSQL(tbl), [`[${pk}]`])[0], row = r[1] ? r.slice(2) : null
    bytes += JSON.stringify(row).length + pk.length
    if (changes.length && bytes > MAX_BYTES) break
    changes.push([tbl, pk, row])
    sent.push([tbl, pk, n])
  }
  return { changes, sent }
}
/** Conserva lo que cambió mientras viajaba la petición. */
export function acknowledge(sent: [string, string, number][]) {
  for (const s of sent) st.con.run('DELETE FROM _outbox WHERE tbl=? AND pk=? AND n=?', s)
}

export function applyRemote(all: Change[], next: number) {
  st.tx(() => st.muted(() => {
    const pending = new Set(st.query("SELECT tbl||pk FROM _outbox").map(r => r[0]))
    const { up, del } = group(all.filter(c => TABLES[c[0]] && !pending.has(c[0] + c[1])))
    const merges: Merge[] = []
    for (const t of Object.keys(NAMED)) {
      const incoming = up.get(t)
      if (!incoming) continue
      const found = st.query(`SELECT id,name FROM ${t} WHERE name IN (SELECT value FROM json_each(?))`, [JSON.stringify(incoming.map(c => c[2]![1]))]) as [number, string][]
      const m = mergeNames(t, incoming, found)
      up.set(t, m.rows)
      merges.push(...m.merges)
    }
    for (const [t, c] of del) st.con.run(deleteSQL(t), [pks(c)])
    for (const { tbl, loser, winner } of merges) {
      const [child, col] = NAMED[tbl]
      st.con.run(`UPDATE ${child} SET ${col}=? WHERE ${col}=?`, [winner, loser])
      st.con.run(`DELETE FROM ${tbl} WHERE id=?`, [loser])
      st.con.run('DELETE FROM _outbox WHERE tbl=? AND pk=?', [tbl, JSON.stringify([loser])])
    }
    const fat = up.get('fat_estimates')?.filter(c => c[2]![3] === 1)
    if (fat?.length) st.con.run(unselectSQL(), [pks(fat)])
    for (const [t, c] of up) {
      if (!c.length) continue
      if (NAMED[t]) st.con.run(freeNamesSQL(t), [pks(c)])
      st.con.run(upsertSQL(t), [values(c)])
    }
    st.con.run("UPDATE _sync SET v=? WHERE k='cursor'", [String(next)])
  }))
}

/** Sube lo pendiente y baja lo nuevo. Devuelve si cambió algo local. */
export async function syncAll(send: Transport): Promise<boolean> {
  let changed = false
  for (let i = 0; i < 1000; i++) {
    const { changes, sent } = collect(), since = cursor()
    const r = await send({ device: deviceId(), cursor: since, push: changes })
    if (!r || !Array.isArray(r.rows) || typeof r.cursor !== 'number') throw new Error('La API devolvió una respuesta inesperada.')
    acknowledge(sent)
    if (r.reset) { resetSync(); continue }
    if (r.rows.length || r.cursor !== since) applyRemote(r.rows, r.cursor)
    changed ||= r.rows.length > 0
    if (!r.more && (sent.length === 0 || pendingCount() === 0)) return changed
  }
  throw new Error('La sincronización no terminó.')
}
/** Volver a enviar y recibir todo (p. ej. al cambiar de base de datos). */
export function resetSync() {
  st.tx(() => {
    for (const [t, { pk }] of Object.entries(TABLES))
      st.con.run(`INSERT INTO _outbox(tbl,pk) SELECT '${t}',json_array(${pk.join(',')}) FROM ${t} ${t === 'kv' ? `WHERE k NOT LIKE '${LOCAL_PREFIX}%'` : 'WHERE true'} ON CONFLICT DO NOTHING`)
    st.con.run("UPDATE _sync SET v='0' WHERE k='cursor'")
  })
}
