import { useMemo, useState } from 'react'
import { useDB } from '../app/estado'
import { deletePhoto, photos, savePhoto } from '../app/media'
import * as an from '../core/analitica'
import * as cu from '../core/cuerpo'
import GUIAS from '../core/datos/guias.json'
import { dmy, human, isDate, today, type ISO } from '../core/fechas'
import * as st from '../core/storage'
import { simulationStart } from '../core/simulacion'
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
  const potential = useMemo(() => {
    const h = Number(f.height_cm?.replace(',', '.')), wrist = Number(f.wrist_cm?.replace(',', '.')), ankle = Number(f.ankle_cm?.replace(',', '.'))
    if (sex !== 'male' || !(h > 0 && wrist > 0 && ankle > 0)) return null
    try { return cu.buttPotential(h, wrist, ankle) } catch { return null }
  }, [f, sex])
  const labels: Record<string, string> = { chest: 'Pecho', biceps: 'Brazo', forearm: 'Antebrazo', neck: 'Cuello', thigh: 'Muslo', calf: 'Pantorrilla' }
  return <div className="stack"><Field label="Sexo (tablas de fuerza y ecuaciones)"><select className="input" value={sex} onChange={e => setSex(e.target.value)}><option value="male">Hombre</option><option value="female">Mujer</option></select></Field>
    <div className="grid2">{keys.map(([k, l]) => <Num key={k} label={l} value={f[k]} onChange={v => setF({ ...f, [k]: v })} />)}</div>
    <p className="tiny muted">Para estimar potencial muscular, mide la circunferencia de la muñeca y del tobillo sobre la zona ósea, sin apretar la cinta.</p>
    {potential ? <div className="card stack">
      <h3>Referencias estimadas por estructura ósea</h3>
      <div className="grid2">
        <Stat label="Peso estimado máx. (10 % grasa)" value={nf(potential.weight, 1)} unit="kg" />
        <Stat label="Masa magra estimada" value={nf(potential.lbm, 1)} unit="kg" />
      </div>
      <div className="grid2">{Object.entries(potential.circ).map(([k, v]) => <Stat key={k} label={`${labels[k]} · referencia`} value={nf(v, 1)} unit="cm" />)}</div>
      {potential.warn.map(w => <p key={w} className="tiny muted">{w}</p>)}
      <p className="tiny muted">Modelo Casey Butt: utiliza estatura, muñeca y tobillo. Son estimaciones de potencial muscular, no límites anatómicos ni garantías de resultado. Las referencias disponibles aparecen como líneas horizontales en los gráficos correspondientes.</p>
    </div> : <p className="tiny muted">Completa estatura, muñeca y tobillo para calcular las referencias. El modelo Casey Butt disponible en FitLog está formulado para hombres.</p>}
    <button className="btn main full" onClick={() => attempt(() => { const v = keys.map(([k, l, a, b]) => [k, cu.optionalNumber(f[k], a, b, l)] as const); st.tx(() => { v.forEach(([k, n]) => st.setSetting(k, n ?? '')); st.setSetting('strengthlevel_gender', sex) }); toast('Datos guardados'); done?.() })}>Guardar</button></div>
}


