import { useMemo, useState } from 'react'
import { useDB } from '../app/estado'
import { deletePhoto, photos, savePhoto } from '../app/media'
import * as an from '../core/analitica'
import * as cu from '../core/cuerpo'
import GUIAS from '../core/datos/guias.json'
import { dmy, human, isDate, today, type ISO } from '../core/fechas'
import * as st from '../core/storage'
import { attempt, BlobImage, Danger, Field, FileButton, Head, IconButton, nf, Num, plus, Seg, Sheet, Stat, toast, useWide } from './base'
import { Chart, type Line } from './Grafico'

const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','))
const DateField = ({ date, set }: { date: ISO; set: (d: ISO) => void }) => <Field label="Fecha"><input className="input" type="date" value={date} onChange={e => isDate(e.target.value) && set(e.target.value)} /></Field>

function WeighForm({ date, set }: { date: ISO; set: (d: ISO) => void }) {
  const row = st.query('SELECT w,fat FROM body WHERE date=?', [date])[0], s = cu.scaleRow(date)
  const [f, setF] = useState<Record<string, string>>({ w: text(row?.[0]), fat: text(row?.[1]), ...Object.fromEntries(cu.SCALE_FIELDS.map(([k]) => [k, text(s[k])])) }), [more, setMore] = useState(false)
  const num = (k: string, label: string) => <Num key={k} label={label} value={f[k]} onChange={v => setF({ ...f, [k]: v })} />
  return <><DateField date={date} set={set} /><div className="grid2">{num('w', 'Peso (kg)')}{num('fat', 'Grasa (%)')}</div>
    {more ? <div className="grid2">{cu.SCALE_FIELDS.map(([k, , l]) => num(k, l))}</div> : <button className="btn plain" onClick={() => setMore(true)}>Más datos de la báscula</button>}
    <button className="btn main full" onClick={() => attempt(() => { cu.saveBody(date, f); toast('Pesaje guardado') })}>Guardar</button>
    {row && <Danger key={date} label="Eliminar pesaje" onConfirm={() => { cu.deleteBody(date); setF({ w: '', fat: '', bmi: '', visceral: '', bmr: '', tdee: '' }) }} />}</>
}
function MeasureForm({ date, set }: { date: ISO; set: (d: ISO) => void }) {
  const old = Object.fromEntries(st.query('SELECT site,v FROM meas WHERE date=?', [date])), [f, setF] = useState<Record<string, string>>(Object.fromEntries(cu.SITES.map(s => [s, text(old[s])]))), [guide, setGuide] = useState('')
  return <><DateField date={date} set={set} /><div className="grid2">{cu.SITES.map(s => <div key={s} onFocus={() => setGuide(s)}><Num label={`${s} (cm)`} value={f[s]} onChange={v => setF({ ...f, [s]: v })} /></div>)}</div>
    {guide && <p className="small muted">{(GUIAS.medidas as Record<string, string>)[guide]}</p>}
    <button className="btn main full" onClick={() => attempt(() => { cu.saveMeasurements(date, f); toast('Medidas guardadas') })}>Guardar</button></>
}
function FatForm({ date, set }: { date: ISO; set: (d: ISO) => void }) {
  const near = (sql: string) => text(st.query(sql, [date])[0]?.[0]), tape = (s: string) => near(`SELECT v FROM meas WHERE site='${s}' AND date<=? ORDER BY date DESC LIMIT 1`)
  const [f, setF] = useState<Record<string, string>>({ height: st.getSetting('height_cm'), weight: near('SELECT w FROM body WHERE date<=? ORDER BY date DESC LIMIT 1'), waist: tape('Cintura'), neck: tape('Cuello'), hip: tape('Cadera'), age: st.getSetting('age') }), [sel, setSel] = useState('')
  let r: Record<string, number> = {}
  try { r = cu.estimateBf(f) } catch { /* campos a medio escribir */ }
  return <><DateField date={date} set={set} /><div className="grid2">{([['height', 'Estatura (cm)'], ['weight', 'Peso (kg)'], ['waist', 'Cintura (cm)'], ['neck', 'Cuello (cm)'], ['hip', 'Cadera (cm)'], ['age', 'Edad']] as const).map(([k, l]) => <Num key={k} label={l} value={f[k]} onChange={v => setF({ ...f, [k]: v })} />)}</div>
    <div className="list">{Object.entries(r).map(([m, v]) => <button key={m} className="item" aria-pressed={sel === m} onClick={() => setSel(m)}><span className="grow" style={{ color: sel === m ? 'var(--accent)' : undefined }}>{m}</span><span className="end num">{nf(v)} %</span></button>)}</div>
    <p className="tiny muted">Estimaciones con ecuaciones validadas en hombres; no equivalen a una DXA.</p>
    <button className="btn main full" disabled={!(sel in r)} onClick={() => attempt(() => { cu.saveFatEstimates(date, f, sel); toast('Estimación guardada') })}>{sel in r ? 'Guardar estimación' : 'Elige un método'}</button></>
}
export function Reference({ done }: { done?: () => void }) {
  const keys = [['height_cm', 'Estatura (cm)', 100, 250], ['age', 'Edad', 10, 110], ['wrist_cm', 'Muñeca (cm)', 5, 40], ['ankle_cm', 'Tobillo (cm)', 5, 60], ['manual_bf', 'Grasa manual (%)', 3, 60]] as const
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(keys.map(([k]) => [k, st.getSetting(k)]))), [sex, setSex] = useState(st.getSetting('strengthlevel_gender', 'male'))
  return <><Field label="Sexo (tablas de fuerza y ecuaciones)"><select className="input" value={sex} onChange={e => setSex(e.target.value)}><option value="male">Hombre</option><option value="female">Mujer</option></select></Field>
    <div className="grid2">{keys.map(([k, l]) => <Num key={k} label={l} value={f[k]} onChange={v => setF({ ...f, [k]: v })} />)}</div>
    <button className="btn main full" onClick={() => attempt(() => { const v = keys.map(([k, l, a, b]) => [k, cu.optionalNumber(f[k], a, b, l)] as const); st.tx(() => { v.forEach(([k, n]) => st.setSetting(k, n ?? '')); st.setSetting('strengthlevel_gender', sex) }); toast('Datos guardados'); done?.() })}>Guardar</button></>
}

