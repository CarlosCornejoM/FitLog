/** Generador PCG64 de numpy (default_rng) con sus mismas tablas: repite exactamente las secuencias del programa original. */
import T from './datos/azar.json'

const table = (s: string) => new Float64Array(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer)
const K = table(T.k), W = table(T.w), F = table(T.f), R = 3.6541528853610088, INV_R = 0.27366123732975828
const M128 = (1n << 128n) - 1n, M64 = (1n << 64n) - 1n, MULT = 0x2360ed051fc65da44385df649fccf645n

export class Random {
  private s: bigint; private inc: bigint; private spare: number | null = null
  constructor(seed: keyof typeof T.seeds) { [this.s, this.inc] = T.seeds[seed].map(BigInt) as [bigint, bigint] }
  private next(): bigint {
    this.s = (this.s * MULT + this.inc) & M128
    const x = ((this.s >> 64n) ^ this.s) & M64, rot = this.s >> 122n
    return ((x >> rot) | (x << (64n - rot))) & M64
  }
  private next32(): number {
    if (this.spare !== null) { const v = this.spare; this.spare = null; return v }
    const n = this.next()
    this.spare = Number(n >> 32n)
    return Number(n & 0xffffffffn)
  }
  private double = () => Number(this.next() >> 11n) / 9007199254740992
  normal(loc = 0, scale = 1): number { return loc + scale * this.standard() }
  private standard(): number {
    for (;;) {
      const r = this.next(), i = Number(r & 0xffn), abs = Number((r >> 9n) & 0xfffffffffffffn), x = (r >> 8n) & 1n ? -abs * W[i] : abs * W[i]
      if (abs < K[i]) return x
      if (i === 0) for (;;) {
        const xx = -INV_R * Math.log1p(-this.double()), yy = -Math.log1p(-this.double())
        if (yy + yy > xx * xx) return (r >> 17n) & 1n ? -(R + xx) : R + xx
      }
      if ((F[i - 1] - F[i]) * this.double() + F[i] < Math.exp(-0.5 * x * x)) return x
    }
  }
  /** Entero entre lo y hi, ambos incluidos. */
  integer(lo: number, hi: number): number {
    const n = hi - lo + 1
    if (n === 1) return lo
    let m = this.next32() * n
    const low = () => m % 4294967296
    if (low() < n) { const limit = (4294967296 - n) % n; while (low() < limit) m = this.next32() * n }
    return lo + Math.floor(m / 4294967296)
  }
}
