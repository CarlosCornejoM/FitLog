/** Equivalentes exactos de la aritmética y el formato de Python usados por FitLog. */

const digitsOf = (x: number) => {
  const [m, e = '0'] = Math.abs(x).toString().split('e')
  const [i, f = ''] = m.split('.')
  let digits = (i + f).replace(/^0+/, '')
  return { digits: digits || '0', exp: Number(e) - f.length }
}

/** Decimal(repr(x)).quantize(1e-places, ROUND_HALF_UP) como texto. */
function quantizeHalfUp(value: number, places: number): string {
  const { digits, exp } = digitsOf(value)
  let n = BigInt(digits)
  const shift = exp + places
  if (shift >= 0) n *= 10n ** BigInt(shift)
  else {
    const d = 10n ** BigInt(-shift)
    const q = n / d
    n = (n % d) * 2n >= d ? q + 1n : q
  }
  let s = n.toString()
  if (places > 0) {
    s = s.padStart(places + 1, '0')
    s = s.slice(0, -places) + '.' + s.slice(-places)
  } else if (places < 0) s = n === 0n ? '0' : s + '0'.repeat(-places)
  return (value < 0 ? '-' : '') + s
}

const adjusted = (x: number) => {
  const { digits, exp } = digitsOf(x)
  return digits.length - 1 + exp
}

export function roundSignificant(value: number, digits = 2): number {
  if (!Number.isFinite(value)) throw new Error(`No se pudo redondear el valor ${value}.`)
  return value === 0 ? 0 : Number(quantizeHalfUp(value, digits - 1 - adjusted(value)))
}

export function roundDecimalPlaces(value: number, places = 2): number {
  if (!Number.isFinite(value)) throw new Error(`No se pudo redondear el valor ${value}.`)
  return Number(quantizeHalfUp(value, places))
}

export function formatDecimalPlaces(value: number, places = 2, trim = true): string {
  const text = quantizeHalfUp(value, places)
  return trim && text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

export function formatSignificant(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return String(value)
  return value === 0 ? '0' : quantizeHalfUp(value, digits - 1 - adjusted(value))
}

/** f"{x:.nf}" */
export function fixed(x: number, n: number): string {
  const a = Math.abs(x)
  let s = a.toFixed(n)
  // toFixed resuelve los empates exactos hacia arriba; Python, hacia el par.
  const long = a.toFixed(Math.min(100, n + 30))
  const tail = n === 0 ? long.split('.')[1] : long.slice(long.length - 30)
  if (/^50*$/.test(tail) && Number(s[s.length - 1]) % 2 === 1) s = long.slice(0, long.length - 30).replace(/\.$/, '')
  return (x < 0 || Object.is(x, -0) ? '-' : '') + s
}

/** round(x, n) de Python: valor binario exacto, empates al par. */
export function round(x: number, n = 0): number {
  if (!Number.isFinite(x)) return x
  return Number(fixed(x, n))
}

/** f"{x:g}" */
export function g(x: number): string {
  if (x === 0) return '0'
  let e = Number(x.toExponential(5).split('e')[1])
  const v = e <= 5 ? round(x, 5 - e) : Number(x.toPrecision(6))
  e = Number(v.toExponential().split('e')[1])
  if (e < -4 || e >= 6) {
    const [m, ex] = v.toExponential(5).split('e')
    const n = Number(ex)
    return `${m.replace(/\.?0+$/, '')}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
  }
  return String(v)
}

export const signed = (x: number, n: number) => (x >= 0 ? '+' : '') + fixed(x, n)

/** sum() de Python 3.12+: suma compensada de Neumaier. */
export function sum(values: Iterable<number>): number {
  let s = 0, c = 0
  for (const x of values) {
    const t = s + x
    c += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s
    s = t
  }
  return s + c
}
export const mean = (v: number[]) => sum(v) / v.length
export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b), m = v.length >> 1
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}
export function std(v: number[]): number {
  const m = mean(v)
  return Math.sqrt(sum(v.map(x => (x - m) ** 2)) / v.length)
}
/** np.interp con extremos constantes. */
export function interp(x: number, xs: number[], ys: number[]): number {
  if (x <= xs[0]) return ys[0]
  const n = xs.length - 1
  if (x >= xs[n]) return ys[n]
  let i = 0
  while (xs[i + 1] <= x) i++
  return xs[i] === x ? ys[i] : ((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])) * (x - xs[i]) + ys[i]
}

export function fnum(value: unknown): number {
  const t = String(value).trim().replace(/,/g, '.')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) throw new Error(`Introduce un número válido.`)
  return Number(t)
}

export const casefold = (s: string) => s.toLowerCase().replace(/ß/g, 'ss')
export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const stripMarks = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '')
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
