import { createRoot } from 'react-dom/client'
import { App } from './App'
import { boot } from './app/estado'
import { installBackButton, native } from './app/nativo'
import { account } from './app/red'
import { Login } from './ui/Acceso'
import './ui/estilos.css'
import './ui/Instalar'

const root = createRoot(document.getElementById('root')!)
installBackButton()
if (!native && import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
if (!account()) root.render(<Login />)
else boot().then(() => root.render(<App />), e => { console.error(e); root.render(<main className="login"><div className="stack"><h1>No se pudo abrir FitLog</h1><p className="muted">{String(e?.message ?? e)}</p><button className="btn main" onClick={() => location.reload()}>Reintentar</button></div></main>) })
