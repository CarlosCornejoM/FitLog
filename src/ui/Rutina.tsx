import { useState } from 'react'
import { useDB } from '../app/estado'
import { DAYS, dmy, today } from '../core/fechas'
import { clone } from '../core/py'
import * as ru from '../core/rutina'
import { attempt, Danger, Field, Head, IconButton, Seg, Sheet, Stepper, toast } from './base'
import { Picker } from './Entreno'

function PeriodForm({ p, onClose }: { p: ru.Period | null; onClose: () => void }) {
  const [name, setName] = useState(p?.name ?? ''), [a, setA] = useState(p?.start ?? today()), [b, setB] = useState(p?.end ?? '')
  return <Sheet title={p ? 'Editar período' : 'Nuevo período'} onClose={onClose}><Field label="Nombre"><input className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
    <div className="grid2"><Field label="Inicio"><input className="input" type="date" value={a} onChange={e => setA(e.target.value)} /></Field><Field label="Fin (opcional)"><input className="input" type="date" value={b} onChange={e => setB(e.target.value)} /></Field></div>
    {!p && <p className="small muted">Copia la rutina del período anterior y lo cierra el día previo.</p>}
    <button className="btn main full" onClick={() => attempt(() => { if (p) ru.updatePeriod(p.id, name, a, b || null); else ru.choosePeriod(ru.addPeriod(name, a, b || null).id); onClose() })}>Guardar</button>
    {p && ru.periods().length > 1 && <Danger label="Eliminar período" onConfirm={() => { ru.deletePeriod(p.id); onClose() }} />}</Sheet>
}
export function Routine() {
  useDB()
  const ps = ru.periods(), sel = ru.selectedId(), period = ps.find(p => p.id === sel)!, [wd, setWd] = useState(Object.keys(ru.state.plan.days)[0] ?? '0'), day = ru.state.plan.days[wd] as ru.Day | undefined
  const [edit, setEdit] = useState<number | null>(null), [pick, setPick] = useState(false), [form, setForm] = useState<'' | 'editar' | 'nuevo'>('')
  const change = (fn: (p: ru.Plan) => void) => attempt(() => { const p = clone(ru.state.plan); fn(p); ru.commit(p) }), row = edit !== null ? day?.exercises[edit] : undefined
  const setRow = (i: number, v: string | number) => change(p => { (p.days[wd].exercises[edit!] as (string | number)[])[i] = v })
  const move = (d: number) => { const j = edit! + d; if (!day || j < 0 || j >= day.exercises.length) return; change(p => { const x = p.days[wd].exercises, [r] = x.splice(edit!, 1); x.splice(j, 0, r) }); setEdit(j) }
  return <div className="page"><Head title="Rutina" back sub={`${dmy(period.start)} – ${period.end ? dmy(period.end) : 'sin fin'}`}><IconButton name="mas" label="Nuevo período" onClick={() => setForm('nuevo')} /></Head>
    <div className="stack"><div className="row"><select className="input grow" aria-label="Período" value={sel} onChange={e => attempt(() => ru.choosePeriod(e.target.value))}>{ps.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><button className="btn" onClick={() => (ru.saved() ? setForm('editar') : attempt(() => { ru.savePeriods(ps); setForm('editar') }))}>Fechas</button></div>
      <Seg value={wd} options={DAYS.map((d, i) => [String(i), d] as const)} onChange={v => { setWd(v); setEdit(null) }} />
      {day ? <><div className="grid2"><Field label="Sesión"><input className="input" key={sel + wd} defaultValue={day.name} onBlur={e => e.target.value !== day.name && change(p => { p.days[wd].name = e.target.value })} /></Field><Field label="Detalle"><input className="input" key={sel + wd} defaultValue={day.subtitle} onBlur={e => e.target.value !== day.subtitle && change(p => { p.days[wd].subtitle = e.target.value })} /></Field></div>
        <div className="list">{day.exercises.map((r, i) => <button className="item" key={i} onClick={() => setEdit(i)}><span className="grow">{r[0]}<br /><span className="tiny muted">{r[6]}</span></span><span className="end num">{r[1]} × {r[2]}</span></button>)}</div>
        <button className="btn full" onClick={() => setPick(true)}>Añadir ejercicio</button><Danger key={wd} label="Convertir en día de descanso" onConfirm={() => change(p => { delete p.days[wd] })} /></>
        : <div className="empty"><p>Día de descanso</p><button className="btn plain" onClick={() => change(p => { p.days[wd] = { name: `Sesión ${DAYS[Number(wd)]}`, subtitle: '', exercises: [] } })}>Añadir sesión</button></div>}</div>
    {pick && <Picker onClose={() => setPick(false)} onPick={([, name, group]) => { change(p => p.days[wd].exercises.push([name, 3, '8-12', '', '', '', group])); setPick(false) }} />}
    {row && <Sheet title={row[0]} onClose={() => setEdit(null)}><Stepper label="Series" value={String(row[1])} step={1} onChange={v => { const n = Number(v); if (n >= 1 && n <= 30) setRow(1, n) }} /><Field label="Repeticiones"><input className="input" key={edit} defaultValue={row[2]} onBlur={e => { if (e.target.value !== row[2]) { setRow(2, e.target.value); toast('Guardado') } }} /></Field>
      <div className="grid2"><button className="btn" onClick={() => move(-1)}>Subir</button><button className="btn" onClick={() => move(1)}>Bajar</button></div><button className="btn del full" onClick={() => { const i = edit!; setEdit(null); change(p => { p.days[wd].exercises.splice(i, 1) }) }}>Quitar de la rutina</button></Sheet>}
    {form && <PeriodForm p={form === 'editar' ? period : null} onClose={() => setForm('')} />}
  </div>
}
