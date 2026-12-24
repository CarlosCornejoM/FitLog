/** Imágenes: se guardan en el teléfono y se suben a Vercel Blob cuando hay conexión. */
import catalogo from '../core/datos/catalogo'
import exerciseGifs from '../core/datos/ejerciciosGif'
import type { ISO } from '../core/fechas'
import * as st from '../core/storage'
import { idb } from './idb'
import { api, configured } from './red'

const MAX_SIDE = 2400, MAX_BYTES = 4_000_000
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(16).padStart(2, '0')).join('')

/** Corrige la orientación, limita el lado a 2400 px y comprime a JPEG. */
export async function prepare(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image()
      i.onload = () => ok(i)
      i.onerror = () => fail(new Error('No se pudo leer la imagen.'))
      i.src = url
    })
    for (const [side, quality] of [[MAX_SIDE, 0.92], [MAX_SIDE, 0.8], [1800, 0.8], [1200, 0.75]]) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.naturalWidth * k))
      c.height = Math.max(1, Math.round(img.naturalHeight * k))
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      const out = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', quality))
      if (out && out.size <= MAX_BYTES) return out
    }
    throw new Error('La imagen es demasiado grande.')
  } finally { URL.revokeObjectURL(url) }
}

async function store(folder: 'fotos' | 'ejercicios', prefix: string, blob: Blob): Promise<string> {
  const path = `${folder}/${prefix}${random()}.jpg`
  await idb.set('imagenes', path, blob)
  await idb.set('cola', path, 'subir')
  return path
}
async function discard(path?: string) {
  if (!path) return
  await idb.del('imagenes', path)
  await idb.set('cola', path, 'borrar')
}

export const photos = () => st.query('SELECT date,label,path FROM progress_photos ORDER BY date DESC') as [ISO, string, string][]
/** Una foto por fecha: la nueva reemplaza a la anterior. */
export async function savePhoto(date: ISO, blob: Blob, ready = false) {
  const path = await store('fotos', date + '-', ready ? blob : await prepare(blob)), old = st.query('SELECT path FROM progress_photos WHERE date=?', [date])[0]?.[0]
  st.execute("INSERT OR REPLACE INTO progress_photos(date,label,path) VALUES(?,'',?)", [date, path])
  await discard(old)
}
export async function deletePhoto(date: ISO) {
  const old = st.query('SELECT path FROM progress_photos WHERE date=?', [date])[0]?.[0]
  st.execute('DELETE FROM progress_photos WHERE date=?', [date])
  await discard(old)
}
export async function saveExerciseImage(name: string, blob: Blob, ready = false) {
  const k = `exercise:${name}`, path = await store('ejercicios', '', ready ? blob : await prepare(blob)), old = st.query('SELECT path FROM exercise_images WHERE k=?', [k])[0]?.[0]
  st.execute('INSERT OR REPLACE INTO exercise_images(k,path) VALUES(?,?)', [k, path])
  await discard(old)
}
export async function deleteExerciseImage(name: string) {
  const k = `exercise:${name}`, old = st.query('SELECT path FROM exercise_images WHERE k=?', [k])[0]?.[0]
  st.execute('DELETE FROM exercise_images WHERE k=?', [k])
  await discard(old)
}

const LAST = catalogo.exs[catalogo.exs.length - 1][0], NONE = new Set(catalogo.sinImagen)
const DATASET_MEDIA = 'https://raw.githubusercontent.com/laurentwu/open-exercises-dataset/main/media/'
/**
 * Prioridad: imagen personalizada > GIF animado > catálogo WebP antiguo.
 * Si no hay ninguna imagen, devuelve una búsqueda de Google Imágenes como
 * acceso manual; los resultados externos no se incrustan automáticamente.
 */
export function exerciseImage(id: number, name: string): { path?: string; url?: string; fallbackUrl?: string; searchUrl: string } {
  const own = st.query('SELECT path FROM exercise_images WHERE k=?', [`exercise:${name}`])[0]?.[0]
  const searchUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(name + ' ejercicio')}`
  if (own) return { path: own, searchUrl }
  const oldUrl = id >= 1 && id <= LAST && !NONE.has(id) ? `./catalogo/${id}.webp` : undefined
  const gif = exerciseGifs[id]
  if (gif) return { url: DATASET_MEDIA + gif + '.gif', fallbackUrl: oldUrl, searchUrl }
  return { url: oldUrl, searchUrl }
}

const urls = new Map<string, Promise<string>>()
/** URL local de una imagen de Blob; se descarga una vez y queda en caché. */
export function imageUrl(path: string): Promise<string> {
  let p = urls.get(path)
  if (!p) {
    p = (async () => {
      let blob = await idb.get<Blob>('imagenes', path)
      if (!blob) {
        blob = await (await api('/api/images?path=' + encodeURIComponent(path))).blob()
        await idb.set('imagenes', path, blob)
      }
      return URL.createObjectURL(blob)
    })()
    urls.set(path, p)
    p.catch(() => urls.delete(path))
  }
  return p
}

export const queued = async () => (await idb.keys('cola')).length
/** Sube y borra lo pendiente. Un fallo deja el resto en la cola. */
export async function flushImages() {
  if (!configured()) return
  for (const key of await idb.keys('cola')) {
    const path = String(key), op = await idb.get<string>('cola', path), url = '/api/images?path=' + encodeURIComponent(path)
    if (op === 'subir') {
      const blob = await idb.get<Blob>('imagenes', path)
      if (blob) await api(url, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } }, 120_000)
    } else await api(url, { method: 'DELETE' })
    if ((await idb.get('cola', path)) === op) await idb.del('cola', path)
  }
}