const RANGES = [['90', '3 meses'], ['365', '1 año'], ['0', 'Todo']] as const
function Evolution() {
  const v = useDB(), rows = useMemo(cu.bodyRows, [v]), { series, source } = useMemo(() => cu.bodyMetrics(rows), [rows])
  const [name, setName] = useState(cu.WEIGHT_METRIC), [range, setRange] = useState<'90' | '365' | '0'>('365'), [extra, setExtra] = useState<string[]>([]), [weekly, setWeekly] = useState(false)
  const s = series.get(name) ?? series.get(cu.WEIGHT_METRIC)!, weight = name === cu.WEIGHT_METRIC, from = cu.cutoffFor(s.dates, Number(range))
  const bands = useMemo(() => (rows.length ? an.computeBodyPeriods(an.loadBodyPeriods(rows[0][0]), rows.map(r => r[0]), rows.map(r => r[1])) : []), [rows])
  const lines: Line[] = [{ label: s.base_label ?? name, dates: s.dates, vals: s.vals, dots: s.meas }, ...s.calc.filter(c => extra.includes(c.label) && c.label !== s.eq).slice(0, 2).map(c => ({ label: c.label, dates: c.dates, vals: c.vals, lower: c.lower, upper: c.upper, dots: c.mask }))]
  if (weight && weekly) { const w = new Map<ISO, number[]>(); s.dates.forEach((d, i) => { const m = an.mondayOf(d); w.set(m, [...(w.get(m) ?? []), s.vals[i]]) }); lines[0] = { label: 'Media semanal', dates: [...w.keys()], vals: [...w.values()].map(x => x.reduce((a, b) => a + b, 0) / x.length) } }
  const cur = bands.find(b => b.d0 <= today() && today() < b.d1), deltas = cu.periodDeltas(bands, s)
  if (!rows.length && series.size === 1 && !series.get(cu.WEIGHT_METRIC)!.dates.length) return <p className="empty">Registra tu primer pesaje para ver la evolución.</p>
  return <div className="stack">
    <select className="input" aria-label="Métrica" value={name} onChange={e => { setName(e.target.value); setExtra([]) }}>{[...series.keys()].map(k => <option key={k}>{k}</option>)}</select>
    <Seg value={range} options={RANGES} onChange={setRange} />
    <div className="card"><Chart lines={lines} unit={s.unit} dec={s.dec} refs={s.refs} from={from} areas={weight ? bands.map(b => ({ from: b.d0, low: b.low.map(x => Math.min(...x)), high: b.high.map(x => Math.max(...x)), target: b.target })) : []} />
      {weight && <button className="btn plain small" onClick={() => setWeekly(!weekly)}>{weekly ? 'Ver pesajes' : 'Ver media semanal'}</button>}</div>
    {!weight && !s.direct && source && <p className="tiny muted">{source}</p>}
    {s.calc.some(c => c.label !== s.eq) && <div className="card"><h2>Comparar ecuaciones</h2><p className="tiny muted">Hasta dos a la vez.</p>{s.calc.filter(c => c.label !== s.eq).map(c => <label key={c.label} className="row small" style={{ minHeight: 40 }}><input type="checkbox" checked={extra.includes(c.label)} disabled={!extra.includes(c.label) && extra.length >= 2} onChange={e => setExtra(e.target.checked ? [...extra, c.label] : extra.filter(x => x !== c.label))} /><span className="grow">{c.label}</span>{c.rmse && <span className="muted">± {nf(c.rmse)} pp</span>}</label>)}</div>}
    {weight && cur && <div className="card"><h2>{an.KIND_NAMES[cur.kind]}</h2><p className="small muted">{human(cur.d0)} – {human(cur.d1)} · objetivo {an.weeklyRangeText(cur)}</p></div>}
    {deltas.length > 0 && <div className="card"><h2>Cambio por etapa</h2><table className="table num"><tbody>{deltas.map(d => <tr key={d.index}><td>{an.KIND_NAMES[bands[d.index].kind]}</td><td className="muted">{dmy(bands[d.index].d0)}</td><td style={{ textAlign: 'right' }}>{plus(d.to - d.from, s.dec)} {s.unit}</td></tr>)}</tbody></table></div>}
  </div>
}
function Photos() {
  useDB()
  const all = photos(), [open, setOpen] = useState<ISO | null>(null), [other, setOther] = useState<ISO>(''), [date, setDate] = useState(today()), one = all.find(p => p[0] === open), two = all.find(p => p[0] === other)
  return <div className="stack"><div className="row"><input className="input grow" type="date" aria-label="Fecha de la foto" value={date} onChange={e => setDate(e.target.value)} /><FileButton className="btn main" label="Subir foto" accept="image/*" onFile={async f => { if (!isDate(date)) throw new Error('Elige una fecha.'); await savePhoto(date, f); toast('Foto guardada') }} /></div>
    {all.length ? <div className="photos">{all.map(([d, , p]) => <button key={d} onClick={() => { setOpen(d); setOther('') }}><BlobImage path={p} alt={`Foto del ${dmy(d)}`} /><span className="num">{dmy(d)}</span></button>)}</div> : <p className="empty">Aún no hay fotos.</p>}
    {one && <Sheet title={dmy(one[0])} onClose={() => setOpen(null)}><div className={two ? 'grid2' : ''}><BlobImage path={one[2]} className="wide" />{two && <BlobImage path={two[2]} className="wide" />}</div>
      {all.length > 1 && <Field label="Comparar con"><select className="input" value={other} onChange={e => setOther(e.target.value)}><option value="">Ninguna</option>{all.filter(p => p[0] !== open).map(p => <option key={p[0]} value={p[0]}>{dmy(p[0])}</option>)}</select></Field>}
      <Danger label="Eliminar foto" onConfirm={async () => { await deletePhoto(one[0]); setOpen(null) }} /></Sheet>}</div>
}
function Tape() {
  useDB()
  const has = cu.SITES.filter(s => cu.measSeries(s).dates.length)
  if (!has.length) return <p className="empty">Registra tus medidas con cinta para verlas aquí.</p>
  return <div className="list">{has.map(s => { const m = cu.measSeries(s), n = m.vals.length; return <div className="item" key={s}><span className="grow">{s}<br /><span className="tiny muted">{dmy(m.dates[n - 1])}</span></span><span className="end num"><span style={{ color: 'var(--text)' }}>{nf(m.vals[n - 1])} cm</span>{n > 1 && <><br /><span className="tiny">{plus(m.vals[n - 1] - m.vals[0])} total</span></>}</span></div> })}</div>
}

