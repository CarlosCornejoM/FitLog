/** Fechas civiles como texto ISO (AAAA-MM-DD), sin zonas horarias. */
export type ISO = string
const DAY = 86400000

export const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export function isDate(s: unknown): s is ISO {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
export function pdate(s: unknown): ISO {
  if (!isDate(s)) throw new Error(`Fecha inválida: ${String(s)}`)
  return s
}
/** Días desde 1970-01-01. */
export const ord = (s: ISO) => Math.round(Date.parse(s + 'T00:00:00Z') / DAY)
export const fromOrd = (n: number): ISO => new Date(n * DAY).toISOString().slice(0, 10)
export const addDays = (s: ISO, n: number): ISO => fromOrd(ord(s) + n)
export const diff = (a: ISO, b: ISO) => ord(a) - ord(b)
/** Lunes = 0, como date.weekday(). */
export const weekday = (s: ISO) => (((ord(s) + 3) % 7) + 7) % 7
export const monday = (s: ISO) => addDays(s, -weekday(s))

export function localISO(d: Date): ISO {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
let fakeToday: ISO | null = null
export const setToday = (d: ISO | null) => { fakeToday = d }
export const today = (): ISO => fakeToday ?? localISO(new Date())

export const dmy = (s: ISO) => `${s.slice(8)}/${s.slice(5, 7)}/${s.slice(0, 4)}`
export const dm = (s: ISO) => `${s.slice(8)}/${s.slice(5, 7)}`
export const human = (s: ISO) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1].slice(0, 3)}`
