import { useEffect, useMemo, useState } from 'react'
import { useDB } from '../app/estado'
import { deleteExerciseImage, exerciseImage, saveExerciseImage } from '../app/media'
import { fetchPage, native } from '../app/nativo'
import { go, replace } from '../app/ruta'
import { cutoffFor } from '../core/cuerpo'
import { dmy } from '../core/fechas'
import * as fu from '../core/fuerza'
import * as ru from '../core/rutina'
import { chartSeries, METRICS } from '../core/series'
import * as st from '../core/storage'
import { attempt, Danger, ExerciseImage, Field, FileButton, Head, IconButton, nf, Seg, Sheet, toast } from './base'
import { Chart } from './Grafico'

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
function Edit({ id, onClose }: { id: number | null; onClose: () => void }) {
  const [oldName, oldGroup] = id ? ru.exerciseMeta(id) : ['', ''], [name, setName] = useState(oldName ?? ''), [group, setGroup] = useState(oldGroup ?? ''), [video, setVideo] = useState(id ? st.getSetting(`exercise_technique_video:${id}`) : '')
  const image = id && oldName ? exerciseImage(id, oldName) : null
  const save = () => attempt(() => {
    const url = video.trim() ? fu.youtubeUrl(video) : ''
    if (url === null) throw new Error('El enlace de YouTube no es válido.')
    const target = id ?? ru.createExercise(name, group)
    if (id && (name !== oldName || group !== oldGroup)) ru.updateExercise(id, name, group)
    st.setSetting(`exercise_technique_video:${target}`, url)
    onClose()
    if (!id) go('ejercicio', target)
  })
  return <Sheet title={id ? 'Editar ejercicio' : 'Nuevo ejercicio'} onClose={onClose}>
    <Field label="Nombre"><input className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
    <Field label="Grupo muscular"><input className="input" list="grupos" value={group} onChange={e => setGroup(e.target.value)} /></Field><datalist id="grupos">{st.query('SELECT name FROM cats ORDER BY name').map(([c]) => <option key={c} value={c} />)}</datalist>
    <Field label="Video de técnica (YouTube)"><input className="input" inputMode="url" value={video} onChange={e => setVideo(e.target.value)} /></Field>
    <button className="btn main full" onClick={save}>Guardar</button>
    {id && oldName && <><FileButton label="Cambiar imagen" accept="image/*" onFile={async f => { await saveExerciseImage(oldName, f); toast('Imagen guardada') }} />{image?.path && <button className="btn full" onClick={() => attempt(() => deleteExerciseImage(oldName))}>Quitar imagen propia</button>}
      <Danger label={`Eliminar ejercicio y sus ${ru.setCount(id)} series`} onConfirm={async () => { onClose(); await deleteExerciseImage(oldName); ru.deleteExercise(id); replace('ejercicios') }} /></>}
  </Sheet>
}

const RANGES = [['90', '3 meses'], ['365', '1 año'], ['0', 'Todo']] as const
/** Tabla en vivo de Strength Level (solo app instalada), con caché de 30 días; si no, tabla incluida. */
function useThresholds(slug: string | null, kg: number | null) {
  const sex = st.getSetting('strengthlevel_gender', 'male'), key = `local.sl:${sex}:${slug}`, [, tick] = useState(0)
  const cached = useMemo(() => { try { return JSON.parse(st.getSetting(key)) as { at: number; rows: number[][] } } catch { return null } }, [key, st.getSetting(key)])
  useEffect(() => {
    if (!native || !slug || !kg || (cached && Date.now() - cached.at < 30 * 864e5)) return
    fetchPage(`${fu.PAGE}/${slug}/kg`).then(h => { st.setSetting(key, JSON.stringify({ at: Date.now(), rows: fu.parseStandards(h)[sex === 'female' ? 1 : 0] ?? [] })); tick(x => x + 1) }).catch(() => {})
  }, [slug, kg, sex])
  const live = cached ? fu.interpolate(cached.rows, kg) : []
  return live.length ? live : fu.thresholds(slug, kg)
}

