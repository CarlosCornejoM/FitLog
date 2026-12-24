import { useState } from 'react'
import { addDays, isDate, today } from '../core/fechas'
import { leave, syncNow, useDB, useSync } from '../app/estado'
import { saveExerciseImage, savePhoto } from '../app/media'
import { native, saveFile } from '../app/nativo'
import { importBackups, syncDrive } from '../app/openscale'
import { account, authCall, setAccount } from '../app/red'
import { go } from '../app/ruta'
import * as an from '../core/analitica'
import * as ba from '../core/bascula'
import { bodyRows } from '../core/cuerpo'
import { importDesktop } from '../core/importar'
import { commit, importPeriods, normalizePhases, periods, state } from '../core/rutina'
import * as se from '../core/series'
import { clearSimulation, loadSimulation, simulated, simulationStart } from '../core/simulacion'
import * as st from '../core/storage'
import { attempt, Danger, Field, FileButton, Head, Num, Sheet, Switch, toast } from './base'
import { Reference } from './Cuerpo'
import { install, useInstall } from './Instalar'

const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer())
const jpeg = (d: Uint8Array) => new Blob([d as BlobPart])
type Panel = '' | 'cuenta' | 'perfil' | 'etapas' | 'bascula' | 'datos' | 'simulacion'

function AccountPanel() {
  const a = account()!, [name, setName] = useState(a.name), [old, setOld] = useState(''), [pass, setPass] = useState(''), [del, setDel] = useState('')
  return <><p className="muted">{a.email}</p><Field label="Nombre"><input className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
    <button className="btn full" onClick={() => attempt(async () => { await authCall('update-user', { name }); setAccount({ ...a, name }); toast('Nombre guardado') })}>Guardar nombre</button>
    <Field label="Contraseña actual"><input className="input" type="password" autoComplete="current-password" value={old} onChange={e => setOld(e.target.value)} /></Field><Field label="Contraseña nueva"><input className="input" type="password" autoComplete="new-password" value={pass} onChange={e => setPass(e.target.value)} /></Field>
    <button className="btn full" disabled={!old || !pass} onClick={() => attempt(async () => { await authCall('change-password', { currentPassword: old, newPassword: pass, revokeOtherSessions: true }); setOld(''); setPass(''); toast('Contraseña cambiada') })}>Cambiar contraseña</button>
    <button className="btn full" onClick={() => attempt(() => leave())}>Cerrar sesión</button><Danger label="Cerrar sesión descartando lo no subido" onConfirm={() => leave(true)} />
    <Field label="Para eliminar la cuenta, escribe tu contraseña"><input className="input" type="password" autoComplete="off" value={del} onChange={e => setDel(e.target.value)} /></Field>
    {del && <Danger label="Eliminar cuenta, datos y fotos" onConfirm={async () => { await authCall('delete-user', { password: del }); await leave(true) }} />}</>
}
function Stages() {
  const rows = bodyRows(), first = simulationStart() ?? rows[0]?.[0] ?? today()
  const [periods, setPeriods] = useState<an.BodyPeriod[]>(() => an.loadBodyPeriods(first))
  const [weeks, setWeeks] = useState(8)
  const change = (index: number, next: an.BodyPeriod) => setPeriods(old => old.map((p, i) => i === index ? next : p))
  const add = (kind: an.Kind) => {
    const start = periods.reduce((latest, p) => p[2] > latest ? p[2] : latest, first)
    setPeriods(old => [...old, [kind, start, addDays(start, weeks * 7)]])
  }
  const names: Record<an.Kind, string> = { bulk: 'Volumen', cut: 'Definición', normo: 'Mantenimiento' }
  return <div className="stack">
    <p className="small muted">Define el orden y las fechas de cada etapa con controles visuales. Si solo existe una etapa, FitLog la conserva y completa automáticamente el plan con ciclos posteriores de Volumen, Definición y Mantenimiento. Las fechas finales no se incluyen en la etapa siguiente.</p>
    {periods.map(([kind, start, end], i) => <div className="card stage-editor" key={i}>
      <div className="row between"><strong>Etapa {i + 1} · {names[kind]}</strong><button className="btn plain small" onClick={() => setPeriods(old => old.filter((_, j) => j !== i))}>Quitar</button></div>
      <div className="stage-types">
        {(['bulk', 'cut', 'normo'] as an.Kind[]).map(k => <button key={k} className={'btn ' + (kind === k ? 'main' : '')} aria-pressed={kind === k} onClick={() => change(i, [k, start, end])}>{names[k]}</button>)}
      </div>
      <div className="grid2">
        <Field label="Inicio"><input className="input" type="date" value={start} onChange={e => isDate(e.target.value) && change(i, [kind, e.target.value, end])} /></Field>
        <Field label="Fin"><input className="input" type="date" value={end} onChange={e => isDate(e.target.value) && change(i, [kind, start, e.target.value])} /></Field>
      </div>
    </div>)}
    <div className="card stack">
      <strong>Añadir una etapa</strong>
      <div className="stage-types">{([4, 8, 12, 16] as const).map(n => <button key={n} className={'btn ' + (weeks === n ? 'main' : '')} aria-pressed={weeks === n} onClick={() => setWeeks(n)}>{n} semanas</button>)}</div>
      <div className="stage-types">
        <button className="btn" onClick={() => add('bulk')}>+ Volumen</button>
        <button className="btn" onClick={() => add('cut')}>+ Definición</button>
        <button className="btn" onClick={() => add('normo')}>+ Mantenimiento</button>
      </div>
    </div>
    <button className="btn main full" onClick={() => attempt(() => { const parsed = an.parseBodyPeriods(an.serializeBodyPeriods(periods)); st.setSetting('body_periods', an.serializeBodyPeriods(parsed)); toast('Etapas guardadas') })}>Guardar etapas</button>
  </div>
}
function Scale() {
  const [url, setUrl] = useState(st.getSetting('openscale_drive_url')), [user, setUser] = useState(st.getSetting('openscale_drive_user')), [sel, setSel] = useState(ba.importSelection()), [fields, setFields] = useState(false), done = (n: number) => toast(n ? `${n} días actualizados` : 'Ya estaba al día')
  const save = () => { st.setSetting('openscale_drive_url', url.trim()); st.setSetting('openscale_drive_user', user.trim()); ba.saveImportSelection(sel) }
  return <><Field label="Carpeta pública de Google Drive (openScale)"><input className="input" inputMode="url" value={url} onChange={e => setUrl(e.target.value)} /></Field><Field label="Perfil de openScale (si hay varios)"><input className="input" value={user} onChange={e => setUser(e.target.value)} /></Field>
    <button className="btn main full" onClick={() => attempt(async () => { save(); done(await syncDrive()) })}>Guardar y sincronizar</button>
    <button className="btn plain" onClick={() => setFields(!fields)}>Campos que se importan</button>{fields && ba.fieldCatalog().filter(f => f.is_numeric && !f.is_internal).map(f => <div key={f.identity} className="row small" style={{ minHeight: 42 }}><span className="grow">{f.name}</span><Switch on={sel[f.identity]} label={f.name} onChange={v => f.identity !== 'builtin.weight' && setSel({ ...sel, [f.identity]: v })} /></div>)}
    <FileButton label="Importar ZIP de openScale" accept=".zip,application/zip" onFile={async f => { save(); done(await importBackups([{ name: f.name, data: await bytes(f) }])) }} />
    <FileButton label="Importar CSV de báscula" accept=".csv,text/csv,text/plain" onFile={async f => { const [r, bad] = ba.readScaleCSV(await f.text()), d = ba.pickPerDay(r, user.trim() || null, 'first'); ba.applyWeighings(d); toast(`${d.size} días importados${bad ? `, ${bad} filas omitidas` : ''}`) }} /></>
}
function Data() {
  const [busy, setBusy] = useState(false), out = (n: string, c: string, t = 'text/csv') => attempt(() => saveFile(n, c, t))
  return <><h3>Importar</h3><FileButton className="btn main full" label={busy ? 'Importando…' : 'FitLog de escritorio (fitlog.db)'} accept=".db,application/octet-stream,application/x-sqlite3" onFile={async f => {
      setBusy(true)
      try { const r = await importDesktop(await bytes(f)); for (const p of r.photos) await savePhoto(p.date, jpeg(p.data)); for (const i of r.images) await saveExerciseImage(i.name, jpeg(i.data)); toast(`${r.sets} series, ${r.body} pesajes, ${r.meas} medidas y ${r.photos.length} fotos`) } finally { setBusy(false) } }} />
    <FileButton label="Rutina (JSON)" accept=".json,application/json" onFile={async f => { const d = JSON.parse(await f.text()); if (Array.isArray(d.periods ?? d)) importPeriods(d.periods ?? d); else commit(normalizePhases(d)); toast('Rutina importada') }} />
    <FileButton label="Entrenamientos (CSV)" accept=".csv,text/csv,text/plain" onFile={async f => { const [n, bad] = await se.importTraining(await f.text()); toast(n || bad ? `${n} series importadas${bad ? `, ${bad} omitidas` : ''}` : 'Ese archivo ya se había importado') }} />
    <h3 style={{ marginTop: 22 }}>Exportar</h3><div className="grid2"><button className="btn" onClick={() => out('fitlog_entrenamientos.csv', se.exportTraining())}>Entrenamientos</button><button className="btn" onClick={() => out('fitlog_peso.csv', se.exportBody())}>Peso</button>
      <button className="btn" onClick={() => out('rutina.json', JSON.stringify({ routine: state.plan, periods: periods() }, null, 2), 'application/json')}>Rutina</button><button className="btn" onClick={() => attempt(() => saveFile('fitlog_copia.db', st.con.export(), 'application/x-sqlite3'))}>Copia completa</button></div></>
}

