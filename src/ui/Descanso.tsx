import { useEffect, useRef, useState } from 'react'
import { buzz, cancelRest, scheduleRest } from '../app/nativo'
import { pushLayer } from '../app/ruta'
import * as st from '../core/storage'

let open: (s: number) => void = () => {}
export const startRest = (seconds = Number(st.getSetting('rest_seconds', '120')) || 120) => open(seconds)
const beep = (name: string, volume: number) => { if (st.getSetting('local.sonido', '1') === '0') return; const a = new Audio(`./sonidos/${name}.wav`); a.volume = volume; a.play().catch(() => {}) }

export function Rest() {
  const [end, setEnd] = useState(0), [left, setLeft] = useState(0), last = useRef(-1)
  open = s => { last.current = -1; const e = Date.now() + s * 1000; setLeft(s); setEnd(e); scheduleRest(new Date(e)) }
  const close = () => { cancelRest(); setEnd(0) }
  useEffect(() => { if (end) return pushLayer(close) })
  useEffect(() => {
    if (!end) return
    let wake: any, gone = false
    ;(navigator as any).wakeLock?.request('screen').then((w: any) => { if (gone) w.release(); else wake = w }, () => {})
    const t = setInterval(() => {
      const n = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      if (n === last.current) return
      last.current = n
      setLeft(n)
      if (n > 0) beep('rest_tick', 0.14)
      else { clearInterval(t); beep('rest_finish', 0.48); buzz(); setTimeout(() => setEnd(e => (e === end ? 0 : e)), 1800) }
    }, 100)
    return () => { gone = true; clearInterval(t); wake?.release() }
  }, [end])
  if (!end) return null
  const add = (s: number) => { const e = Math.max(Date.now() + 1000, end + s * 1000); setEnd(e); scheduleRest(new Date(e)) }
  return <div className="rest" role="timer"><p className="muted">{left ? 'Descanso' : 'Siguiente serie'}</p><div className="clock num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</div>
    <div className="row" style={{ margin: '36px 0 14px' }}><button className="btn" onClick={() => add(-15)}>−15 s</button><button className="btn" onClick={() => add(15)}>+15 s</button></div><button className="btn plain" onClick={close}>Terminar</button></div>
}