function bodyEquations(metric: string, eq: string | null): string[] {
  const h = cu.kvFloat('height_cm'), wrist = cu.kvFloat('wrist_cm'), ankle = cu.kvFloat('ankle_cm')
  const out: string[] = []
  const butt = h && wrist && ankle ? cu.buttPotential(h, wrist, ankle) : null
  if (metric === cu.WEIGHT_METRIC && !butt) out.push('Para calcular el peso de referencia por estructura ósea, completa estatura, circunferencia de muñeca y circunferencia de tobillo en Datos personales.')
  if (metric === cu.WEIGHT_METRIC && butt) {
    const H = h! / 2.54, W = wrist! / 2.54, A = ankle! / 2.54
    out.push(`Entradas del modelo: estatura ${nf(h, 1)} cm (${nf(H, 2)} in), muñeca ${nf(wrist, 1)} cm (${nf(W, 2)} in), tobillo ${nf(ankle, 1)} cm (${nf(A, 2)} in).`)
    out.push(`Casey Butt · masa magra (kg) = H^1,5 × (√W / 22,667 + √A / 17,0104) × (1 + %grasa / 224) × 0,45359237; H, W y A se expresan en pulgadas. Referencia mostrada: ${nf(butt.lbm, 1)} kg de masa magra a 10 % de grasa.`)
    out.push(`Peso de referencia = masa magra / (1 − 0,10) = ${nf(butt.lbm, 1)} / 0,90 = ${nf(butt.weight, 1)} kg.`)
    out.push('La referencia estatura − 100 es solo un escenario orientativo; no es un límite fisiológico.')
  }
  const site = metric.replace(' (cm)', '')
  const formulas: Record<string, string> = {
    Pecho: 'Pecho (cm) = (1,6817 × muñeca + 1,3759 × tobillo + 0,3314 × estatura) × 2,54.',
    Brazo: 'Brazo (cm) = (1,2033 × muñeca + 0,1236 × estatura) × 2,54.',
    Antebrazo: 'Antebrazo (cm) = (0,9626 × muñeca + 0,0989 × estatura) × 2,54.',
    Cuello: 'Cuello (cm) = (1,1424 × muñeca + 0,1236 × estatura) × 2,54.',
    Muslo: 'Muslo (cm) = (1,3868 × tobillo + 0,1805 × estatura) × 2,54.',
    Pantorrilla: 'Pantorrilla (cm) = (0,9298 × tobillo + 0,121 × estatura) × 2,54.'
  }
  if (formulas[site] && !butt) out.push('Completa estatura, muñeca y tobillo en Datos personales para calcular la referencia Casey Butt de esta circunferencia.')
  if (formulas[site] && butt) {
    const H = h! / 2.54, W = wrist! / 2.54, A = ankle! / 2.54
    const key: Record<string, keyof typeof butt.circ> = { Pecho: 'chest', Brazo: 'biceps', Antebrazo: 'forearm', Cuello: 'neck', Muslo: 'thigh', Pantorrilla: 'calf' }
    out.push(`Entradas: H=${nf(H, 2)} in, muñeca=${nf(W, 2)} in, tobillo=${nf(A, 2)} in.`)
    out.push(`Casey Butt · ${formulas[site]} Referencia calculada para ${site.toLowerCase()}: ${nf(butt.circ[key[site]], 1)} cm.`)
  }
  if (butt && ['Hombros', 'Cadera', 'Cintura'].includes(site)) out.push('Casey Butt no proporciona una ecuación de límite para esta circunferencia; FitLog no inventa una referencia ósea para ella.')
  const method = (eq ?? '').replace(/^Calculado · /, '').replace(/^Guardada · /, '')
  const bf: Record<string, string> = {
    'US Navy': '% grasa = 495 / (1,0324 − 0,19077 × log10(cintura − cuello) + 0,15456 × log10(estatura)) − 450. Cintas y estatura en cm.',
    YMCA: '% grasa = [−98,42 + 4,15 × cintura(in) − 0,082 × peso(lb)] / peso(lb) × 100.',
    RFM: '% grasa = 64 − 20 × estatura / cintura. Estatura y cintura en la misma unidad.',
    'Taylor 2024 · abdomen+peso': '% grasa = −27,05 + 2,06 × abdomen(in) − 0,12 × peso(lb).',
    'Taylor 2024 · abdomen+cadera+peso': '% grasa = −41,39 + 1,89 × abdomen(in) + 0,74 × cadera(in) − 0,17 × peso(lb).',
    'Deurenberg (adultos)': '% grasa = 1,2 × IMC + 0,23 × edad − 16,2. Fórmula de adultos; la estimación no es DXA.'
  }
  if (bf[method]) out.push(bf[method])
  if (metric === '% grasa' && method.includes('BIA')) out.push('El porcentaje procede de bioimpedancia de la báscula; no se calcula con una ecuación de FitLog y no equivale a DXA.')
  if (metric === 'Masa magra (kg)') out.push('Masa magra (kg) = peso × (1 − % grasa / 100).')
  if (metric === 'Masa grasa (kg)') out.push('Masa grasa (kg) = peso × % grasa / 100.')
  if (metric === 'FFMI' || metric === 'FFMI normalizado') {
    out.push('FFMI = masa magra (kg) / estatura(m)^2.')
    if (metric === 'FFMI normalizado') out.push('FFMI normalizado = FFMI + 6,3 × (1,8 − estatura en m).')
  }
  if (metric === 'IMC') out.push('IMC = peso (kg) / estatura(m)^2.')
  if (metric === 'Cintura / estatura') out.push('Relación cintura/estatura = circunferencia de cintura / estatura; ambas en la misma unidad.')
  if (!out.length) out.push('Esta serie muestra mediciones registradas directamente. No se aplica una ecuación de estimación a los valores observados.')
  if (method.includes('BIA') && metric !== '% grasa') out.push('El porcentaje de grasa utilizado como dato base procede de bioimpedancia de la báscula; no es una medición DXA.')
  if (!out.length && eq) out.push(`Serie calculada con el método: ${eq}. Consulta la ficha de composición corporal para ver los datos de entrada conservados.`)
  if (!out.length) out.push('Esta serie muestra mediciones registradas directamente. No se aplica una ecuación de estimación a los valores observados.')
  return [...new Set(out)]
}

