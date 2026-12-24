import { LibsqlDialect } from '@libsql/kysely-libsql'
import { list, del } from '@vercel/blob'
import { betterAuth } from 'better-auth'
import { bearer } from 'better-auth/plugins'
import { db, wipeUser } from './db.js'
import { env, HttpError } from './http.js'

/** Origen del WebView de Capacitor. */
const APP_ORIGINS = ['https://localhost', 'capacitor://localhost']
/** Orígenes web admitidos: los dominios de este proyecto en Vercel o, fuera de Vercel, cualquier puerto local. */
const webOrigins = () => (process.env.VERCEL ? [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map(h => `https://${h}`) : ['http://localhost:*', 'http://127.0.0.1:*'])
export function baseURL(): string {
  const host = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL
  return process.env.BETTER_AUTH_URL?.trim() || (host ? `https://${host}` : 'http://localhost:5173')
}
async function wipeImages(user: string) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  if (!token) return
  let cursor: string | undefined
  do {
    const page = await list({ prefix: `usuarios/${user}/`, token, cursor })
    if (page.blobs.length) await del(page.blobs.map(b => b.url), { token })
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
}
async function create() {
  const secret = env('BETTER_AUTH_SECRET'), client = await db()
  if (secret.length < 32) throw new HttpError(503, 'BETTER_AUTH_SECRET debe tener al menos 32 caracteres.')
  return betterAuth({
    appName: 'FitLog', secret, baseURL: baseURL(), trustedOrigins: [...APP_ORIGINS, ...webOrigins()],
    database: { dialect: new LibsqlDialect({ client: client as never }), type: 'sqlite' },
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    session: { expiresIn: 60 * 60 * 24 * 60, updateAge: 60 * 60 * 24 },
    // Las funciones de Vercel no comparten memoria: el límite de intentos vive en Turso.
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60, customRules: { '/sign-in/email': { window: 60, max: 5 }, '/sign-up/email': { window: 3600, max: 5 } } },
    user: { deleteUser: { enabled: true, beforeDelete: async u => { await wipeImages(u.id); await wipeUser(u.id) } } },
    plugins: [bearer()], telemetry: { enabled: false },
  })
}
type Auth = Awaited<ReturnType<typeof create>>
let current: { key: string; auth: Promise<Auth> } | null = null
export function auth(): Promise<Auth> {
  const key = [process.env.TURSO_DATABASE_URL, process.env.BETTER_AUTH_SECRET].join('|')
  if (current?.key !== key) {
    const a = create()
    a.catch(() => { current = null })
    current = { key, auth: a }
  }
  return current!.auth
}
export async function userOf(req: Request): Promise<string> {
  const s = await (await auth()).api.getSession({ headers: req.headers })
  if (!s) throw new HttpError(401, 'Inicia sesión para continuar.')
  return s.user.id
}