export function ExerciseDetail({ id }: { id: number }) {
  const v = useDB(), [name, group] = ru.exerciseMeta(id), [metric, setMetric] = useState('1'), [range, setRange] = useState<'90' | '365' | '0'>('365'), [edit, setEdit] = useState(false), [match, setMatch] = useState(false), [q, setQ] = useState('')
  const [kg, kgDate] = fu.lastBodyweight(), slug = name ? fu.matchFor(id, name) : null, bounds = useThresholds(slug, kg)
  const data = useMemo(() => chartSeries(id), [id, v])
  if (!name) return <p className="empty">Selecciona un ejercicio.</p>
  const m = Number(metric), rel = m === 2, vals = rel ? data.metrics[1].map(x => (kg ? x / kg : NaN)) : data.metrics[m], best = Math.max(0, ...data.metrics[1])
  const reps = slug ? fu.INDEX[slug].measure === 'reps' : false, [level, next] = fu.levelFor(best, bounds), video = fu.videoFor(id, name), unit = [0, 1, 7].includes(m) ? 'kg' : m === 9 ? '%' : ''
  return <div className="stack">
    <div className="row between"><div className="grow"><h1>{name}</h1><p className="small muted">{group}</p></div><button className="btn plain" onClick={() => setEdit(true)}>Editar</button></div>
    <div className="card"><ExerciseImage id={id} name={name} className="wide" /><div className="row" style={{ marginTop: 12 }}><a className="btn full" href={video.url} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>{video.saved ? 'Ver técnica' : 'Buscar técnica'}</a></div></div>
    <div className="row"><select className="input" aria-label="Métrica" value={metric} onChange={e => setMetric(e.target.value)}>{METRICS.map((x, i) => <option key={x} value={i}>{x}</option>)}</select></div>
    <Seg value={range} options={RANGES} onChange={setRange} />
    <div className="card"><Chart lines={[{ label: METRICS[m], dates: data.dates, vals }]} unit={unit} dec={rel ? 2 : 1} from={cutoffFor(data.dates, Number(range))} /></div>
    <div className="card stack"><div className="row between"><h2>Nivel de fuerza</h2><button className="btn plain small" onClick={() => setMatch(true)}>Cambiar ficha</button></div>
      {!slug ? <p className="small muted">Sin ficha equivalente en Strength Level.</p> : !kg ? <p className="small muted">Registra tu peso corporal para calcularlo.</p> : reps ? <p className="small muted">Esta ficha mide repeticiones, no carga; no se compara con el 1RM.</p> : !bounds.length ? <p className="small muted">No hay tabla disponible para {nf(kg)} kg{native ? '' : ' en el navegador'}.</p> : <>
        <p>{best > 0 ? <><b>{level}</b> <span className="muted num">· 1RM {nf(best)} kg{next !== null && ` · faltan ${nf(next - best)} kg`}</span></> : <span className="muted">Aún sin series registradas.</span>}</p>
        <table className="table num"><tbody>{fu.LEVELS.map((l, i) => <tr key={l}><td style={{ color: l === level ? 'var(--accent)' : undefined }}>{l}</td><td style={{ textAlign: 'right' }}>{nf(bounds[i])} kg</td></tr>)}</tbody></table><p className="tiny muted">{st.getSetting('strengthlevel_gender') === 'female' ? 'Mujeres' : 'Hombres'}, {nf(kg)} kg de peso ({dmy(kgDate!)}).</p></>}
      <a className="small" style={{ color: 'var(--accent)' }} href={fu.strengthUrl(id, name)} target="_blank" rel="noreferrer">{slug ? `${fu.INDEX[slug].name} en Strength Level` : 'Buscar en Strength Level'}</a></div>
    {edit && <Edit id={id} onClose={() => setEdit(false)} />}
    {match && <Sheet title="Ficha de Strength Level" onClose={() => setMatch(false)}><input className="input" placeholder="Buscar en inglés" value={q} onChange={e => setQ(e.target.value)} /><div className="list">
      {([['', 'Automática'], ['-', 'Ninguna'], ...Object.entries(fu.INDEX).filter(([, x]) => norm(x.name).includes(norm(q))).slice(0, 50).map(([s, x]) => [s, x.name])] as [string, string][]).map(([s, l]) => <button key={s} className="item" onClick={() => { st.setSetting(`strengthlevel_match:${id}`, s); setMatch(false) }}>{l}</button>)}</div></Sheet>}
  </div>
}

export function Exercises({ route }: { route: string[] }) {
  useDB()
  const id = Number(route[1]) || 0, detail = route[0] === 'ejercicio', [q, setQ] = useState(''), [group, setGroup] = useState(''), [create, setCreate] = useState(false)
  const all = ru.sortByPlan(ru.visibleExercises()), rows = all.filter(e => (!group || e[2] === group) && norm(e[1]).includes(norm(q))), shown = id || rows[0]?.[0] || 0
  return <div className="page">
    <div className={detail ? 'only-wide' : ''}><Head title="Ejercicios"><IconButton name="mas" label="Nuevo ejercicio" onClick={() => setCreate(true)} /></Head></div>
    {detail && <div className="only-narrow"><IconButton name="atras" label="Volver" onClick={() => window.history.back()} /></div>}
    <div className="cols even"><div className={'stack' + (detail ? ' only-wide' : '')}>
      <input className="input" type="search" placeholder="Buscar" value={q} onChange={e => setQ(e.target.value)} />
      <Seg value={group} options={[['', 'Todos'], ...ru.state.categoryOrder.filter(c => all.some(e => e[2] === c)).map(c => [c, c] as const)]} onChange={setGroup} />
      <div className="list">{rows.map(([i, n, g]) => { const l = ru.lastSet(i); return <button key={i} className="item" onClick={() => (detail ? replace : go)('ejercicio', i)}><ExerciseImage id={i} name={n} className="thumb" /><span className="grow">{n}<br /><span className="tiny muted">{g}</span></span>{l && <span className="end num">{nf(l[0], 2)} × {l[1]}</span>}</button> })}{!rows.length && <p className="empty">Sin resultados.</p>}</div>
    </div><div className={detail ? '' : 'only-wide'}><ExerciseDetail key={shown} id={shown} /></div></div>
    {create && <Edit id={null} onClose={() => setCreate(false)} />}
  </div>
}