function Simulation() {
  const [busy, setBusy] = useState(false), on = simulated(), n = (x: number) => x.toLocaleString('es-CL')
  const load = () => { setBusy(true); setTimeout(() => { attempt(() => { const r = loadSimulation(); toast(`${n(r.sets)} series, ${n(r.body)} pesajes y ${n(r.meas)} medidas simuladas`) }); setBusy(false) }, 60) }
  return <><p className="muted">Genera entrenamientos, pesajes y medidas de ejemplo desde el inicio de tu rutina. La evolución del peso y la composición corporal sigue las etapas y duraciones que hayas guardado.</p>
    <p className="small muted">No reemplaza tus registros y se queda en este dispositivo: no se sube a tu cuenta. Si editas un dato simulado, pasa a ser tuyo.</p>
    <p className="small muted">Volumen, Definición y Mantenimiento controlan directamente el modelo de peso y composición corporal. Se conserva el orden, tipo y duración de tus etapas; el calendario se desplaza para comenzar en la fecha inicial de la simulación.</p>
    <button className="btn main full" disabled={busy} onClick={load}>{busy ? 'Generando…' : on ? 'Volver a generar' : 'Cargar simulación'}</button>
    {on && !busy && <Danger label="Quitar simulación" onConfirm={() => { const r = clearSimulation(); toast(`Simulación quitada: ${n(r.sets)} series y ${n(r.body)} pesajes`) }} />}</>
}

