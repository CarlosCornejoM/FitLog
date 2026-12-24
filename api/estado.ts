import { db } from './_lib/db.js'
import { json, secure } from './_lib/http.js'
export { OPTIONS } from './_lib/http.js'

/** Comprueba la clave y qué servicios están configurados, sin revelar valores. */
export const GET = secure(async () => {
  let turso = false
  if (process.env.TURSO_DATABASE_URL) try { await (await db()).execute('SELECT 1'); turso = true } catch (e) { console.error(e) }
  return json({ turso, blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN), ia: Boolean(process.env.GEMINI_API_KEY) })
})