const RANGES = [['90', '3 meses'], ['365', '1 año'], ['0', 'Todo']] as const
function Evolution() {
  const v = useDB(), rows = useMemo(cu.bodyRows, [v]), { series, source } = useMemo(() => cu.bodyMetrics(rows), [rows])
  const [name, setName] = useState(cu.WEIGHT_METRIC), [range, setRange] = useState<'90' | '365' | '0'>('365'), [extra, setExtra] = useState<string[]>([]), [weekly, setWeekly] = useState(false)
  const s = series.get(name) ?? series.get(cu.WEIGHT_METRIC)!, weight = name === cu.WEIGHT_METRIC, from = cu.cutoffFor(s.dates, Number(range))
  const bands = useMemo(() => (rows.length ? an.computeBodyPeriods(an.loadBodyPeriods(simulationStart() ?? rows[0][0]), rows.map(r => r[0]), rows.map(r => r[1])) : []), [rows])
  const lines: Line[] = [{ label: s.base_label ?? name, dates: s.dates, vals: s.vals, dots: s.meas }, ...s.calc.filter(c => extra.includes(c.label) && c.label !== s.eq).slice(0, 2).map(c => ({ label: c.label, dates: c.dates, vals: c.vals, lower: c.lower, upper: c.upper, dots: c.mask }))]
  if (weight && weekly) { const w = new Map<ISO, number[]>(); s.dates.forEach((d, i) => { const m = an.mondayOf(d); w.set(m, [...(w.get(m) ?? []), s.vals[i]]) }); lines[0] = { label: 'Media semanal', dates: [...w.keys()], vals: [...w.values()].map(x => x.reduce((a, b) => a + b, 0) / x.length) } }
  const cur = bands.find(b => b.d0 <= today() && today() < b.d1), deltas = cu.periodDeltas(bands, s)
  if (!rows.length && series.size === 1 && !series.get(cu.WEIGHT_METRIC)!.dates.length) return <p className="empty">Registra tu primer pesaje para ver la evolución.</p>
  return <div className="stack">
    <select className="input" aria-label="Métrica" value={name} onChange={e => { setName(e.target.value); setExtra([]) }}>{[...series.keys()].map(k => <option key={k}>{k}</option>)}</select>
    <Seg value={range} options={RANGES} onChange={setRange} />
    <div className="card"><Chart lines={lines} unit={s.unit} dec={s.dec} refs={s.refs} from={from} equations={bodyEquations(name, s.eq)} areas={weight ? bands.map(b => ({ from: b.d0, low: b.low.map(x => Math.min(...x)), high: b.high.map(x => Math.max(...x)), target: b.target })) : []} />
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
  return <div className="page"><Head title="Cuerpo"><IconButton name="mas" label="Más opciones" onClick={() => setMenu(true)} /></Head>
    <div className="grid2" style={{ marginBottom: 16 }}><button className="btn main full" onClick={() => add('peso')}>Registrar peso</button><button className="btn full" onClick={() => add('medidas')}>Registrar medidas</button></div>
    <div className="stats"><Stat label="Peso" value={nf(s.current, 2)} unit="kg" /><Stat label="Media 7 días" value={nf(s.avg7, 2)} unit="kg" note={s.n7 ? `${s.n7} pesajes` : undefined} /><Stat label="Cambio semanal" value={s.delta === null ? '—' : plus(s.delta, 2)} unit="kg" note={s.delta_pct === null ? undefined : plus(s.delta_pct, 2) + ' %'} /><Stat label="Grasa 7 días" value={nf(s.fat7)} unit="%" note={s.bmi ? `IMC ${nf(s.bmi)}` : undefined} /></div>
    {!wide ? <><div style={{ marginTop: 18 }}><Seg value={tab} options={[['evolucion', 'Evolución'], ['medidas', 'Medidas'], ['fotos', 'Fotos']]} onChange={setTab} /></div>
    <div style={{ marginTop: 12 }}>{tab === 'evolucion' ? <Evolution /> : tab === 'medidas' ? <Tape /> : <Photos />}</div></> :
    <div style={{ marginTop: 28 }}><div className="cols"><Evolution /><section><h2 style={{ marginBottom: 12 }}>Medidas</h2><Tape /></section></div><section className="section"><h2>Fotos</h2><Photos /></section></div>}
    {menu && <Sheet title="Registrar" onClose={() => setMenu(false)}><div className="list">{([['grasa', 'Estimar grasa corporal'], ['referencia', 'Datos personales']] as const).map(([k, l]) => <button key={k} className="item" onClick={() => add(k)}>{l}</button>)}</div></Sheet>}
    {F && <Sheet title={F[0]} onClose={() => setForm(null)}>{F[1] ? (() => { const C = F[1]!; return <C key={date} date={date} set={setDate} /> })() : <Reference done={() => setForm(null)} />}</Sheet>}
  </div>
}
