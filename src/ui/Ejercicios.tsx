import { useEffect, useMemo, useState } from 'react'
import { useDB } from '../app/estado'
import { deleteExerciseImage, exerciseDatasetCandidates, exerciseImage, saveExerciseImage } from '../app/media'
import { fetchPage, native } from '../app/nativo'
import { go, replace } from '../app/ruta'
import { cutoffFor } from '../core/cuerpo'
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


interface DatasetExercise {
  id: string; name: string; category: string; mechanic?: string; laterality: string
  equipment: string[]; muscles: { primary: string[]; secondary: string[] }; metrics: string[]
  variantOf?: string; steps: string[]; tips: string[]
}
interface DatasetTaxonomy {
  [key: string]: any
}
interface DatasetCatalog { exercises: DatasetExercise[]; byId: Map<string, DatasetExercise>; taxonomy: DatasetTaxonomy }
const DATASET_SITE = 'https://laurentwu.github.io/open-exercises-dataset/'
const DATASET_RAW = 'https://raw.githubusercontent.com/laurentwu/open-exercises-dataset/02e4fd1a676455a4a7624d8d2d96cb8e2fd59e70/'
let datasetCatalogPromise: Promise<DatasetCatalog> | null = null
async function datasetJson(url: string) {
  const r = await fetch(url, { cache: 'force-cache' })
  if (!r.ok) throw new Error(`Dataset HTTP ${r.status}`)
  return r.json()
}
/** Carga el índice inglés una sola vez: contiene pasos, consejos y relaciones entre variantes. */
function loadDatasetCatalog(): Promise<DatasetCatalog> {
  if (!datasetCatalogPromise) datasetCatalogPromise = (async () => {
    const index = await datasetJson(DATASET_SITE + 'data/index.json')
    const [language, taxonomy] = await Promise.all([
      datasetJson(new URL(index.files.languages.en, DATASET_SITE).toString()),
      datasetJson(new URL(index.files.taxonomy, DATASET_SITE).toString()),
    ])
    const exercises = language.exercises as DatasetExercise[]
    return { exercises, byId: new Map(exercises.map(e => [e.id, e])), taxonomy }
  })().catch(e => { datasetCatalogPromise = null; throw e })
  return datasetCatalogPromise
}
function useDatasetExercise(id: number, name: string) {
  const [result, setResult] = useState<{ exercise: DatasetExercise; catalog: DatasetCatalog } | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    setResult(null); setLoading(true)
    if (!name) { setLoading(false); return () => { live = false } }
    const candidates = exerciseDatasetCandidates(id, name)
    ;(async () => {
      let catalog: DatasetCatalog | null = null
      try { catalog = await loadDatasetCatalog() } catch { /* se intenta el JSON individual */ }
      for (const slug of candidates) {
        const found = catalog?.byId.get(slug)
        if (found && catalog) { if (live) setResult({ exercise: found, catalog }); return }
        try {
          const [meta, locale, taxonomy] = await Promise.all([
            datasetJson(DATASET_RAW + `exercises/${slug}.json`),
            datasetJson(DATASET_RAW + `locales/en/exercises/${slug}.json`),
            catalog ? Promise.resolve(catalog.taxonomy) : datasetJson(DATASET_RAW + 'locales/en/taxonomy.json'),
          ])
          const exercise = { ...meta, ...locale } as DatasetExercise
          const fallback: DatasetCatalog = { exercises: [exercise], byId: new Map([[exercise.id, exercise]]), taxonomy }
          if (live) setResult({ exercise, catalog: catalog ?? fallback })
          return
        } catch { /* siguiente identificador candidato */ }
      }
    })().catch(() => {}).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [id, name])
  return { ...result, loading }
}
function DatasetInfo({ exercise, catalog }: { exercise: DatasetExercise; catalog: DatasetCatalog }) {
  const labels = catalog.taxonomy.labels?.en ?? catalog.taxonomy
  const label = (section: string, value: string) => labels[section]?.[value] ?? value
  const facts: [string, string][] = [
    ['Músculos principales', exercise.muscles.primary.map(v => label('muscles', v)).join(', ')],
    ...(exercise.muscles.secondary.length ? [['Músculos secundarios', exercise.muscles.secondary.map(v => label('muscles', v)).join(', ')] as [string, string][]] : []),
    ...(exercise.equipment.length ? [['Equipamiento', exercise.equipment.map(v => label('equipment', v)).join(', ')] as [string, string][]] : []),
    ...(exercise.category && exercise.category !== 'strength' ? [['Categoría', label('categories', exercise.category)] as [string, string][]] : []),
    ...(exercise.mechanic ? [['Mecánica', label('mechanics', exercise.mechanic)] as [string, string][]] : []),
    ...(exercise.laterality ? [['Lados', label('laterality', exercise.laterality)] as [string, string][]] : []),
    ...(exercise.metrics.join('+') !== 'weight+reps' ? [['Registro', exercise.metrics.map(v => label('metrics', v)).join(' + ')] as [string, string][]] : []),
  ]
  const variants = catalog.exercises.filter(v => v.variantOf === exercise.id)
  const base = exercise.variantOf ? catalog.byId.get(exercise.variantOf) : undefined
  const link = (e: DatasetExercise) => <a href={`https://laurentwu.github.io/open-exercises-dataset/?lang=en#/${e.id}`} target="_blank" rel="noreferrer">{e.name}</a>
  return <div className="card stack exercise-info">
    <h2>Información del ejercicio</h2>
    <dl className="exercise-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {(base || variants.length > 0) && <section><h3>Variaciones</h3>{base && <p>Variación de: {link(base)}</p>}{variants.length > 0 && <p>{variants.map((v, i) => <span key={v.id}>{i > 0 ? ', ' : ''}{link(v)}</span>)}</p>}</section>}
    {exercise.steps.length > 0 && <section><h3>Pasos</h3><ol>{exercise.steps.map((step, i) => <li key={i}>{step}</li>)}</ol></section>}
    {exercise.tips.length > 0 && <section><h3>Consejos</h3><ul>{exercise.tips.map((tip, i) => <li key={i}>{tip}</li>)}</ul></section>}
    <p className="tiny muted">Fuente: Open Exercises Dataset · CC BY 4.0</p>
  </div>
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
  const [kg] = fu.lastBodyweight(), slug = name ? fu.matchFor(id, name) : null, bounds = useThresholds(slug, kg)
  const dataset = useDatasetExercise(id, name)
  const data = useMemo(() => chartSeries(id), [id, v])
  if (!name) return <p className="empty">Selecciona un ejercicio.</p>
  const m = Number(metric), rel = m === 2, vals = rel ? data.metrics[1].map(x => (kg ? x / kg : NaN)) : data.metrics[m]
  const reps = slug ? fu.INDEX[slug].measure === 'reps' : false
  const chartRefs: [number, string][] = slug && !reps ? bounds.map((value, i) => [value, fu.LEVELS[i]]) : []
  const video = fu.videoFor(id, name), unit = [0, 1, 7].includes(m) ? 'kg' : m === 9 ? '%' : ''
  return <div className="stack">
    <div className="row between"><div className="grow"><h1>{name}</h1><p className="small muted">{group}</p></div><button className="btn plain" onClick={() => setEdit(true)}>Editar</button></div>
    <div className="card"><ExerciseImage id={id} name={name} className="wide" /><div className="row" style={{ marginTop: 12 }}><a className="btn full" href={video.url} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>{video.saved ? 'Ver técnica' : 'Buscar técnica'}</a></div></div>
    <div className="row"><select className="input" aria-label="Métrica" value={metric} onChange={e => setMetric(e.target.value)}>{METRICS.map((x, i) => <option key={x} value={i}>{x}</option>)}</select></div>
    <Seg value={range} options={RANGES} onChange={setRange} />
    <div className="card stack"><div className="row between"><h2>Progreso y niveles</h2><button className="btn plain small" onClick={() => setMatch(true)}>Cambiar ficha</button></div><Chart lines={[{ label: METRICS[m], dates: data.dates, vals }]} unit={unit} dec={rel ? 2 : 1} refs={chartRefs} from={cutoffFor(data.dates, Number(range))} /></div>
    {dataset.exercise ? <DatasetInfo exercise={dataset.exercise} catalog={dataset.catalog!} /> : <div className="card"><h2>Información del ejercicio</h2><p className="small muted">{dataset.loading ? 'Cargando ficha técnica…' : 'No hay una ficha GIF asociada a este ejercicio en Open Exercises Dataset.'}</p></div>}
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
