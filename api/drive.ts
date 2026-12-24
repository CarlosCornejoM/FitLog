import { binary, HttpError, json, secure } from './_lib/http.js'
export { OPTIONS } from './_lib/http.js'

const ID = /^[\w-]{10,120}$/
const MAX_ZIP = 40 * 1024 * 1024
const fetchDrive = (url: string) => fetch(url, { signal: AbortSignal.timeout(45_000), headers: { 'Accept-Language': 'en' } }).catch(() => { throw new HttpError(502, 'Google Drive no respondió.') })
const text = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()

export function parseFolder(html: string) {
  return html.split(/class="flip-entry"/).slice(1).flatMap(e => {
    const id = /\/file\/d\/([\w-]+)/.exec(e)?.[1] ?? /[?&]id=([\w-]+)/.exec(e)?.[1]
    const name = text(/class="flip-entry-title"[^>]*>([\s\S]*?)<\/div>/.exec(e)?.[1] ?? '')
    const modified = text(/class="flip-entry-last-modified"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/.exec(e)?.[1] ?? /class="flip-entry-last-modified"[^>]*>([\s\S]*?)<\/div>/.exec(e)?.[1] ?? '')
    return id && ID.test(id) && /\.zip$/i.test(name) ? [{ id, name, modified }] : []
  })
}
/** ?folder=ID lista los ZIP de una carpeta pública; ?file=ID descarga uno. */
export const GET = secure(async (_req, url) => {
  const folder = url.searchParams.get('folder'), file = url.searchParams.get('file')
  if (folder && ID.test(folder)) {
    const r = await fetchDrive(`https://drive.google.com/embeddedfolderview?id=${folder}`)
    if (!r.ok) throw new HttpError(502, 'No se pudo abrir la carpeta. Compruébala: debe ser pública («cualquier persona con el enlace»).')
    return json({ files: parseFolder(await r.text()) })
  }
  if (file && ID.test(file)) {
    const r = await fetchDrive(`https://drive.usercontent.google.com/download?id=${file}&export=download&confirm=t`)
    if (!r.ok || !r.body || /text\/html/.test(r.headers.get('content-type') ?? '')) throw new HttpError(502, 'Google Drive no permitió descargar el archivo.')
    if (Number(r.headers.get('content-length') ?? 0) > MAX_ZIP) throw new HttpError(413, 'El respaldo supera los 40 MB.')
    return binary(r.body, 'application/zip')
  }
  throw new HttpError(400, 'Falta la carpeta o el archivo.')
})
