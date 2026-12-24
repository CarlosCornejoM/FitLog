export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'HttpError' }
}
export const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'set-auth-token', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Max-Age': '86400' }

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
export const binary = (body: BodyInit, type: string, cache = 'no-store') =>
  new Response(body, { headers: { ...CORS, 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } })

export function env(name: string): string {
  const v = process.env[name]?.trim()
  if (!v) throw new HttpError(503, `Falta configurar ${name} en el servidor.`)
  return v
}
type Handler = (req: Request, url: URL, user: string) => Promise<Response>
/** CORS + sesión de Better Auth + errores legibles. Los detalles internos solo van al registro del servidor. */
export const secure = (fn: Handler) => async (req: Request): Promise<Response> => {
  try {
    const { userOf } = await import('./auth.js')
    return await fn(req, new URL(req.url, 'http://localhost'), await userOf(req))
  } catch (e) {
    if ((e as Error)?.name === 'HttpError') return json({ error: (e as HttpError).message }, (e as HttpError).status)
    console.error(e)
    return json({ error: 'Error interno del servidor.' }, 500)
  }
}
export const OPTIONS = async () => new Response(null, { status: 204, headers: CORS })

export async function body<T>(req: Request, max = 4_400_000): Promise<T> {
  const text = await req.text()
  if (text.length > max) throw new HttpError(413, 'La petición es demasiado grande.')
  try { return JSON.parse(text) as T } catch { throw new HttpError(400, 'JSON inválido.') }
}