type Form = 'peso' | 'medidas' | 'grasa' | 'referencia'
export function Body() {
  useDB()
  const wide = useWide(), [tab, setTab] = useState<'evolucion' | 'medidas' | 'fotos'>('evolucion'), [form, setForm] = useState<Form | null>(null), [menu, setMenu] = useState(false), [date, setDate] = useState(today())
  const s = cu.scaleStats(cu.bodyRows(), today(), cu.kvFloat('height_cm'))
  const add = (f: Form) => { setDate(today()); setMenu(false); setForm(f) }
  const F = form && { peso: ['Pesaje', WeighForm], medidas: ['Medidas', MeasureForm], grasa: ['Estimar grasa', FatForm], referencia: ['Datos personales', null] }[form] as [string, typeof WeighForm | null] | null
  return <div className="page"><Head title="Cuerpo"><IconButton name="mas" label="Registrar" onClick={() => setMenu(true)} /></Head>
    <div className="stats"><Stat label="Peso" value={nf(s.current, 2)} unit="kg" /><Stat label="Media 7 días" value={nf(s.avg7, 2)} unit="kg" note={s.n7 ? `${s.n7} pesajes` : undefined} /><Stat label="Cambio semanal" value={s.delta === null ? '—' : plus(s.delta, 2)} unit="kg" note={s.delta_pct === null ? undefined : plus(s.delta_pct, 2) + ' %'} /><Stat label="Grasa 7 días" value={nf(s.fat7)} unit="%" note={s.bmi ? `IMC ${nf(s.bmi)}` : undefined} /></div>
    {!wide ? <><div style={{ marginTop: 18 }}><Seg value={tab} options={[['evolucion', 'Evolución'], ['medidas', 'Medidas'], ['fotos', 'Fotos']]} onChange={setTab} /></div>
    <div style={{ marginTop: 12 }}>{tab === 'evolucion' ? <Evolution /> : tab === 'medidas' ? <Tape /> : <Photos />}</div></> :
    <div style={{ marginTop: 28 }}><div className="cols"><Evolution /><section><h2 style={{ marginBottom: 12 }}>Medidas</h2><Tape /></section></div><section className="section"><h2>Fotos</h2><Photos /></section></div>}
    {menu && <Sheet title="Registrar" onClose={() => setMenu(false)}><div className="list">{([['peso', 'Pesaje'], ['medidas', 'Medidas con cinta'], ['grasa', 'Estimar grasa corporal'], ['referencia', 'Datos personales']] as const).map(([k, l]) => <button key={k} className="item" onClick={() => add(k)}>{l}</button>)}</div></Sheet>}
    {F && <Sheet title={F[0]} onClose={() => setForm(null)}>{F[1] ? (() => { const C = F[1]!; return <C key={date} date={date} set={setDate} /> })() : <Reference done={() => setForm(null)} />}</Sheet>}
  </div>
}
