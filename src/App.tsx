import { useEffect, useState } from 'react'
import { useSync } from './app/estado'
import { onExpired } from './app/red'
import { replace, useRoute } from './app/ruta'
import { Login } from './ui/Acceso'
import { Settings } from './ui/Ajustes'
import { Analysis } from './ui/Analisis'
import { Icon, Toasts } from './ui/base'
import { Body } from './ui/Cuerpo'
import { Rest } from './ui/Descanso'
import { Exercises } from './ui/Ejercicios'
import { Training } from './ui/Entreno'
import { Routine } from './ui/Rutina'

const NAV = [['entreno', 'Entreno'], ['ejercicios', 'Ejercicios'], ['cuerpo', 'Cuerpo'], ['analisis', 'Análisis']] as const
export function App() {
  const route = useRoute(), page = route[0], tab = page === 'ejercicio' ? 'ejercicios' : page === 'rutina' ? 'ajustes' : page, [expired, setExpired] = useState(false), sync = useSync()
  useEffect(() => onExpired(() => setExpired(true)), [])
  if (expired) return <Login expired />
  const items = NAV.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => replace(k)}><Icon name={k} />{l}</button>)
  return <><nav className="side" aria-label="Principal"><div className="brand">FitLog</div>{items}<div className="end"><button className={tab === 'ajustes' ? 'on' : ''} onClick={() => replace('ajustes')}><Icon name="ajustes" />Ajustes</button>{sync.state === 'error' && <p className="tiny danger" style={{ padding: '6px 14px' }}>{sync.error}</p>}</div></nav>
    <main className="app" key={tab}>{page === 'ejercicios' || page === 'ejercicio' ? <Exercises route={route} /> : page === 'cuerpo' ? <Body /> : page === 'analisis' ? <Analysis /> : page === 'ajustes' ? <Settings /> : page === 'rutina' ? <Routine /> : <Training route={route} />}</main>
    <nav className="nav" aria-label="Principal">{items}</nav><Rest /><Toasts /></>
}
