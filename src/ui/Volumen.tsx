import { advisoryRange, weekCompare } from '../core/analitica'
import { nf } from './base'
/** Barra = realizado; marca = planificado (series directas + 0,5 × indirectas). */
export function VolumeBars({ monday, full }: { monday: string; full?: boolean }) {
  const { rows } = weekCompare(monday), max = Math.max(1, ...rows.flatMap(r => [r.plan_volume, r.done_volume]))
  if (!rows.length) return <p className="empty">Sin series esta semana.</p>
  return <div>{rows.map(r => { const [a, b] = advisoryRange(r.group); return <div key={r.group} style={{ marginTop: 14 }}>
    <div className="row between small"><span>{r.group}</span><span className="muted num">{nf(r.done_volume)} / {nf(r.plan_volume)}</span></div>
    <div className="track" title={`Realizado ${nf(r.done_volume)}, plan ${nf(r.plan_volume)}`}><div className="bar" style={{ width: `${(r.done_volume / max) * 100}%` }} /><i className="mark" style={{ left: `calc(${(r.plan_volume / max) * 100}% - 2px)` }} /></div>
    {full && <p className="tiny muted num">{r.done} directas + {r.done_indirect} indirectas · {r.done_volume_freq} días · orientativo {a}–{b}</p>}</div> })}
    <p className="tiny muted" style={{ marginTop: 14 }}>Barra: realizado · línea: plan</p></div>
}