export function Settings() {
  useDB()
  const sync = useSync(), a = account(), [panel, setPanel] = useState<Panel>(''), [rest, setRest] = useState(st.getSetting('rest_seconds', '120')), can = useInstall()
  const status = sync.state === 'busy' ? 'Sincronizando…' : sync.state === 'error' ? sync.error : sync.last ? `Al día · ${new Date(sync.last).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}` : 'Pendiente'
  const item = (p: Panel, l: string, end = '') => <button className="item" onClick={() => setPanel(p)}><span className="grow">{l}</span><span className="end">{end}</span></button>
  const titles: Record<Panel, string> = { '': '', cuenta: 'Cuenta', perfil: 'Datos personales', etapas: 'Etapas corporales', bascula: 'Báscula', datos: 'Importar y exportar', simulacion: 'Simulación' }
  return <div className="page"><Head title="Ajustes" back /><div style={{ maxWidth: 640 }}>
    <div className="list">{item('cuenta', a?.name || 'Cuenta', a?.email)}<button className="item" onClick={() => attempt(async () => { await syncNow(); toast('Todo al día') })}><span className="grow">Sincronizar<br /><span className={'tiny ' + (sync.state === 'error' ? 'danger' : 'muted')}>{status}</span></span></button></div>
    <section className="section"><h2>Entrenamiento</h2><div className="list"><button className="item" onClick={() => go('rutina')}>Rutina y períodos</button>
      <div className="item"><span className="grow">Descanso al guardar</span><Switch on={st.getSetting('auto_rest', '0') === '1'} label="Descanso al guardar" onChange={v => st.setSetting('auto_rest', v ? 1 : 0)} /></div><div className="item"><span className="grow">Sonido del descanso</span><Switch on={st.getSetting('local.sonido', '1') === '1'} label="Sonido del descanso" onChange={v => st.setSetting('local.sonido', v ? 1 : 0)} /></div>
      <div className="item"><span className="grow">Segundos de descanso</span><div style={{ width: 90 }} onBlur={() => attempt(() => { const n = Number(rest); if (!(n >= 5 && n <= 3600)) throw new Error('Entre 5 y 3600 segundos.'); st.setSetting('rest_seconds', Math.round(n)) })}><Num label="" value={rest} onChange={setRest} /></div></div></div></section>
    <section className="section"><h2>Cuerpo y datos</h2><div className="list">{item('perfil', 'Datos personales')}{item('etapas', 'Etapas corporales')}{item('bascula', 'Báscula openScale')}{item('datos', 'Importar y exportar')}{item('simulacion', 'Simulación', simulated() ? 'Activa' : '')}</div></section>
    <section className="section"><h2>Créditos</h2><p className="small muted">Las animaciones de ejercicios provienen de <a href="https://github.com/laurentwu/open-exercises-dataset" target="_blank" rel="noreferrer">Open Exercises Dataset</a>, de Laurent Wu, bajo licencia <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p></section>
    {!native && can && <button className="btn main full" style={{ marginTop: 28 }} onClick={install}>Instalar FitLog</button>}</div>
    {panel && <Sheet title={titles[panel]} onClose={() => setPanel('')}>{panel === 'cuenta' ? <AccountPanel /> : panel === 'perfil' ? <Reference done={() => setPanel('')} /> : panel === 'etapas' ? <Stages /> : panel === 'bascula' ? <Scale /> : panel === 'datos' ? <Data /> : <Simulation />}</Sheet>}
  </div>
}
