import { useState, type FormEvent } from 'react'
import { account, authCall } from '../app/red'
import { Field } from './base'

export function Login({ expired }: { expired?: boolean }) {
  const [create, setCreate] = useState(false), [f, setF] = useState({ name: '', email: expired ? account()?.email ?? '' : '', password: '' }), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await authCall(create ? 'sign-up/email' : 'sign-in/email', create ? f : { email: f.email, password: f.password }); window.location.reload() } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  const input = (k: keyof typeof f, label: string, type: string, auto: string) => <Field label={label}><input className="input" type={type} autoComplete={auto} required minLength={k === 'password' && create ? 8 : undefined} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>
  return <main className="login"><form className="stack" onSubmit={submit}><img src="./icono.svg" width="56" height="56" alt="" /><h1>{create ? 'Crea tu cuenta' : 'FitLog'}</h1><p className="muted">{expired ? 'Tu sesión terminó. Entra de nuevo; tus datos siguen en este dispositivo.' : create ? 'Tus entrenamientos, en todos tus dispositivos.' : 'Inicia sesión para continuar.'}</p>
    {create && input('name', 'Nombre', 'text', 'name')}{input('email', 'Correo', 'email', 'email')}{input('password', 'Contraseña', 'password', create ? 'new-password' : 'current-password')}
    {error && <p className="danger small" role="alert">{error}</p>}<button className="btn main full" disabled={busy}>{busy ? 'Un momento…' : create ? 'Crear cuenta' : 'Entrar'}</button>
    {!expired && <button type="button" className="btn plain full" onClick={() => { setCreate(!create); setError('') }}>{create ? 'Ya tengo cuenta' : 'Crear cuenta'}</button>}</form></main>
}
