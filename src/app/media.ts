/** Imágenes: se guardan en el teléfono y se suben a Vercel Blob cuando hay conexión. */
import exerciseGifs from '../core/datos/ejercicios-media'
import { englishName } from '../core/fuerza'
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

const EXERCISE_MEDIA_REV = '02e4fd1a676455a4a7624d8d2d96cb8e2fd59e70'
const EXERCISE_MEDIA_BASE = `https://raw.githubusercontent.com/laurentwu/open-exercises-dataset/${EXERCISE_MEDIA_REV}/media/`
const exerciseSlug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
/** Identificadores candidatos del dataset; solo se solicitan animaciones GIF. */
export function exerciseDatasetCandidates(id: number, name: string): string[] {
  return [...new Set([exerciseGifs[id], exerciseSlug(englishName(name)), exerciseSlug(name)].filter((v): v is string => !!v))]
}

export interface ExerciseDatasetEntry {
  id: string; name: string; aliases?: string[]; category: string; mechanic?: string; laterality: string
  equipment: string[]; muscles: { primary: string[]; secondary: string[] }; metrics: string[]
  variantOf?: string; steps: string[]; tips: string[]; media?: { gif?: string | null }
}
export interface ExerciseDatasetCatalog {
  exercises: ExerciseDatasetEntry[]
  byId: Map<string, ExerciseDatasetEntry>
  taxonomy: Record<string, any>
}
let exerciseDatasetCache: Promise<ExerciseDatasetCatalog> | null = null
/** Catálogo completo oficial (incluye GIF disponible, pasos, consejos y variantes). */
export function loadExerciseDataset(): Promise<ExerciseDatasetCatalog> {
  if (!exerciseDatasetCache) exerciseDatasetCache = (async () => {
    const [dataResponse, taxonomyResponse] = await Promise.all([
      fetch('https://laurentwu.github.io/open-exercises-dataset/data/en.json', { cache: 'force-cache' }),
      fetch('https://laurentwu.github.io/open-exercises-dataset/data/taxonomy.json', { cache: 'force-cache' }),
    ])
    if (!dataResponse.ok || !taxonomyResponse.ok) throw new Error('No se pudo cargar el catálogo de ejercicios.')
    const [data, taxonomy] = await Promise.all([dataResponse.json(), taxonomyResponse.json()])
    const exercises = data.exercises as ExerciseDatasetEntry[]
    return { exercises, byId: new Map(exercises.map(e => [e.id, e])), taxonomy }
  })().catch(e => { exerciseDatasetCache = null; throw e })
  return exerciseDatasetCache
}
const datasetNorm = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
/** Busca primero por ID y luego por nombre/alias inglés exacto, sin emparejamientos aproximados. */
export function findExerciseDatasetEntry(id: number, name: string, catalog: ExerciseDatasetCatalog): ExerciseDatasetEntry | undefined {
  const slugMatches = exerciseDatasetCandidates(id, name).map(slug => catalog.byId.get(slug)).filter((e): e is ExerciseDatasetEntry => !!e)
  const withGif = slugMatches.find(e => !!e.media?.gif)
  if (withGif) return withGif
  const target = datasetNorm(englishName(name))
  const matches = catalog.exercises.filter(e => datasetNorm(e.name) === target || (e.aliases ?? []).some(a => datasetNorm(a) === target))
  const matchingGif = matches.filter(e => !!e.media?.gif)
  if (matchingGif.length === 1) return matchingGif[0]
  if (matches.length === 1) return matches[0]
  return slugMatches[0]
}
export async function resolveExerciseGif(id: number, name: string): Promise<string | null> {
  try {
    const catalog = await loadExerciseDataset()
    const exercise = findExerciseDatasetEntry(id, name, catalog)
    return exercise?.media?.gif ? `https://raw.githubusercontent.com/laurentwu/open-exercises-dataset/${EXERCISE_MEDIA_REV}/${exercise.media.gif}` : null
  } catch {
    return exerciseDatasetCandidates(id, name)[0] ? `${EXERCISE_MEDIA_BASE}${exerciseDatasetCandidates(id, name)[0]}.gif` : null
  }
}

/** Imagen propia; si no existe, usa exclusivamente GIFs del Open Exercises Dataset. */
export function exerciseImage(id: number, name: string): { path?: string; urls?: string[] } | null {
  const own = st.query('SELECT path FROM exercise_images WHERE k=?', [`exercise:${name}`])[0]?.[0]
  if (own) return { path: own }
  const urls = exerciseDatasetCandidates(id, name).map(slug => `${EXERCISE_MEDIA_BASE}${slug}.gif`)
  return urls.length ? { urls } : null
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
