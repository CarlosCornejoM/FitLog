import { Capacitor } from '@capacitor/core'

export interface Account { id: string; name: string; email: string; token?: string }
const KEY = 'fitlog.cuenta', native = Capacitor.isNativePlatform()
/** En la web la API vive en el mismo dominio; la app instalada usa la dirección compilada. */
const BASE = native ? (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '') : ''

export function account(): Account | null { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const setAccount = (a: Account | null) => (a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY))
export const configured = () => account() !== null

let expired: () => void = () => {}
export const onExpired = (fn: () => void) => { expired = fn }

async function request(path: string, init: RequestInit, timeout: number): Promise<Response> {
  if (native && !BASE) throw new Error('Esta versión de la app se compiló sin VITE_API_URL.')
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout), token = account()?.token
  try {
    // La web usa la cookie httpOnly; la app instalada, un token (su origen es distinto al del servidor).
    return await fetch(BASE + path, { ...init, signal: ctl.signal, credentials: native ? 'omit' : 'same-origin', headers: { ...(init.headers as Record<string, string>), ...(native && token ? { Authorization: `Bearer ${token}` } : {}) } })
  } catch {
    throw new Error(navigator.onLine === false ? 'Sin conexión a internet.' : ctl.signal.aborted ? 'El servidor tardó demasiado.' : 'No se pudo conectar con el servidor.')
  } finally { clearTimeout(timer) }
}
export async function api(path: string, init: RequestInit = {}, timeout = 60_000): Promise<Response> {
  const r = await request(path, init, timeout)
  if (r.ok) return r
  if (r.status === 401) expired()
  const message = await r.json().then(d => d.error, () => '')
  throw Object.assign(new Error(message || `El servidor respondió ${r.status}.`), { status: r.status })
}
const JSON_TYPE = { 'Content-Type': 'application/json' }
export const post = async <T,>(path: string, data: unknown, timeout?: number): Promise<T> => (await api(path, { method: 'POST', body: JSON.stringify(data), headers: JSON_TYPE }, timeout)).json()

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Correo o contraseña incorrectos.', USER_ALREADY_EXISTS: 'Ya existe una cuenta con ese correo.', USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Ya existe una cuenta con ese correo.',
  INVALID_EMAIL: 'Escribe un correo válido.', PASSWORD_TOO_SHORT: 'La contraseña necesita al menos 8 caracteres.', PASSWORD_TOO_LONG: 'La contraseña es demasiado larga.', INVALID_PASSWORD: 'La contraseña no es correcta.' }
export async function authCall(route: string, data: unknown): Promise<any> {
  const r = await request('/api/auth/' + route, { method: 'POST', body: JSON.stringify(data), headers: JSON_TYPE }, 30_000), out = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(MESSAGES[out?.code] ?? (r.status === 429 ? 'Demasiados intentos. Espera un momento.' : r.status === 404 ? 'El servidor no está disponible.' : out?.message || 'No se pudo completar.'))
  const token = r.headers.get('set-auth-token')
  if (out?.user) setAccount({ id: out.user.id, name: out.user.name, email: out.user.email, ...(native && token ? { token } : {}) })
  return out
}
