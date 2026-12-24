import { del, get, put } from '@vercel/blob'
import { binary, env, HttpError, json, secure } from './_lib/http.js'
export { OPTIONS } from './_lib/http.js'

const MAX = 4_300_000
function target(url: URL, user: string) {
  const path = url.searchParams.get('path') ?? ''
  if (!/^(fotos|ejercicios)\/[\w-]{1,120}\.(jpg|webp|png)$/.test(path)) throw new HttpError(400, 'Ruta de imagen inválida.')
  return `usuarios/${user}/${path}`
}
function imageType(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp'
  throw new HttpError(415, 'Solo se admiten imágenes JPEG, PNG o WebP.')
}

/** Las imágenes son privadas: solo salen por aquí, con la sesión de su dueño. */
export const GET = secure(async (_req, url, user) => {
  const r = await get(target(url, user), { access: 'private', token: env('BLOB_READ_WRITE_TOKEN') })
  if (!r || r.statusCode !== 200) throw new HttpError(404, 'La imagen no existe.')
  return binary(r.stream, r.blob.contentType, 'private, max-age=31536000, immutable')
})
export const PUT = secure(async (req, url, user) => {
  const path = target(url, user), token = env('BLOB_READ_WRITE_TOKEN')
  const bytes = new Uint8Array(await req.arrayBuffer())
  if (!bytes.length || bytes.length > MAX) throw new HttpError(413, 'La imagen supera el tamaño permitido.')
  const contentType = imageType(bytes)
  await put(path, new Blob([bytes], { type: contentType }), { access: 'private', token, contentType, addRandomSuffix: false, allowOverwrite: true })
  return json({ ok: true })
})
export const DELETE = secure(async (_req, url, user) => {
  await del(target(url, user), { token: env('BLOB_READ_WRITE_TOKEN') })
  return json({ ok: true })
})
