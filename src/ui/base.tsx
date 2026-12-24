import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { pushLayer } from '../app/ruta'
import { exerciseImage, imageUrl, resolveExerciseGif } from '../app/media'

const PATHS = {
  entreno: 'M9 12h6M6.5 7v10M17.5 7v10M3 9.5v5M21 9.5v5', ejercicios: 'M4 6h16M4 12h16M4 18h10', cuerpo: 'M12 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM5 10h14M9 10v12M15 10v12M9 16h6',
  analisis: 'M4 20V10M10 20V4M16 20v-7M21 20H3', ajustes: 'M5 12h.01M12 12h.01M19 12h.01', atras: 'M15 5l-7 7 7 7', mas: 'M12 5v14M5 12h14', calendario: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  reloj: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 2M9 2h6', sigue: 'M9 5l7 7-7 7', buscar: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', cerrar: 'M6 6l12 12M18 6L6 18' }
export type IconName = keyof typeof PATHS
export const Icon = ({ name }: { name: IconName }) => <svg viewBox="0 0 24 24" aria-hidden="true" strokeWidth={name === 'ajustes' ? 3 : undefined} style={name === 'ajustes' ? { strokeWidth: 3 } : undefined}><path d={PATHS[name]} /></svg>
export const IconButton = ({ name, label, onClick }: { name: IconName; label: string; onClick: () => void }) => <button className="icon" aria-label={label} onClick={onClick}><Icon name={name} /></button>

export const Head = ({ title, sub, back, children }: { title: string; sub?: ReactNode; back?: boolean; children?: ReactNode }) => (
  <header className="head">{back && <IconButton name="atras" label="Volver" onClick={() => window.history.back()} />}<div><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>{children}</header>)

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => pushLayer(onClose))
  return <><div className="shade" onClick={onClose} /><div className="sheet stack" role="dialog" aria-modal="true" aria-label={title}><div className="grab" /><div className="row between"><h2>{title}</h2><IconButton name="cerrar" label="Cerrar" onClick={onClose} /></div>{children}</div></>
}

export const Seg = <T extends string>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) => (
  <div className="seg" role="tablist">{options.map(([v, l]) => <button key={v} role="tab" aria-selected={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>)

export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}</label>
export const Num = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => <Field label={label}><input className="input" inputMode="decimal" value={value} onChange={e => onChange(e.target.value)} /></Field>
export const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) => <button className={'switch' + (on ? ' on' : '')} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>
export const Stat = ({ label, value, unit, note }: { label: string; value: ReactNode; unit?: string; note?: ReactNode }) => (
  <div className="card stat"><div className="small muted">{label}</div><div className="v num">{value}{unit && value !== '—' && <small>{unit}</small>}</div>{note && <div className="tiny muted">{note}</div>}</div>)

export function Stepper({ label, value, step, onChange, decimal }: { label: string; value: string; step: number; onChange: (v: string) => void; decimal?: boolean }) {
  const move = (d: number) => { const n = Number(value.replace(',', '.')) || 0; onChange(String(Math.max(0, Math.round((n + d) * 100) / 100)).replace('.', ',')) }
  return <Field label={label}><div className="step"><button type="button" tabIndex={-1} aria-label={`Menos ${label}`} onClick={e => { e.preventDefault(); move(-step) }}>−</button>
    <input inputMode={decimal ? 'decimal' : 'numeric'} aria-label={label} value={value} onFocus={e => e.target.select()} onChange={e => onChange(e.target.value)} />
    <button type="button" tabIndex={-1} aria-label={`Más ${label}`} onClick={e => { e.preventDefault(); move(step) }}>+</button></div></Field>
}

let show: (m: { text: string; bad: boolean } | null) => void = () => {}
export const toast = (text: string, bad = false) => show({ text, bad })
export const fail = (e: unknown) => toast((e as Error)?.message || 'No se pudo completar.', true)
/** Ejecuta y muestra el error, si lo hay. */
export const attempt = (fn: () => unknown) => { try { const r = fn(); if (r instanceof Promise) r.catch(fail) } catch (e) { fail(e) } }
export function Toasts() {
  const [m, set] = useState<{ text: string; bad: boolean } | null>(null)
  show = set
  useEffect(() => { if (!m) return; const t = setTimeout(() => set(null), m.bad ? 5000 : 2600); return () => clearTimeout(t) }, [m])
  return m && <div className={'toast' + (m.bad ? ' bad' : '')} role="status" onClick={() => set(null)}>{m.text}</div>
}

/** Botón destructivo: pide un segundo toque. */
export function Danger({ label, onConfirm }: { label: string; onConfirm: () => unknown }) {
  const [sure, set] = useState(false)
  useEffect(() => { if (!sure) return; const t = setTimeout(() => set(false), 4000); return () => clearTimeout(t) }, [sure])
  return <button className="btn del full" onClick={() => (sure ? attempt(onConfirm) : set(true))}>{sure ? 'Toca otra vez para confirmar' : label}</button>
}
export const FileButton = ({ label, accept, onFile, className = 'btn full' }: { label: string; accept: string; onFile: (f: File) => unknown; className?: string }) => (
  <label className={className}>{label}<input className="file" type="file" accept={accept} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) attempt(() => onFile(f)) }} /></label>)

export function BlobImage({ path, className, alt = '' }: { path: string; className?: string; alt?: string }) {
  const [src, set] = useState(''), [error, setError] = useState(false)
  useEffect(() => { let live = true; set(''); setError(false); imageUrl(path).then(u => live && set(u), () => live && setError(true)); return () => { live = false } }, [path])
  return src ? <img src={src} className={className} alt={alt} /> : <div className={className} title={error ? 'Imagen no disponible sin conexión' : undefined} />
}
export function ExerciseImage({ id, name, className }: { id: number; name: string; className: string }) {
  const i = exerciseImage(id, name)
  const [sourceIndex, setSourceIndex] = useState(0), [catalogUrl, setCatalogUrl] = useState<string | null | undefined>(undefined)
  const fallbackUrls = i?.urls ?? []
  const urls = catalogUrl ? [catalogUrl, ...fallbackUrls.filter(url => url !== catalogUrl)] : fallbackUrls
  useEffect(() => {
    let live = true
    setSourceIndex(0); setCatalogUrl(undefined)
    if (!i?.path) resolveExerciseGif(id, name).then(url => { if (live) { setSourceIndex(0); setCatalogUrl(url) } })
    return () => { live = false }
  }, [id, name])
  if (i?.path) return <BlobImage path={i.path} className={className} />
  const src = urls[sourceIndex]
  return src
    ? <img src={src} loading="lazy" className={className} alt={name} onError={() => {
      if (catalogUrl && sourceIndex === 0) { setCatalogUrl(null); setSourceIndex(0) }
      else setSourceIndex(n => Math.min(n + 1, urls.length))
    }} />
    : <div className={className + ' none'}><Icon name="entreno" /></div>
}
const WIDE = window.matchMedia('(min-width:960px)')
export const useWide = () => useSyncExternalStore(f => { WIDE.addListener(f); return () => WIDE.removeListener(f) }, () => WIDE.matches)
export const nf = (n: number | null | undefined, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : n.toLocaleString('es-CL', { maximumFractionDigits: d, useGrouping: Math.abs(n) >= 10000 }))
export const plus = (n: number, d = 1) => (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n), d)
