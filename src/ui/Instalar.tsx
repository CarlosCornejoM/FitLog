import { useSyncExternalStore } from 'react'
let event: any = null
const subs = new Set<() => void>(), set = (e: any) => { event = e; subs.forEach(f => f()) }
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); set(e) })
window.addEventListener('appinstalled', () => set(null))
export const useInstall = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => event !== null)
export const install = () => { event?.prompt(); set(null) }
