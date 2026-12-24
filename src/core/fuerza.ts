/** Niveles de fuerza y emparejamiento conservador con Strength Level. */
import DATOS from './datos/fuerza.json'
import TERMINOS from './datos/videos.json'
import type { ISO } from './fechas'
import { casefold, stripMarks } from './py'
import * as st from './storage'

export const LEVELS = ['Principiante', 'Novato', 'Intermedio', 'Avanzado', 'Élite']
export const PAGE = 'https://strengthlevel.com/strength-standards'
interface Item { name: string; slug: string; equipment: string; aliases: string[]; url: string; measure?: string }
export const INDEX = DATOS.indice as Record<string, Item>
const TABLES = DATOS.tablas as unknown as Record<string, [string, number[][]]>

const norm = (n: string) => stripMarks(casefold(n)).replace(/[^a-z0-9]+/g, ' ').trim()

const EQUIPMENT: Record<string, RegExp> = {
  barbell: /\b(barbell|barra|barras|ez|multipower|smith|rack)\b/, dumbbell: /\b(dumbbell|dumbbells|mancuerna|mancuernas|halteres)\b/,
  cable: /\b(cable|polea|poleas|cuerda|crossover)\b/, machine: /\b(machine|maquina|maquinas|maquinaria|smith|multipower|prensa)\b/ }
const OTHER = /\b(band|bands|banda|bandas|elastico|elasticos|kettlebell|pesa rusa|pesas rusas)\b/
const FEATURES = [/\b(incline|inclinado|inclinada)\b/, /\b(decline|declinado|declinada|declinadas)\b/, /\b(seated|sentado|sentada|sentadas|sentados)\b/,
  /\b(lying|tumbado|tumbada|acostado|acostada)\b/, /\b(front|frontal)\b/, /\bsumo\b/, /\b(romanian|rumano|rumana)\b/, /\b(bulgarian|bulgara|bulgaro)\b/,
  /\b(unilateral|one arm|single arm|una mano|un brazo)\b/, /\b(neutral|neutro|neutra)\b/, /\b(reverse|inverso|inversa|inversas)\b/,
  /\b(close grip|agarre cerrado|cerrado|cerrada)\b/, /\b(smith|multipower)\b/]
const features = (n: string) => FEATURES.map(r => (r.test(n) ? 1 : 0)).join('')
const conflict = (n: string, expected: string) => OTHER.test(n) || Object.entries(EQUIPMENT).some(([m, r]) => m !== expected && r.test(n))

const ALIASES = (() => {
  const out = new Map<string, string>(), ambiguous = new Set<string>()
  for (const [slug, it] of Object.entries(INDEX)) {
    const n = it.name, e = it.equipment
    const names = [n, ...(e === 'barbell' ? ['barbell ' + n, n + ' barbell'] : e === 'dumbbell' ? ['dumbbell ' + n, n + ' with dumbbells'] : e === 'cable' || e === 'machine' ? [`${e} ${n}`] : []), ...it.aliases]
    for (const a of names.map(norm)) {
      if (!a) continue
      if (out.has(a) && out.get(a) !== slug) ambiguous.add(a)
      else out.set(a, slug)
    }
  }
  ambiguous.forEach(a => out.delete(a))
  return out
})()

/** difflib.SequenceMatcher(None, a, b).ratio() */
export function ratio(a: string, b: string): number {
  const matches = (al: number, ah: number, bl: number, bh: number): number => {
    let bi = al, bj = bl, size = 0, prev = new Map<number, number>()
    for (let i = al; i < ah; i++) {
      const cur = new Map<number, number>()
      for (let j = bl; j < bh; j++) if (a[i] === b[j]) {
        const k = (prev.get(j - 1) ?? 0) + 1
        cur.set(j, k)
        if (k > size) { bi = i - k + 1; bj = j - k + 1; size = k }
      }
      prev = cur
    }
    return size ? size + matches(al, bi, bl, bj) + matches(bi + size, ah, bj + size, bh) : 0
  }
  return a.length + b.length ? (2 * matches(0, a.length, 0, b.length)) / (a.length + b.length) : 1
}

const memo = new Map<string, string | null>()
export function exerciseStandard(name: string): string | null {
  const n = norm(name)
  if (!n) return null
  if (ALIASES.has(n)) return ALIASES.get(n)!
  if (memo.has(n)) return memo.get(n)!
  const f = features(n), found: [number, string][] = []
  for (const [alias, slug] of ALIASES) {
    if (alias[0] !== n[0] || Math.abs(n.length - alias.length) > 3 || conflict(n, INDEX[slug].equipment) || f !== features(alias)) continue
    const s = ratio(n, alias)
    if (s >= 0.955) found.push([s, slug])
  }
  found.sort((x, y) => y[0] - x[0] || (x[1] < y[1] ? 1 : -1))
  const result = found.length && (found.length === 1 || found[0][0] > found[1][0] + 0.04) ? found[0][1] : null
  memo.set(n, result)
  return result
}

export function matchFor(id: number, name: string): string | null {
  const o = st.getSetting(`strengthlevel_match:${id}`)
  return o === '-' ? null : INDEX[o] ? o : exerciseStandard(name)
}

