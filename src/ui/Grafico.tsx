import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { dm, dmy, ord, type ISO } from '../core/fechas'
import { nf } from './base'

export interface Line { label: string; dates: ISO[]; vals: number[]; lower?: number[] | null; upper?: number[] | null; dots?: boolean[] }
export interface Area { from: ISO; low: number[]; high: number[]; target: number[] }
const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)']

function ticks(lo: number, hi: number, n = 4) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw)!, out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6)
  return out
}
/** Líneas por fecha con cursor táctil, bandas, referencias y vista de tabla. */
export function Chart({ lines, unit = '', dec = 1, refs = [], areas = [], from }: { lines: Line[]; unit?: string; dec?: number; refs?: [number, string][]; areas?: Area[]; from?: ISO | null }) {
  const clip = useId().replace(/\W/g, ''), box = useRef<HTMLDivElement>(null), [W, setW] = useState(340), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false)
  useEffect(() => { const f = () => box.current && setW(box.current.clientWidth); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [table])
  const data = useMemo(() => lines.map(l => ({ ...l, pts: l.dates.map((d, i) => ({ d, x: ord(d), y: l.vals[i], lo: l.lower?.[i], hi: l.upper?.[i], dot: l.dots?.[i] !== false })).filter(p => Number.isFinite(p.y) && (!from || p.d >= from)) })), [lines, from])
  const all = data.flatMap(l => l.pts), H = 220, L = 42, R = 10, T = 12, B = 24
  if (!all.length) return <p className="empty">Sin datos en este intervalo.</p>
  const xs = [...new Set(all.map(p => p.x))].sort((a, b) => a - b)
  let x0 = xs[0], x1 = xs[xs.length - 1]
  if (x0 === x1) { x0 -= 3; x1 += 3 }
  const clipped = areas.map(a => ({ s: ord(a.from), a })).filter(({ s, a }) => s < x1 && s + a.low.length > x0)
  const ys = [...all.map(p => p.y), ...(data.length === 1 ? all.flatMap(p => [p.lo, p.hi]) : [])].filter((v): v is number => Number.isFinite(v as number))
  let y0 = Math.min(...ys), y1 = Math.max(...ys)
  const near = refs.filter(([v]) => v > y0 - (y1 - y0 || 1) * 1.5 && v < y1 + (y1 - y0 || 1) * 1.5)
  near.forEach(([v]) => { y0 = Math.min(y0, v); y1 = Math.max(y1, v) })
  const pad = (y1 - y0) * 0.1 || Math.max(1, Math.abs(y1) * 0.05)
  y0 = y0 >= 0 ? Math.max(0, y0 - pad) : y0 - pad
  y1 += pad
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + ((y1 - v) / (y1 - y0)) * (H - T - B)
  const path = (p: [number, number][]) => p.map(([a, b], i) => `${i ? 'L' : 'M'}${X(a).toFixed(1)} ${Y(b).toFixed(1)}`).join('')
  const move = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(), v = x0 + ((e.clientX - r.left - L) / (W - L - R)) * (x1 - x0); setAt(xs.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))) }
  const hit = at === null ? [] : data.map((l, i) => ({ l, i, p: l.pts.find(p => p.x === at) })).filter(h => h.p)
  const count = Math.min(4, xs.length), dates = [...new Set(Array.from({ length: count }, (_, i) => xs[Math.round((i * (xs.length - 1)) / Math.max(1, count - 1))]))].filter((v, i, a) => !i || X(v) - X(a[i - 1]) > 52)
  const label = (x: number) => { const d = all.find(p => p.x === x)!.d; return x1 - x0 > 300 ? d.slice(5, 7) + '/' + d.slice(2, 4) : dm(d) }
  return <div>
    {table ? <div className="scroll"><table className="table num"><thead><tr><th>Fecha</th>{data.map(l => <th key={l.label}>{l.label}{unit && ` (${unit})`}</th>)}</tr></thead>
      <tbody>{[...xs].reverse().map(x => <tr key={x}><td>{dmy(all.find(p => p.x === x)!.d)}</td>{data.map(l => <td key={l.label}>{nf(l.pts.find(p => p.x === x)?.y, dec)}</td>)}</tr>)}</tbody></table></div>
      : <div className="chart" ref={box} onPointerDown={move} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        <svg height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={lines.map(l => l.label).join(', ')}>
          <defs><clipPath id={clip}><rect x={L} y={T} width={Math.max(0, W - L - R)} height={H - T - B} /></clipPath></defs>
          {ticks(y0, y1).map(t => <g key={t}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" /><text x={L - 7} y={Y(t) + 4} textAnchor="end">{nf(t, 2)}</text></g>)}
          <g clipPath={`url(#${clip})`}>
            {clipped.map(({ s, a }) => { const n = a.low.length - 1; return <g key={a.from}><path d={path([...a.high.map((v, i) => [s + i, v] as [number, number]), ...a.low.map((_, i) => [s + n - i, a.low[n - i]] as [number, number])]) + 'Z'} fill="#fff" opacity=".055" /><path d={path(a.target.map((v, i) => [s + i, v]))} stroke="var(--faint)" fill="none" strokeWidth="1.2" /></g> })}
            {near.map(([v, n]) => <line key={n} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="6 4" />)}
            {data.map((l, i) => { const b = l.pts.filter(p => Number.isFinite(p.lo) && Number.isFinite(p.hi)); return <g key={l.label}>
              {b.length > 1 && <path d={path([...b.map(p => [p.x, p.hi!] as [number, number]), ...[...b].reverse().map(p => [p.x, p.lo!] as [number, number])]) + 'Z'} fill={COLORS[i]} opacity=".1" />}
              <path d={path(l.pts.map(p => [p.x, p.y]))} stroke={COLORS[i]} strokeWidth="2" fill="none" strokeLinejoin="round" strokeLinecap="round" />
              {l.pts.length <= 40 && l.pts.filter(p => p.dot).map(p => <circle key={p.x} cx={X(p.x)} cy={Y(p.y)} r="4" fill={COLORS[i]} stroke="var(--card)" strokeWidth="2" />)}</g> })}
          </g>
          {dates.map(x => <text key={x} x={X(x)} y={H - 5} textAnchor={X(x) < L + 20 ? 'start' : X(x) > W - 30 ? 'end' : 'middle'}>{label(x)}</text>)}
          {at !== null && <line x1={X(at)} x2={X(at)} y1={T} y2={H - B} stroke="var(--muted)" />}
          {hit.map(({ p, i }) => <circle key={i} cx={X(p!.x)} cy={Y(p!.y)} r="5" fill={COLORS[i]} stroke="var(--card)" strokeWidth="2" />)}
        </svg>
        {at !== null && hit.length > 0 && <div className="tip num" style={X(at) > W / 2 ? { right: W - X(at) + 10 } : { left: X(at) + 10 }}><div className="muted">{dmy(hit[0].p!.d)}</div>{hit.map(({ l, i, p }) => <div key={i}>{data.length > 1 && <i className="key" style={{ background: COLORS[i] }} />}<b>{nf(p!.y, dec)} {unit}</b>{data.length > 1 && <span className="muted"> {l.label}</span>}</div>)}</div>}
      </div>}
    {data.length > 1 && !table && <div className="legend">{data.map((l, i) => <span key={l.label}><i className="key" style={{ background: COLORS[i] }} />{l.label}</span>)}</div>}
    {near.map(([v, n]) => <p key={n} className="tiny muted">┄ {n}: {nf(v, dec)} {unit}</p>)}
    <button className="btn plain small" onClick={() => setTable(!table)}>{table ? 'Ver gráfico' : 'Ver tabla'}</button>
  </div>
}
