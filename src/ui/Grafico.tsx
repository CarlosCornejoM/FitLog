import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { dm, dmy, ord, type ISO } from '../core/fechas'
import { nf, Sheet } from './base'

export interface Line { label: string; dates: ISO[]; vals: number[]; lower?: number[] | null; upper?: number[] | null; dots?: boolean[] }
export interface Area { from: ISO; low: number[]; high: number[]; target: number[] }
type View = { x0: number; x1: number; y0: number; y1: number }
type Point = { x: number; y: number }
type Gesture =
  | { kind: 'pan'; startX: number; startY: number; startView: View }
  | { kind: 'pinch'; startDistance: number; startCenter: number; startCenterY: number; startView: View }
const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)']

function ticks(lo: number, hi: number, n = 4) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw)!, out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6)
  return out
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Gráfico temporal: arrastre para desplazar, pellizco para zoom y pulsación larga para consultar ecuaciones. */
export function Chart({ lines, unit = '', dec = 1, refs = [], areas = [], from, equations = [] }: {
  lines: Line[]; unit?: string; dec?: number; refs?: [number, string][]; areas?: Area[]; from?: ISO | null; equations?: string[]
}) {
  const clip = useId().replaceAll(':', '').replaceAll('-', ''), box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(340), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false)
  const [viewState, setViewState] = useState<View | null>(null), [equationOpen, setEquationOpen] = useState(false)
  const pointers = useRef(new Map<number, Point>()), gesture = useRef<Gesture | null>(null)
  const holdTimer = useRef<number | null>(null), moved = useRef(false), held = useRef(false)

  useEffect(() => {
    const f = () => { if (box.current) setW(box.current.clientWidth) }
    f(); window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [table])
  useEffect(() => { setViewState(null); setAt(null) }, [lines, from])
  useEffect(() => () => { if (holdTimer.current !== null) window.clearTimeout(holdTimer.current) }, [])

  const data = useMemo(() => lines.map(l => ({
    ...l,
    pts: l.dates.map((d, i) => ({ d, x: ord(d), y: l.vals[i], lo: l.lower?.[i], hi: l.upper?.[i], dot: l.dots?.[i] !== false }))
      .filter(p => Number.isFinite(p.y) && (!from || p.d >= from))
  })), [lines, from])
  const all = data.flatMap(l => l.pts), xs = [...new Set(all.map(p => p.x))].sort((a, b) => a - b)
  const H = 220, L = 42, R = 10, T = 12, B = 24, plotW = Math.max(1, W - L - R), plotH = H - T - B
  if (!all.length && !refs.length) return <p className="empty">Sin datos en este intervalo.</p>
  let domainMin = xs[0] ?? 0, domainMax = xs[xs.length - 1] ?? 1
  if (domainMin === domainMax) { domainMin -= 3; domainMax += 3 }
  const domainSpan = domainMax - domainMin
  const viewX = viewState ?? { x0: domainMin, x1: domainMax }
  const { x0, x1 } = viewX
  const visible = all.filter(p => p.x >= x0 && p.x <= x1)
  const yData = visible.length ? visible : all
  const clipped = areas.map(a => ({ s: ord(a.from), a })).filter(({ s, a }) => s < x1 && s + a.low.length > x0)
  const ys = [...yData.map(p => p.y), ...(data.length === 1 ? yData.flatMap(p => [p.lo, p.hi]) : []), ...refs.map(([v]) => v)]
    .filter((v): v is number => Number.isFinite(v as number))
  let yBase0 = Math.min(...ys), yBase1 = Math.max(...ys)
  refs.forEach(([v]) => { yBase0 = Math.min(yBase0, v); yBase1 = Math.max(yBase1, v) })
  const pad = (yBase1 - yBase0) * 0.1 || Math.max(1, Math.abs(yBase1) * 0.05)
  yBase0 = yBase0 >= 0 ? Math.max(0, yBase0 - pad) : yBase0 - pad
  yBase1 += pad
  const view = viewState ? { ...viewState, x0, x1 } : { x0, x1, y0: yBase0, y1: yBase1 }
  const y0 = view.y0, y1 = view.y1
  const clampView = (v: View): View => {
    const span = Math.max(domainSpan / 1000, Math.min(v.x1 - v.x0, domainSpan * 1.2))
    const min = domainMin - domainSpan * 0.1, max = domainMax + domainSpan * 0.1
    let x0 = v.x0, x1 = x0 + span
    if (x0 < min) { x0 = min; x1 = min + span }
    if (x1 > max) { x1 = max; x0 = max - span }
    const ySpan = Math.max(1e-6, Math.min(v.y1 - v.y0, Math.max(1e-6, (yBase1 - yBase0) * 1000)))
    return { x0, x1, y0: v.y1 - ySpan, y1: v.y1 }
  }
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * plotW
  const Y = (v: number) => T + ((y1 - v) / (y1 - y0)) * (H - T - B)
  const path = (p: [number, number][]) => p.map(([a, b], i) => `${i ? 'L' : 'M'}${X(a).toFixed(1)} ${Y(b).toFixed(1)}`).join('')
  const localX = (clientX: number) => {
    const r = box.current?.getBoundingClientRect()
    return r ? (clientX - r.left) * (W / Math.max(1, r.width)) : L
  }
  const localY = (clientY: number) => {
    const r = box.current?.getBoundingClientRect()
    return r ? (clientY - r.top) * (H / Math.max(1, r.height)) : T
  }
  const nearest = (clientX: number) => {
    if (!xs.length) return
    const v = x0 + ((localX(clientX) - L) / plotW) * (x1 - x0)
    setAt(xs.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a))
  }
  const clearHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointers.current.values()]
    if (pts.length === 1) {
      moved.current = false; held.current = false; setAt(null)
      gesture.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, startView: view }
      if (equations.length) holdTimer.current = window.setTimeout(() => { held.current = true; setEquationOpen(true) }, 600)
    } else if (pts.length === 2) {
      clearHold(); moved.current = true
      gesture.current = { kind: 'pinch', startDistance: Math.max(1, distance(pts[0], pts[1])), startCenter: (pts[0].x + pts[1].x) / 2, startCenterY: (pts[0].y + pts[1].y) / 2, startView: view }
    }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const active = pointers.current.has(e.pointerId)
    if (!active) {
      if (e.pointerType === 'mouse' && pointers.current.size === 0) nearest(e.clientX)
      return
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointers.current.values()], g = gesture.current
    if (pts.length >= 2 && g?.kind === 'pinch') {
      const dist = Math.max(1, distance(pts[0], pts[1])), center = (pts[0].x + pts[1].x) / 2, centerY = (pts[0].y + pts[1].y) / 2
      const start = g.startView, zoom = g.startDistance / dist, span = (start.x1 - start.x0) * zoom
      const startCoord = localX(g.startCenter), centerCoord = localX(center), fraction = (startCoord - L) / plotW
      const anchor = start.x0 + fraction * (start.x1 - start.x0)
      const nextX0 = anchor - ((centerCoord - L) / plotW) * span
      const ySpan = (start.y1 - start.y0) * zoom
      const yFraction = (localY(g.startCenterY) - T) / plotH, yAnchor = start.y1 - yFraction * (start.y1 - start.y0)
      const nextY1 = yAnchor + ((localY(centerY) - T) / plotH) * ySpan
      setViewState(clampView({ x0: nextX0, x1: nextX0 + span, y0: nextY1 - ySpan, y1: nextY1 }))
      clearHold(); moved.current = true
    } else if (pts.length === 1 && g?.kind === 'pan') {
      const dx = e.clientX - g.startX, dy = e.clientY - g.startY
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) { clearHold(); moved.current = true }
      if (moved.current) {
        const r = box.current?.getBoundingClientRect(), scaleX = r ? W / Math.max(1, r.width) : 1, scaleY = r ? H / Math.max(1, r.height) : 1
        const shiftX = (dx * scaleX / plotW) * (g.startView.x1 - g.startView.x0)
        const shiftY = -(dy * scaleY / plotH) * (g.startView.y1 - g.startView.y0)
        setViewState(clampView({ x0: g.startView.x0 - shiftX, x1: g.startView.x1 - shiftX, y0: g.startView.y0 + shiftY, y1: g.startView.y1 + shiftY }))
      }
    }
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const wasActive = pointers.current.has(e.pointerId), touch = e.pointerType === 'touch'
    clearHold()
    if (wasActive && !cancelled && touch && !moved.current && !held.current) nearest(e.clientX)
    pointers.current.delete(e.pointerId)
    const remaining = [...pointers.current.values()]
    if (remaining.length === 1) {
      gesture.current = { kind: 'pan', startX: remaining[0].x, startY: remaining[0].y, startView: viewState ? { ...viewState, y0: viewState.y0 ?? view.y0, y1: viewState.y1 ?? view.y1 } : view }
      moved.current = true
    } else if (!remaining.length) {
      gesture.current = null; moved.current = false; held.current = false
    }
  }
  const hit = at === null ? [] : data.map((l, i) => ({ l, i, p: l.pts.find(p => p.x === at) })).filter(h => h.p)
  const visibleXs = xs.filter(x => x >= x0 && x <= x1)
  const count = Math.min(4, visibleXs.length)
  const dates = [...new Set(Array.from({ length: count }, (_, i) => visibleXs[Math.round((i * (visibleXs.length - 1)) / Math.max(1, count - 1))]))]
    .filter((v, i, a) => v !== undefined && (!i || X(v) - X(a[i - 1]) > 52))
  const label = (x: number) => { const d = all.find(p => p.x === x)!.d; return x1 - x0 > 300 ? d.slice(5, 7) + '/' + d.slice(2, 4) : dm(d) }

  return <div>
    {table ? <div className="scroll"><table className="table num"><thead><tr><th>Fecha</th>{data.map(l => <th key={l.label}>{l.label}{unit && ` (${unit})`}</th>)}</tr></thead>
      <tbody>{[...xs].reverse().map(x => <tr key={x}><td>{dmy(all.find(p => p.x === x)!.d)}</td>{data.map(l => <td key={l.label}>{nf(l.pts.find(p => p.x === x)?.y, dec)}</td>)}</tr>)}</tbody></table></div>
      : <div className="chart" ref={box} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={e => onPointerUp(e)} onPointerCancel={e => onPointerUp(e, true)}
        onPointerLeave={() => { if (!pointers.current.size) setAt(null) }} onContextMenu={e => { if (equations.length) { e.preventDefault(); setEquationOpen(true) } }} onDoubleClick={() => { setViewState(null); setAt(null) }}>
        <svg height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={lines.map(l => l.label).join(', ')}>
          <defs><clipPath id={clip}><rect x={L} y={T} width={plotW} height={H - T - B} /></clipPath></defs>
          {ticks(y0, y1).map(t => <g key={t}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" /><text x={L - 7} y={Y(t) + 4} textAnchor="end">{nf(t, 2)}</text></g>)}
          <g clipPath={`url(#${clip})`}>
            {clipped.map(({ s, a }) => { const n = a.low.length - 1; return <g key={a.from}><path d={path([...a.high.map((v, i) => [s + i, v] as [number, number]), ...a.low.map((_, i) => [s + n - i, a.low[n - i]] as [number, number])]) + 'Z'} fill="#fff" opacity=".055" /><path d={path(a.target.map((v, i) => [s + i, v]))} stroke="var(--faint)" fill="none" strokeWidth="1.2" /></g> })}
            {refs.map(([v, n]) => <line key={n} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="6 4" />)}
            {data.map((l, i) => { const b = l.pts.filter(p => Number.isFinite(p.lo) && Number.isFinite(p.hi)); return <g key={l.label}>
              {b.length > 1 && <path d={path([...b.map(p => [p.x, p.hi!] as [number, number]), ...[...b].reverse().map(p => [p.x, p.lo!] as [number, number])]) + 'Z'} fill={COLORS[i]} opacity=".1" />}
              <path d={path(l.pts.map(p => [p.x, p.y]))} stroke={COLORS[i]} strokeWidth="2" fill="none" strokeLinejoin="round" strokeLinecap="round" />
              {l.pts.length <= 40 && l.pts.filter(p => p.dot).map(p => <circle key={p.x} cx={X(p.x)} cy={Y(p.y)} r="4" fill={COLORS[i]} stroke="var(--card)" strokeWidth="2" />)}</g> })}
          </g>
          {dates.map(x => <text key={x} x={X(x)} y={H - 5} textAnchor={X(x) < L + 20 ? 'start' : X(x) > W - 30 ? 'end' : 'middle'}>{label(x)}</text>)}
          {at !== null && at >= x0 && at <= x1 && <line x1={X(at)} x2={X(at)} y1={T} y2={H - B} stroke="var(--muted)" />}
          {hit.map(({ p, i }) => <circle key={i} cx={X(p!.x)} cy={Y(p!.y)} r="5" fill={COLORS[i]} stroke="var(--card)" strokeWidth="2" />)}
        </svg>
        {at !== null && hit.length > 0 && at >= x0 && at <= x1 && <div className="tip num" style={X(at) > W / 2 ? { right: W - X(at) + 10 } : { left: X(at) + 10 }}><div className="muted">{dmy(hit[0].p!.d)}</div>{hit.map(({ l, i, p }) => <div key={i}>{data.length > 1 && <i className="key" style={{ background: COLORS[i] }} />}<b>{nf(p!.y, dec)} {unit}</b>{data.length > 1 && <span className="muted"> {l.label}</span>}</div>)}</div>}
      </div>}
    {data.length > 1 && !table && <div className="legend">{data.map((l, i) => <span key={l.label}><i className="key" style={{ background: COLORS[i] }} />{l.label}</span>)}</div>}
    {refs.map(([v, n]) => <p key={n} className="tiny muted">┄ {n}: {nf(v, dec)} {unit}</p>)}
    {!table && <p className="tiny muted chart-hint">Arrastra para desplazar · pellizca con dos dedos para zoom · {equations.length > 0 && 'mantén presionado para ver ecuaciones · '}doble toque/clic para restablecer.</p>}
    <div className="row"><button className="btn plain small" onClick={() => setTable(!table)}>{table ? 'Ver gráfico' : 'Ver tabla'}</button>{viewState && <button className="btn plain small" onClick={() => setViewState(null)}>Restablecer zoom</button>}</div>
    {equationOpen && <Sheet title="Ecuaciones y referencias" onClose={() => setEquationOpen(false)}>
      <div className="stack">{equations.map((eq, i) => <p key={i} className="small">{eq}</p>)}</div>
      <p className="tiny muted" style={{ marginTop: 12 }}>Las estimaciones dependen de la calidad de las mediciones y no sustituyen una medición clínica o instrumental.</p>
    </Sheet>}
  </div>
}
