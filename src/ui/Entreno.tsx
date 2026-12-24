import { useState } from 'react'
import { useDB } from '../app/estado'
import { success, tap } from '../app/nativo'
import { go, replace } from '../app/ruta'
import { weekCompare } from '../core/analitica'
import { bodyRows } from '../core/cuerpo'
import { addDays, DAYS, human, isDate, monday, MONTHS, today, weekday, type ISO } from '../core/fechas'
import * as ru from '../core/rutina'
import * as se from '../core/series'
import * as st from '../core/storage'
import { attempt, ExerciseImage, Head, IconButton, nf, Sheet, Stat, Stepper, toast } from './base'
import { startRest } from './Descanso'
import { VolumeBars } from './Volumen'

function counts(a: ISO, b: ISO) { return new Map(st.query('SELECT date,COUNT(*) FROM sets WHERE date BETWEEN ? AND ? GROUP BY date', [a, b]) as [ISO, number][]) }
function DayCell({ d, sel, done, out, letter, pick }: { d: ISO; sel: ISO; done: number; out?: boolean; letter?: boolean; pick: (d: ISO) => void }) {
  const plan = ru.workoutFor(d)?.exercises.reduce((a, r) => a + r[1], 0) ?? 0
  const state = done && done >= plan ? 'full' : done ? 'part' : plan ? 'plan' : ''
  return <button className={`day num${d === sel ? ' on' : ''}${d === today() ? ' today' : ''}${out ? ' out' : ''}`} aria-label={`${DAYS[weekday(d)]} ${human(d)}, ${done} de ${plan} series`} aria-current={d === sel ? 'date' : undefined} onClick={() => pick(d)}>
    {letter && <small>{DAYS[weekday(d)][0]}</small>}{Number(d.slice(8))}<i className={'dot ' + state} /></button>
}
function Month({ date, pick }: { date: ISO; pick: (d: ISO) => void }) {
  const [m, setM] = useState(date.slice(0, 7)), first = monday(m + '-01'), days = Array.from({ length: 42 }, (_, i) => addDays(first, i)).filter((d, i) => i < 35 || d.startsWith(m) || addDays(first, 35).startsWith(m)), n = counts(days[0], days[days.length - 1])
  const move = (k: number) => { const [y, mo] = m.split('-').map(Number), t = y * 12 + mo - 1 + k; setM(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`) }
  return <div className="month"><div className="row between" style={{ marginBottom: 8 }}><IconButton name="atras" label="Mes anterior" onClick={() => move(-1)} /><h2>{MONTHS[Number(m.slice(5)) - 1]} {m.slice(0, 4)}</h2><IconButton name="sigue" label="Mes siguiente" onClick={() => move(1)} /></div>
    <div className="week" style={{ marginBottom: 0 }}>{DAYS.map(d => <div key={d} className="tiny muted" style={{ textAlign: 'center' }}>{d[0]}</div>)}{days.map(d => <DayCell key={d} d={d} sel={date} done={n.get(d) ?? 0} out={!d.startsWith(m)} pick={pick} />)}</div></div>
}

const comma = (n: number) => String(n).replace('.', ',')
function Logger({ date, id, workout, onDone }: { date: ISO; id: number; workout: ru.Day | null; onDone: () => void }) {
  const rows = se.dayRows(date, id), last = rows[rows.length - 1], pre = last ? [last.w, last.r] : se.prefill(date, id)
  const [w, setW] = useState(comma(pre[0])), [r, setR] = useState(String(pre[1])), [edit, setEdit] = useState<number | null>(null)
  const save = () => attempt(() => {
    se.saveSet(date, id, w, r, edit)
    if (edit === null) {
      const now = se.dayRows(date, id)
      if (now[now.length - 1].record) { success(); toast('★ Récord personal') } else tap()
      if (st.getSetting('auto_rest', '0') === '1') startRest()
      onDone()
    }
    setEdit(null)
  })
  const tip = se.suggest(id, date, workout)
  return <div className="body stack">
    {rows.length > 0 && <div>{rows.map((s, i) => <button key={s.id} className="set num" onClick={() => { setEdit(edit === s.id ? null : s.id); setW(comma(s.w)); setR(String(s.r)) }}><span className="n">{i + 1}</span><b style={edit === s.id ? { color: 'var(--accent)' } : undefined}>{nf(s.w, 2)} kg × {s.r}</b>{s.record && <span className="badge">★ Récord</span>}</button>)}</div>}
    <div className="grid2"><Stepper label="Peso (kg)" value={w} step={2.5} decimal onChange={setW} /><Stepper label="Repeticiones" value={r} step={1} onChange={setR} /></div>
    <button className="btn main full" onClick={save}>{edit === null ? 'Guardar serie' : 'Actualizar serie'}</button>
    {edit !== null && <button className="btn del full" onClick={() => attempt(() => { se.deleteSet(edit); setEdit(null) })}>Eliminar serie</button>}
    {tip && <p className="tiny muted">{tip}</p>}
    <button className="btn plain small" onClick={() => go('ejercicio', id)}>Ver progreso y técnica</button>
  </div>
}

export function Picker({ onPick, onClose }: { onPick: (e: ru.Exercise) => void; onClose: () => void }) {
  const [q, setQ] = useState(''), norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const all = (q ? st.query('SELECT e.id,e.name,c.name FROM exs e JOIN cats c ON c.id=e.cat ORDER BY e.protocol DESC,e.name') : ru.sortByPlan(ru.visibleExercises())) as ru.Exercise[]
  return <Sheet title="Elegir ejercicio" onClose={onClose}><input className="input" placeholder="Buscar en todo el catálogo" value={q} onChange={e => setQ(e.target.value)} />
    <div className="list">{all.filter(e => norm(e[1]).includes(norm(q))).slice(0, 60).map(e => <button key={e[0]} className="item" onClick={() => onPick(e)}><ExerciseImage id={e[0]} name={e[1]} className="thumb" /><span className="grow">{e[1]}<br /><span className="tiny muted">{e[2]}</span></span></button>)}</div></Sheet>
}

export function Training({ route }: { route: string[] }) {
  useDB()
  const date = isDate(route[1]) ? route[1] : today(), pick = (d: ISO) => { setOpen(null); setSheet(''); replace('entreno', d) }
  const [open, setOpen] = useState<number | null>(null), [sheet, setSheet] = useState<'' | 'mes' | 'mas' | 'agregar'>(''), [extra, setExtra] = useState<[ISO, number][]>([]), [target, setTarget] = useState(addDays(date, 1))
  const workout = ru.workoutFor(date), mon = monday(date), week = Array.from({ length: 7 }, (_, i) => addDays(mon, i)), n = counts(mon, week[6])
  const rows: { id: number; name: string; sets: number; reps: string }[] = (workout?.exercises ?? []).flatMap(([name, sets, reps]) => { const e = ru.exerciseByName(name); return e ? [{ id: e[0], name, sets, reps }] : [] })
  const more = [...st.query('SELECT DISTINCT ex FROM sets WHERE date=? ORDER BY id', [date]).map(r => r[0] as number), ...extra.filter(e => e[0] === date).map(e => e[1])]
  for (const id of new Set(more)) if (!rows.some(r => r.id === id)) { const name = ru.exerciseMeta(id)[0]; if (name) rows.push({ id, name, sets: 0, reps: '' }) }
  const w = weekCompare(mon), body = bodyRows(), lastW = body[body.length - 1]
  return <div className="page">
    <Head title={workout?.name ?? (rows.length ? 'Sesión libre' : 'Descanso')} sub={`${DAYS[weekday(date)]} ${human(date)}${workout?.subtitle ? ' · ' + workout.subtitle : ''}`}>
      <IconButton name="reloj" label="Iniciar descanso" onClick={() => startRest()} /><span className="only-narrow"><IconButton name="calendario" label="Calendario" onClick={() => setSheet('mes')} /></span><IconButton name="ajustes" label="Más opciones" onClick={() => setSheet('mas')} /></Head>
    <div className="cols"><div>
      <div className="week">{week.map(d => <DayCell key={d} d={d} sel={date} done={n.get(d) ?? 0} letter pick={pick} />)}</div>
      <div className="stack">
        {!rows.length && <p className="empty">No hay entrenamiento planificado.</p>}
        {rows.map((r, i) => { const done = se.dayRows(date, r.id).length, last = ru.lastSet(r.id, date), on = open === r.id; return <div className="ex" key={r.id}>
          <button aria-expanded={on} onClick={() => setOpen(on ? null : r.id)}><ExerciseImage id={r.id} name={r.name} className="thumb" /><div className="grow" style={{ flex: 1, minWidth: 0 }}><h3>{r.name}</h3><p className="small muted num">{r.sets ? `${r.sets} × ${r.reps}` : 'Adicional'}{last && ` · última ${nf(last[0], 2)} × ${last[1]}`}</p></div>
            <span className={'count num' + (done && done >= r.sets ? ' full' : '')}>{r.sets ? `${done}/${r.sets}` : done}</span></button>
          {on && <Logger key={date + r.id} date={date} id={r.id} workout={workout} onDone={() => { if (r.sets && done + 1 === r.sets && rows[i + 1]) setOpen(rows[i + 1].id) }} />}</div> })}
        <button className="btn full" onClick={() => setSheet('agregar')}>Añadir ejercicio</button>
      </div></div>
      <aside className="only-wide stack"><div className="card"><Month key={date.slice(0, 7)} date={date} pick={pick} /></div>
        <div className="stats"><Stat label="Series de la semana" value={w.done_total} unit={`/ ${w.plan_total}`} /><Stat label="Peso" value={nf(lastW?.[1], 1)} unit="kg" note={lastW && human(lastW[0])} /></div>
        <div className="card"><h2>Volumen semanal</h2><VolumeBars monday={mon} /></div></aside></div>
    {sheet === 'mes' && <Sheet title="Calendario" onClose={() => setSheet('')}><Month date={date} pick={pick} /><button className="btn full" onClick={() => pick(today())}>Ir a hoy</button></Sheet>}
    {sheet === 'agregar' && <Picker onClose={() => setSheet('')} onPick={([id]) => { if (!ru.exerciseMeta(id)[0]) st.execute('UPDATE exs SET protocol=1,custom=1 WHERE id=?', [id]); setExtra([...extra, [date, id]]); setOpen(id); setSheet('') }} />}
    {sheet === 'mas' && <Sheet title="Entrenamiento" onClose={() => setSheet('')}>
      {workout && <div className="row"><input className="input grow" type="date" aria-label="Nueva fecha" value={target} onChange={e => setTarget(e.target.value)} /><button className="btn" onClick={() => attempt(() => { if (!isDate(target) || !ru.moveWorkout(date, target)) throw new Error('No se puede mover a esa fecha.'); pick(target) })}>Mover sesión</button></div>}
      <div className="list"><button className="item" onClick={() => { ru.resetWeek(date); setSheet('') }}>Restablecer semana</button><button className="item" onClick={() => go('rutina')}>Editar rutina y períodos</button><button className="item only-narrow" onClick={() => go('ajustes')}>Ajustes</button></div></Sheet>}
  </div>
}
