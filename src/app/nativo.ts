/** Funciones del teléfono con alternativa web. */
import { App } from '@capacitor/app'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'
import { Share } from '@capacitor/share'
import { back } from './ruta'

export const native = Capacitor.isNativePlatform()
const quiet = (p: Promise<unknown>) => { p.catch(() => {}) }
export const tap = () => { if (native) quiet(Haptics.impact({ style: ImpactStyle.Light })) }
export const success = () => { if (native) quiet(Haptics.notification({ type: NotificationType.Success })) }
export const buzz = () => { if (native) quiet(Haptics.vibrate({ duration: 700 })) }

export function installBackButton() {
  if (native) quiet(App.addListener('backButton', () => { if (!back()) App.exitApp() }))
}

/** Exporta un archivo: hoja de compartir en Android, descarga en el navegador. */
export async function saveFile(name: string, content: string | Uint8Array, type: string) {
  if (native) {
    let data = ''
    if (typeof content !== 'string') for (let i = 0; i < content.length; i += 32768) data += String.fromCharCode(...content.subarray(i, i + 32768))
    const { uri } = await Filesystem.writeFile(typeof content === 'string'
      ? { path: name, data: content, directory: Directory.Cache, encoding: Encoding.UTF8 } : { path: name, data: btoa(data), directory: Directory.Cache })
    await Share.share({ title: name, files: [uri] }).catch(e => { if (!/cancel/i.test(String(e?.message))) throw e })
    return
  }
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type })), a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const REST_ID = 7001
/** Aviso del fin del descanso aunque la app quede en segundo plano. */
export async function scheduleRest(at: Date) {
  if (!native) return
  try {
    if ((await LocalNotifications.requestPermissions()).display !== 'granted') return
    await LocalNotifications.schedule({ notifications: [{ id: REST_ID, title: 'Descanso terminado', body: 'Siguiente serie', schedule: { at, allowWhileIdle: true } }] })
  } catch { /* sin permiso: queda el aviso dentro de la app */ }
}
export const cancelRest = () => { if (native) quiet(LocalNotifications.cancel({ notifications: [{ id: REST_ID }] })) }

/** Página pública sin restricciones CORS; solo en la app instalada. */
export async function fetchPage(url: string): Promise<string> {
  const r = await CapacitorHttp.get({ url, connectTimeout: 12_000, readTimeout: 12_000, responseType: 'text' })
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
  return String(r.data)
}
