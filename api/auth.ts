import { auth } from './_lib/auth.js'
import { CORS, json, type HttpError } from './_lib/http.js'
export { OPTIONS } from './_lib/http.js'

/** vercel.json redirige /api/auth/* aquí con ?ruta=*; se reconstruye la dirección que espera Better Auth. */
async function handle(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url, 'http://localhost'), route = url.searchParams.get('ruta')
    if (route !== null) { url.pathname = `/api/auth/${route}`; url.searchParams.delete('ruta') }
    const init: RequestInit = { method: req.method, headers: req.headers }
    if (req.method !== 'GET') init.body = await req.text()
    const r = await (await auth()).handler(new Request(url, init)), headers = new Headers(r.headers)
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
    headers.set('Cache-Control', 'no-store')
    return new Response(r.body, { status: r.status, headers })
  } catch (e) {
    if ((e as Error)?.name === 'HttpError') return json({ message: (e as HttpError).message }, (e as HttpError).status)
    console.error(e)
    return json({ message: 'Error interno del servidor.' }, 500)
  }
}
export const GET = handle
export const POST = handle
