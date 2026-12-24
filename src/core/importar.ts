/** Importa el fitlog.db del programa de escritorio en la cuenta actual. */
import HUELLAS from './datos/huellas.json'
import { isDate } from './fechas'
import { standardName } from './nombres'
import { loadSavedRoutine } from './rutina'
import { sha256 } from './series'
import * as st from './storage'

const SETTINGS = ['height_cm', 'wrist_cm', 'ankle_cm', 'age', 'manual_bf', 'body_periods', 'nutrition_phase', 'nutrition_prep_pct', 'routine_json', 'routine_periods_v1', 'routine_period_selected', 'protocol_start_date',
  'calendar_moves', 'rest_seconds', 'auto_rest', 'openscale_drive_url', 'openscale_drive_user', 'openscale_import_fields_v1', 'openscale_import_fields_schema', 'openscale_measurement_type_catalog_v1', 'strengthlevel_gender']
const BY_ID = ['strengthlevel_match', 'exercise_technique_video', 'exercise_technique_autodetected']
export interface Imported { sets: number; body: number; meas: number; photos: { date: string; data: Uint8Array }[]; images: { name: string; data: Uint8Array }[] }

/** Se puede repetir: las filas con la misma clave se actualizan, no se duplican. La simulación no se importa. */
export async function importDesktop(bytes: Uint8Array): Promise<Imported> {
  if (String.fromCharCode(...bytes.subarray(0, 15)) !== 'SQLite format 3') throw new Error('El archivo no es una base de FitLog.')
  const src = new st.SQL.Database(bytes)
  const all = (sql: string): any[][] => src.exec(sql)[0]?.values ?? []
  try {
    const tables = new Set(all("SELECT name FROM sqlite_master WHERE type='table'").map(r => r[0]))
    if (!['exs', 'sets', 'body', 'kv'].every(t => tables.has(t))) throw new Error('El archivo no es una base de FitLog.')
    const custom = new Set(all('PRAGMA table_info(exs)').map(r => r[1])).has('custom') ? 'COALESCE(e.custom,0)' : '0'
    const not = (table: string, where: string) => (tables.has(table) ? `WHERE ${where} NOT IN (SELECT * FROM ${table})` : '')
    const ids = new Map<number, number>()
    const out: Imported = { sets: 0, body: 0, meas: 0, photos: [], images: [] }
    st.tx(() => {
      for (const [id, raw, group, own] of all(`SELECT e.id,e.name,c.name,${custom} FROM exs e LEFT JOIN cats c ON c.id=e.cat`)) {
        const name = standardName(raw), found = st.query('SELECT id,custom FROM exs WHERE name=?', [name])[0]
        if (found) { ids.set(id, found[0]); if (own && !found[1]) st.con.run('UPDATE exs SET custom=1 WHERE id=?', [found[0]]); continue }
        if (group && !st.query('SELECT 1 FROM cats WHERE name=?', [group]).length) st.con.run('INSERT INTO cats(id,name) VALUES(?,?)', [st.newId(), group])
        st.con.run('INSERT INTO exs(id,name,cat,custom) VALUES(?,?,(SELECT id FROM cats WHERE name=?),?)', [st.newId(), name, group, own])
        ids.set(id, st.query('SELECT id FROM exs WHERE name=?', [name])[0][0])
      }
      for (const [id, d, ex, w, r] of all(`SELECT id,date,ex,w,r FROM sets ${not('demo_set_ids', 'id')}`)) if (ids.has(ex)) { st.con.run('INSERT OR REPLACE INTO sets(id,date,ex,w,r) VALUES(?,?,?,?,?)', [id, d, ids.get(ex)!, w, r]); out.sets++ }
      for (const r of all(`SELECT date,w,fat FROM body ${not('demo_body_dates', 'date')}`)) { st.con.run('INSERT OR REPLACE INTO body(date,w,fat) VALUES(?,?,?)', r); out.body++ }
      const copy = (t: string, cols: string, where = '') => { if (!tables.has(t)) return 0; const rows = all(`SELECT ${cols} FROM ${t} ${where}`); for (const r of rows) st.con.run(`INSERT OR REPLACE INTO ${t}(${cols}) VALUES(${r.map(() => '?').join(',')})`, r); return rows.length }
      copy('scale', 'date,visceral,bmr,bmi,tdee', not('demo_scale_dates', 'date'))
      out.meas = copy('meas', 'date,site,v', not('demo_meas_keys', '(date,site)'))
      copy('scale_extra', 'date,identity,label,unit,value')
      copy('nutrition', 'date,protein_g,carbs_g,fat_g,kcal_goal,phase')
      if (tables.has('fat_estimates')) for (const [d] of all('SELECT DISTINCT date FROM fat_estimates')) st.con.run('DELETE FROM fat_estimates WHERE date=?', [d])
      copy('fat_estimates', 'date,method,value_pct,selected,inputs_json,recorded_at')
      for (const [k, v] of all('SELECT k,v FROM kv')) {
        const [base, id] = String(k).split(':')
        if (SETTINGS.includes(k)) st.setSetting(k, v)
        else if (BY_ID.includes(base) && ids.has(Number(id))) st.setSetting(`${base}:${ids.get(Number(id))}`, v)
      }
    })
    if (tables.has('progress_photos')) out.photos = all('SELECT date,data FROM progress_photos ORDER BY id').filter(r => isDate(r[0])).map(([date, data]) => ({ date, data }))
    const factory = new Set(HUELLAS)
    if (tables.has('exercise_images')) {
      const stmt = src.prepare("SELECT k,data FROM exercise_images WHERE k LIKE 'exercise:%'")
      while (stmt.step()) { const [k, data] = stmt.get() as [string, Uint8Array]; if (!factory.has((await sha256(data)).slice(0, 12))) out.images.push({ name: standardName(k.slice(9)), data }) }
      stmt.free()
    }
    loadSavedRoutine()
    return out
  } finally { src.close() }
}