export function interpolate(rows: number[][] | undefined, bodyweight: number | null): number[] {
  if (!rows?.length || !bodyweight || bodyweight < rows[0][0] || bodyweight > rows[rows.length - 1][0]) return []
  const i = rows.findIndex(r => r[0] >= bodyweight), b = rows[i]
  if (b[0] === bodyweight) return b.slice(1, 6)
  const a = rows[i - 1], f = (bodyweight - a[0]) / (b[0] - a[0])
  return [1, 2, 3, 4, 5].map(j => a[j] + f * (b[j] - a[j]))
}
export const thresholds = (slug: string | null, bodyweight: number | null) => (st.getSetting('strengthlevel_gender', 'male') === 'female' ? [] : interpolate(slug ? TABLES[slug]?.[1] : undefined, bodyweight))

export function levelFor(rm: number, bounds: number[]): [string | null, number | null] {
  if (!bounds.length) return [null, null]
  let i = -1
  bounds.forEach((b, j) => { if (rm >= b) i = j })
  return [i >= 0 ? LEVELS[i] : 'Bajo principiante', i < 4 ? bounds[i + 1] : null]
}
export const lastBodyweight = (): [number, ISO] | [null, null] =>
  (st.query('SELECT w,date FROM body WHERE w IS NOT NULL AND w>0 ORDER BY date DESC LIMIT 1')[0] as any) ?? [null, null]

export function englishName(name: string): string {
  const raw = name.trim(), n = norm(raw), slug = exerciseStandard(raw)
  if (slug) return INDEX[slug].name
  const exact = (DATOS.ingles as Record<string, string>)[n]
  if (exact) return exact
  const title = (s: string) => s.toLowerCase().replace(/[a-z]+/g, w => w[0].toUpperCase() + w.slice(1))
  for (const [es, en] of DATOS.frases) {
    if (!n.includes(es)) continue
    const tail = n.split(es).join(' ').trim()
    const eq = tail.includes('mancuerna') ? 'dumbbell ' : tail.includes('barra') ? 'barbell ' : tail.includes('polea') ? 'cable ' : tail.includes('maquina') ? 'machine ' : ''
    const pre = tail.includes('inclinado') && !en.includes('incline') ? 'incline ' : tail.includes('sentado') && !en.includes('seated') ? 'seated ' : ''
    return title((pre + eq + en).trim())
  }
  const tokens = DATOS.tokens as Record<string, string>
  return title(n.split(' ').map(t => tokens[t] ?? t).join(' ')) || raw
}
export const strengthUrl = (id: number, name: string) => {
  const slug = matchFor(id, name)
  return slug ? INDEX[slug].url : 'https://www.google.com/search?q=' + encodeURIComponent(`site:strengthlevel.com/strength-standards/ "${englishName(name).slice(0, 120)}"`)
}

// ── Videos de técnica ───────────────────────────────────────────────────────

export function youtubeUrl(value: string): string | null {
  const v = value.trim(), ok = (id?: string | null) => (id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null)
  if (/^[\w-]{11}$/.test(v)) return ok(v)
  try {
    const u = new URL(v), host = u.hostname.toLowerCase(), parts = u.pathname.split('/').filter(Boolean)
    if (!/^https?:$/.test(u.protocol) || u.username || u.port) return null
    if (host === 'youtu.be' || host === 'www.youtu.be') return parts.length === 1 ? ok(parts[0]) : null
    if (!/^((www|m)\.)?youtube\.com$|^(www\.)?youtube-nocookie\.com$/.test(host)) return null
    if (parts.length === 1 && parts[0] === 'watch') return ok(u.searchParams.get('v'))
    return parts.length === 2 && ['embed', 'shorts', 'live'].includes(parts[0]) ? ok(parts[1]) : null
  } catch { return null }
}
export function videoFor(id: number, name: string): { url: string; saved: boolean } {
  const own = youtubeUrl(st.getSetting(`exercise_technique_video:${id}`))
  if (own) return { url: own, saved: true }
  try {
    const url = youtubeUrl(JSON.parse(st.getSetting(`exercise_technique_autodetected:${id}`)).url)
    if (url) return { url, saved: true }
  } catch { /* sin video detectado */ }
  let v = stripMarks(name).toLowerCase().trim().replace(/\s+/g, ' ')
  for (const [es, en] of Object.entries(TERMINOS).sort((a, b) => b[0].length - a[0].length)) v = v.replace(new RegExp(`(?<!\\w)${es}(?!\\w)`, 'g'), en)
  return { url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`Jeff Nippard ${v.replace(/\s+/g, ' ').trim()} exercise form`), saved: false }
}

/** Tablas «By Bodyweight» (hombres, mujeres) de una ficha de Strength Level. */
export function parseStandards(html: string): number[][][] {
  const text = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ').trim(), out: number[][][] = []
  for (const [, table] of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tr>|$)/gi)].map(r => [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)(?=<t[hd]\b|<\/t[hd]>|$)/gi)].map(c => text(c[1])))
    const h = rows.slice(0, 5).findIndex(r => /bw|bodyweight/i.test(r[0] ?? '') && ['beg', 'nov', 'int', 'adv', 'elite'].every(t => r.join(' ').toLowerCase().includes(t)))
    if (h < 0) continue
    const nums = rows.slice(h + 1).map(r => r.map(c => { const m = /[-+]?\d+(?:[.,]\d+)?/.exec(c); return m ? Number(m[0].replace(',', '.')) : NaN }).slice(0, 6))
      .filter(r => r.length === 6 && r.every(Number.isFinite) && r[0] > 0 && r[0] <= 300 && r.slice(1).every((v, i) => v >= 0 && (!i || r[i] <= v))).sort((a, b) => a[0] - b[0])
    if (nums.length >= 2 && nums.every((r, i) => !i || nums[i - 1][0] < r[0])) out.push(nums)
  }
  if (!out.length) throw new Error('La página de Strength Level no contiene una tabla reconocible.')
  return out
}
