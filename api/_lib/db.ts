import { createClient, type Client, type InStatement } from '@libsql/client'
import { SCHEMA, TABLES } from '../../src/core/esquema.js'
import { deleteSQL, freeNamesSQL, group, mergeNames, NAMED, pks, readSQL, unselectSQL, upsertSQL, values, type Change, type Merge, type SyncRequest, type SyncResponse } from '../../src/core/replica.js'
import { env, HttpError } from './http.js'

const PAGE = 500, MAX_BYTES = 3_000_000
const SERVER = 'servidor'

/** Mismas tablas que la app, con el usuario como primera parte de cada clave. */
const type = (t: string, col: string) => new RegExp(`\\b${col} (TEXT|REAL|INTEGER)`).exec(SCHEMA.split(`EXISTS ${t}(`)[1])![1]
export const SERVER_SCHEMA = [
  ...Object.entries(TABLES).map(([t, { pk, cols }]) => `CREATE TABLE IF NOT EXISTS ${t}(user_id TEXT NOT NULL,${cols.map(c => `${c} ${type(t, c)}`).join(',')},PRIMARY KEY(user_id,${pk.join(',')})) WITHOUT ROWID`),
  ...Object.keys(NAMED).map(t => `CREATE UNIQUE INDEX IF NOT EXISTS idx_${t}_name ON ${t}(user_id,name)`),
  'CREATE INDEX IF NOT EXISTS idx_sets_ex ON sets(user_id,ex)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_fat_selected ON fat_estimates(user_id,date) WHERE selected=1',
  'CREATE TABLE IF NOT EXISTS sync_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, tbl TEXT NOT NULL, pk TEXT NOT NULL, device TEXT NOT NULL, UNIQUE(user_id,tbl,pk))',
  'CREATE INDEX IF NOT EXISTS idx_sync_log ON sync_log(user_id,seq)',
  'CREATE TABLE IF NOT EXISTS id_alias(user_id TEXT NOT NULL, tbl TEXT NOT NULL, old INTEGER NOT NULL, new INTEGER NOT NULL, PRIMARY KEY(user_id,tbl,old))',
  'CREATE TABLE IF NOT EXISTS ai_usage(user_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id,day))',
  // Better Auth
  `CREATE TABLE IF NOT EXISTS "user"(id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS session(id TEXT NOT NULL PRIMARY KEY, expiresAt DATE NOT NULL, token TEXT NOT NULL UNIQUE, createdAt DATE NOT NULL, updatedAt DATE NOT NULL, ipAddress TEXT, userAgent TEXT, userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS account(id TEXT NOT NULL PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL, userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt DATE, refreshTokenExpiresAt DATE, scope TEXT, password TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS verification(id TEXT NOT NULL PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL)',
  'CREATE TABLE IF NOT EXISTS rateLimit(id TEXT NOT NULL PRIMARY KEY, key TEXT NOT NULL UNIQUE, count INTEGER NOT NULL, lastRequest BIGINT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS session_userId_idx ON session(userId)', 'CREATE INDEX IF NOT EXISTS account_userId_idx ON account(userId)', 'CREATE INDEX IF NOT EXISTS verification_identifier_idx ON verification(identifier)',
]
const OWNED = [...Object.keys(TABLES), 'sync_log', 'id_alias', 'ai_usage']
export const wipeUser = async (user: string) => { await (await db()).batch(OWNED.map(t => ({ sql: `DELETE FROM ${t} WHERE user_id=?`, args: [user] })), 'write') }

let ready: { url: string; client: Promise<Client> } | null = null
export function db(): Promise<Client> {
  const url = env('TURSO_DATABASE_URL')
  if (ready?.url !== url) {
    const client = init(createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined }))
    client.catch(() => { ready = null })
    ready = { url, client }
  }
  return ready!.client
}
async function init(c: Client): Promise<Client> {
  await c.batch(SERVER_SCHEMA, 'write')
  return c
}

function validate(r: SyncRequest) {
  const bad = (m: string) => new HttpError(400, m)
  if (!r || typeof r.device !== 'string' || !r.device || r.device === SERVER || r.device.length > 80) throw bad('Dispositivo inválido.')
  if (!Number.isSafeInteger(r.cursor) || r.cursor < 0) throw bad('Cursor inválido.')
  if (!Array.isArray(r.push) || r.push.length > 2000) throw bad('Cambios inválidos.')
  const scalar = (v: unknown) => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))
  for (const c of r.push) {
    const t = Array.isArray(c) && typeof c[0] === 'string' && Object.hasOwn(TABLES, c[0]) ? TABLES[c[0]] : null
    if (!t || typeof c[1] !== 'string') throw bad('Tabla no permitida.')
    let pk: unknown
    try { pk = JSON.parse(c[1]) } catch { throw bad('Clave inválida.') }
    if (!Array.isArray(pk) || pk.length !== t.pk.length || !pk.every(v => v !== null && scalar(v))) throw bad('Clave inválida.')
    if (c[2] !== null && (!Array.isArray(c[2]) || c[2].length !== t.cols.length || !c[2].every(scalar) || t.pk.some((k, i) => c[2]![t.cols.indexOf(k)] !== (pk as unknown[])[i]))) throw bad('Fila inválida.')
  }
}
const logSQL = 'INSERT OR REPLACE INTO sync_log(user_id,tbl,pk,device) SELECT ?,?,value,? FROM json_each(?)'

async function push(c: Client, user: string, device: string, changes: Change[]) {
  const last = new Map(changes.map(x => [x[0] + x[1], x]))
  const { up, del } = group([...last.values()]), merges: Merge[] = [], stmts: InStatement[] = []
  const log = (t: string, who: string, keys: string[]) => { if (keys.length) stmts.push({ sql: logSQL, args: [user, t, who, JSON.stringify(keys)] }) }
  for (const t of Object.keys(NAMED)) {
    const incoming = up.get(t)
    if (!incoming) continue
    // Un identificador ya fusionado no vuelve a crearse.
    const old = await c.execute({ sql: 'SELECT old FROM id_alias WHERE user_id=? AND tbl=? AND old IN (SELECT json_extract(value,\'$[0]\') FROM json_each(?))', args: [user, t, pks(incoming)] })
    const gone = new Set(old.rows.map(r => Number(r.old))), alive = incoming.filter(x => !gone.has(JSON.parse(x[1])[0]))
    log(t, SERVER, incoming.filter(x => !alive.includes(x)).map(x => x[1]))
    const found = await c.execute({ sql: `SELECT id,name FROM ${t} WHERE user_id=? AND name IN (SELECT value FROM json_each(?))`, args: [user, JSON.stringify(alive.map(x => x[2]![1]))] })
    const deleted = new Set((del.get(t) ?? []).map(x => JSON.parse(x[1])[0]))
    const m = mergeNames(t, alive, found.rows.map(r => [Number(r.id), String(r.name)] as [number, string]).filter(([id]) => !deleted.has(id)))
    up.set(t, m.rows)
    merges.push(...m.merges)
  }
  for (const [t, x] of del) {
    stmts.push({ sql: deleteSQL(t, true), args: [pks(x), user] })
    log(t, device, x.map(y => y[1]))
  }
  for (const { tbl, loser, winner } of merges) {
    stmts.push({ sql: 'INSERT OR REPLACE INTO id_alias(user_id,tbl,old,new) VALUES(?,?,?,?)', args: [user, tbl, loser, winner] },
      { sql: 'UPDATE id_alias SET new=? WHERE user_id=? AND tbl=? AND new=?', args: [winner, user, tbl, loser] }, { sql: `DELETE FROM ${tbl} WHERE user_id=? AND id=?`, args: [user, loser] })
  }
  const fat = up.get('fat_estimates')?.filter(x => x[2]![3] === 1)
  if (fat?.length) stmts.push({ sql: unselectSQL(true), args: [pks(fat), user] })
  for (const [t, x] of up) {
    if (!x.length) continue
    if (NAMED[t]) stmts.push({ sql: freeNamesSQL(t, true), args: [pks(x), user] })
    stmts.push({ sql: upsertSQL(t, true), args: [values(x), user] })
    log(t, device, x.map(y => y[1]))
  }
  for (const [t, [child, col]] of Object.entries(NAMED)) {
    if (!up.has(child) && !merges.some(m => m.tbl === t)) continue
    const where = `WHERE user_id=?1 AND ${col} IN (SELECT old FROM id_alias WHERE user_id=?1 AND tbl='${t}')`
    stmts.push({ sql: `INSERT OR REPLACE INTO sync_log(user_id,tbl,pk,device) SELECT ?1,'${child}',json_array(id),'${SERVER}' FROM ${child} ${where}`, args: [user] },
      { sql: `UPDATE ${child} SET ${col}=(SELECT new FROM id_alias WHERE user_id=?1 AND tbl='${t}' AND old=${col}) ${where}`, args: [user] })
  }
  for (const m of merges) log(m.tbl, SERVER, [m.loser, m.winner].map(id => JSON.stringify([id])))
  if (stmts.length) await c.batch(stmts, 'write')
}

export async function sync(c: Client, user: string, r: SyncRequest): Promise<SyncResponse> {
  validate(r)
  if (r.push.length) await push(c, user, r.device, r.push)
  const [page, max] = await c.batch([
    { sql: 'SELECT seq,tbl,pk FROM sync_log WHERE user_id=? AND seq>? AND device<>? ORDER BY seq LIMIT ?', args: [user, r.cursor, r.device, PAGE] },
    { sql: 'SELECT COALESCE(MAX(seq),0) AS n FROM sync_log WHERE user_id=?', args: [user] }], 'read')
  // Una base nueva o restaurada tiene un registro más corto que el cursor del teléfono.
  if (Number(max.rows[0].n) < r.cursor) return { cursor: 0, more: true, rows: [], reset: true }
  const order = page.rows.map(x => ({ seq: Number(x.seq), tbl: String(x.tbl), pk: String(x.pk) }))
  const tables = [...new Set(order.map(o => o.tbl))].filter(t => TABLES[t])
  const data = new Map<string, Change[2]>()
  if (tables.length) {
    const res = await c.batch(tables.map(t => ({ sql: readSQL(t, true), args: [`[${order.filter(o => o.tbl === t).map(o => o.pk).join(',')}]`, user] })), 'read')
    res.forEach((rs, i) => {
      const pk = order.filter(o => o.tbl === tables[i])
      rs.rows.forEach((row, j) => data.set(tables[i] + pk[j].pk, row._ok ? TABLES[tables[i]].cols.map(k => row[k] as string | number | null) : null))
    })
  }
  const rows: Change[] = []
  let bytes = 0, cursor = r.cursor
  for (const o of order) {
    const row = data.get(o.tbl + o.pk) ?? null
    bytes += JSON.stringify(row).length + o.pk.length
    if (rows.length && bytes > MAX_BYTES) return { cursor, more: true, rows }
    rows.push([o.tbl, o.pk, row])
    cursor = o.seq
  }
  const more = order.length === PAGE
  return { cursor: more ? cursor : Math.max(cursor, Number(max.rows[0].n)), more, rows }
}
