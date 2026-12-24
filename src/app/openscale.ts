import * as ba from '../core/bascula'
import * as st from '../core/storage'
import { sha256 } from '../core/series'
import { api } from './red'

export const folderId = (link: string) => /\/folders\/([\w-]{10,})/.exec(link)?.[1] ?? /[?&]id=([\w-]{10,})/.exec(link)?.[1] ?? (/^[\w-]{20,}$/.test(link.trim()) ? link.trim() : '')
/** Importa respaldos (el más reciente primero). Devuelve cuántos días se actualizaron. */
export async function importBackups(files: { name: string; data: Uint8Array }[]): Promise<number> {
  const user = st.getSetting('openscale_drive_user') || null, fresh: { name: string; sha: string; r: ReturnType<typeof ba.readOpenScale> }[] = []
  for (const f of files) { const sha = await sha256(f.data); if (!ba.isImported(sha, user)) fresh.push({ name: f.name, sha, r: ba.readOpenScale(f.data) }) }
  if (!fresh.length) return 0
  const users = [...new Set(fresh.flatMap(f => f.r.users))]
  if (!user && users.length > 1) throw new Error(`El respaldo tiene varios perfiles (${users.join(', ')}). Indica cuál importar en Ajustes → Báscula.`)
  fresh.forEach(f => ba.rememberFields(f.r.field_catalog))
  const days = ba.pickPerDay(ba.filterRecords(fresh.flatMap(f => f.r.records), ba.importSelection()), user, 'latest')
  if (user && !days.size) throw new Error(`No hay pesajes del perfil «${user}».`)
  ba.applyWeighings(days)
  fresh.forEach(f => ba.markImported(f.sha, user, f.name))
  return days.size
}
export async function syncDrive(): Promise<number> {
  const id = folderId(st.getSetting('openscale_drive_url'))
  if (!id) throw new Error('Pega el enlace público de tu carpeta de Google Drive.')
  const { files } = (await (await api('/api/drive?folder=' + id)).json()) as { files: { id: string; name: string; modified: string }[] }
  if (!files.length) throw new Error('La carpeta no tiene respaldos ZIP o no es pública.')
  const out = []
  for (const f of files.slice(0, 5)) out.push({ name: f.name, data: new Uint8Array(await (await api('/api/drive?file=' + f.id)).arrayBuffer()) })
  return importBackups(out)
}
