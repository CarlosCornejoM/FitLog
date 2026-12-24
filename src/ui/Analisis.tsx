import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useDB } from '../app/estado'
import { saveFile } from '../app/nativo'
import { post } from '../app/red'
import { weekCompare } from '../core/analitica'
import { planSnapshot, recommendations } from '../core/asesor'
import { addDays, human, monday, today } from '../core/fechas'
import { aiPrompt, analysisAnchor, buildDataset, report, reportText, SCALES, type Scale } from '../core/informe'
import * as nu from '../core/nutricion'
import { byId, selectedId, periods } from '../core/rutina'
import * as st from '../core/storage'
import { attempt, Danger, Head, IconButton, nf, Seg, Sheet, Stat } from './base'
import { Markdown } from './Markdown'
import { simulationStart } from '../core/simulacion'
import { VolumeBars } from './Volumen'

function Volume() {
  useDB()
  const [mon, setMon] = useState(monday(today())), w = weekCompare(mon), plan = byId(selectedId()) ?? periods()[0], tips = recommendations(planSnapshot(plan))
  return <div className="cols"><div className="stack"><div className="row between"><IconButton name="atras" label="Semana anterior" onClick={() => setMon(addDays(mon, -7))} /><h2 className="num">{human(mon)} – {human(addDays(mon, 6))}</h2><IconButton name="sigue" label="Semana siguiente" onClick={() => setMon(addDays(mon, 7))} /></div>
    <div className="stats"><Stat label="Series hechas" value={w.done_total} unit={`/ ${w.plan_total}`} /><Stat label="Volumen equivalente" value={nf(w.done_volume_total)} unit={`/ ${nf(w.plan_volume_total)}`} /></div>
    <div className="card"><VolumeBars monday={mon} full /></div></div>
    <section><h2 style={{ marginBottom: 12 }}>Sugerencias para «{plan.name}»</h2><div className="stack">{tips.map((t, i) => <div className="card" key={i}><h3>{t.titulo}</h3><p className="small muted" style={{ marginTop: 5 }}>{t.interpretacion} {t.sugerencia}</p></div>)}</div></section></div>
}
const range = (a: number | null, b: number | null) => (a === null || b === null ? undefined : `${nf(a, 0)}–${nf(b, 0)} g`)
function Nutrition() {
  useDB()
  const t = nu.automaticTargets(today()), phase = st.getSetting('nutrition_phase'), planned = st.getSetting('body_periods').trim() !== '' || simulationStart() !== null
  const [formulaOpen, setFormulaOpen] = useState(false), hold = useRef<number | null>(null)
  const clearHold = () => { if (hold.current !== null) window.clearTimeout(hold.current); hold.current = null }
  const startHold = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    clearHold(); hold.current = window.setTimeout(() => setFormulaOpen(true), 600)
  }
  if (!t) return <p className="empty">Registra tu peso para calcular tus objetivos.</p>
  const equations = nu.nutritionEquations(t)
  return <div className="stack">
    <div className="stats nutrition-stats" onPointerDown={startHold} onPointerUp={clearHold} onPointerLeave={clearHold} onContextMenu={e => { e.preventDefault(); setFormulaOpen(true) }}>
      <Stat label="Energía" value={nf(t.kcal_goal, 0)} unit="kcal" note={t.kcal_low !== null ? `${nf(t.kcal_low, 0)}–${nf(t.kcal_high, 0)}` : undefined} />
      <Stat label="Proteína" value={nf(t.protein_g, 0)} unit="g" note={range(t.protein_min_g, t.protein_max_g)} />
      <Stat label="Carbohidratos" value={nf(t.carbs_g, 0)} unit="g" note={range(t.carbs_min_g, t.carbs_max_g)} />
      <Stat label="Grasa" value={nf(t.fat_g, 0)} unit="g" note={range(t.fat_min_g, t.fat_max_g)} />
    </div>
    <div className="row between"><p className="tiny muted">Mantén presionados los objetivos para ver las ecuaciones y supuestos.</p><button className="btn plain small" onClick={() => setFormulaOpen(true)}>Ver ecuaciones</button></div>
    <div className="card"><h2>{nu.PHASES[t.phase].name}</h2><p className="small muted">{t.phase_source}</p><p className="small muted" style={{ marginTop: 8 }}>Son objetivos recomendados, no consumo registrado. {t.energy_source}.</p>
      <p className="tiny muted" style={{ marginTop: 8 }}>Peso de referencia: {nf(t.weight_kg, 2)} kg · entrenamiento: {t.training.sessions_28d} sesiones en 28 días{t.bmr ? ` · BMR de báscula del ${t.bmr.date}` : ' · sin BMR reciente'}.</p>
    </div>
    {!planned && <><h3>Estrategia preferida</h3><Seg value={phase} options={[['', 'Automática'], ['bulk', 'Volumen'], ['maintain', 'Mantener'], ['cut', 'Definición']]} onChange={v => st.setSetting('nutrition_phase', v)} /><p className="tiny muted">Las etapas del plan corporal tienen prioridad sobre esta preferencia.</p></>}
    {formulaOpen && <Sheet title="Cálculo de objetivos nutricionales" onClose={() => setFormulaOpen(false)}>
      <div className="stack">{equations.map((line, i) => <p className="small" key={i}>{line}</p>)}</div>
    </Sheet>}
  </div>
}
function AI() {
  useDB()
  const [scale, setScale] = useState<Scale>('Todo el historial'), [detail, setDetail] = useState<'profundo' | 'rapido'>('profundo'), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState<number | null>(null), [part, setPart] = useState('0'), [ask, setAsk] = useState(false)
  const list = st.query('SELECT id,created_at,scale,question FROM ai_analyses ORDER BY created_at DESC,id DESC LIMIT 100'), id = open ?? list[0]?.[0], doc = id ? st.query('SELECT answer,question,created_at FROM ai_analyses WHERE id=?', [id])[0] : null
  const local = useMemo(() => (doc ? '' : reportText(report(scale))), [doc === null, scale])
  const run = async (question = '', prior = '') => {
    setAsk(false); setBusy(true)
    try {
      const data = buildDataset(scale, undefined, detail), r = await post<{ answer: string; model: string; usage: unknown }>('/api/ai', { prompt: aiPrompt(data, question, prior), detail }, 280_000)
      setOpen(st.execute('INSERT INTO ai_analyses(id,created_at,source,scale,cutoff,model,question,answer,usage_json) VALUES(?,?,?,?,?,?,?,?,?)', [st.newId(), new Date().toISOString(), 'all', scale, analysisAnchor(), r.model, question, r.answer, JSON.stringify(r.usage)]))
      setPart('0'); setQ('')
    } finally { setBusy(false) }
  }
  const parts = doc ? String(doc[0]).split(/\n(?=## )/) : [], title = (p: string, i: number) => /^##\s+(.*)/.exec(p)?.[1].replace(/[*#]/g, '').replace(/^\d+[.)]\s*/, '') ?? (i ? 'Sección' : 'Inicio')
  return <div className="stack">
    <button className="btn main" disabled={busy} onClick={() => setAsk(true)}>{busy ? 'Analizando… puede tardar unos minutos' : 'Nuevo análisis'}</button>
    {!doc ? <div className="card"><h2>Resumen local</h2><pre className="small muted" style={{ whiteSpace: 'pre-wrap', font: 'inherit', fontSize: 14 }}>{local}</pre></div> : <>
      {list.length > 1 && <select className="input" aria-label="Informe" value={id} onChange={e => { setOpen(Number(e.target.value)); setPart('0') }}>{list.map(([i, d, s, qq]) => <option key={i} value={i}>{human(String(d).slice(0, 10))} · {qq || s}</option>)}</select>}
      {doc[1] && <p className="muted">{doc[1]}</p>}
      {parts.length > 1 && <Seg value={part} options={parts.map((p, i) => [String(i), title(p, i)] as const)} onChange={setPart} />}
      <Markdown text={parts[Number(part)] ?? ''} />
      <div className="row"><input className="input grow" placeholder="Preguntar sobre este informe" value={q} onChange={e => setQ(e.target.value)} /><button className="btn" disabled={busy || !q.trim()} onClick={() => attempt(() => run(q, doc[0]))}>Enviar</button></div>
      <button className="btn full" onClick={() => attempt(() => saveFile('informe-fitlog.md', doc[0], 'text/markdown'))}>Exportar</button>
      <Danger key={id} label="Eliminar informe" onConfirm={() => { st.execute('DELETE FROM ai_analyses WHERE id=?', [id]); setOpen(null) }} /></>}
    {ask && <Sheet title="Nuevo análisis" onClose={() => setAsk(false)}><Seg value={scale} options={(Object.keys(SCALES) as Scale[]).map(s => [s, s] as const)} onChange={setScale} /><Seg value={detail} options={[['profundo', 'Completo'], ['rapido', 'Resumido']]} onChange={setDetail} />
      <p className="small muted">Se envían a Google Gemini tus entrenamientos, peso, medidas y rutina. No se envían fotos, nombre ni correo.</p><button className="btn main full" onClick={() => attempt(() => run())}>Analizar</button></Sheet>}
  </div>
}
export function Analysis() {
  const [tab, setTab] = useState<'volumen' | 'nutricion' | 'ia'>('volumen')
  return <div className="page"><Head title="Análisis" /><div style={{ marginBottom: 18 }}><Seg value={tab} options={[['volumen', 'Volumen'], ['nutricion', 'Nutrición'], ['ia', 'Informe IA']]} onChange={setTab} /></div>{tab === 'volumen' ? <Volume /> : tab === 'nutricion' ? <Nutrition /> : <AI />}</div>
}
