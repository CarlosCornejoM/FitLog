import { useSyncExternalStore } from 'react'

const read = () => window.location.hash.replace(/^#\/?/, '') || 'entreno'
const subscribe = (fn: () => void) => { window.addEventListener('hashchange', fn); return () => window.removeEventListener('hashchange', fn) }
/** Ruta actual como segmentos: #/ejercicio/12 → ['ejercicio','12'] */
export const useRoute = () => useSyncExternalStore(subscribe, read).split('/').map(decodeURIComponent)
export const go = (...p: (string | number)[]) => { window.location.hash = '/' + p.map(encodeURIComponent).join('/') }
export const replace = (...p: (string | number)[]) => {
  window.history.replaceState(null, '', '#/' + p.map(encodeURIComponent).join('/'))
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}
export const TABS = ['entreno', 'ejercicios', 'cuerpo', 'analisis']

const layers: (() => void)[] = []
/** Registra una capa (hoja, temporizador) que el botón Atrás cierra primero. */
export function pushLayer(close: () => void) {
  layers.push(close)
  return () => { const i = layers.lastIndexOf(close); if (i >= 0) layers.splice(i, 1) }
}
/** Atrás de Android. Devuelve false cuando corresponde salir de la app. */
export function back(): boolean {
  if (layers.length) { layers[layers.length - 1](); return true }
  const r = read()
  if (r === 'entreno') return false
  if (TABS.includes(r) || window.history.length <= 1) replace('entreno')
  else window.history.back()
  return true
}
