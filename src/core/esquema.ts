/** Esquema local. Mantiene las tablas de FitLog; las imágenes guardan solo su ruta en Vercel Blob. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS cats(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS exs(id INTEGER PRIMARY KEY, name TEXT UNIQUE, cat INTEGER, protocol INTEGER DEFAULT 0, custom INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sets(id INTEGER PRIMARY KEY, date TEXT, ex INTEGER, w REAL, r INTEGER);
CREATE TABLE IF NOT EXISTS body(date TEXT PRIMARY KEY, w REAL, fat REAL);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS meas(date TEXT, site TEXT, v REAL, PRIMARY KEY(date, site));
CREATE TABLE IF NOT EXISTS scale(date TEXT PRIMARY KEY, visceral REAL, bmr REAL, bmi REAL, tdee REAL);
CREATE TABLE IF NOT EXISTS scale_extra(date TEXT NOT NULL, identity TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '', value REAL NOT NULL, PRIMARY KEY(date, identity));
CREATE TABLE IF NOT EXISTS nutrition(date TEXT PRIMARY KEY,
  protein_g REAL CHECK (protein_g IS NULL OR (protein_g>=0 AND protein_g<=1000)),
  carbs_g REAL CHECK (carbs_g IS NULL OR (carbs_g>=0 AND carbs_g<=2000)),
  fat_g REAL CHECK (fat_g IS NULL OR (fat_g>=0 AND fat_g<=1000)),
  kcal_goal REAL CHECK (kcal_goal IS NULL OR (kcal_goal>=500 AND kcal_goal<=10000)),
  phase TEXT CHECK (phase IS NULL OR phase IN ('bulk','maintain','cut')));
CREATE TABLE IF NOT EXISTS fat_estimates(date TEXT NOT NULL, method TEXT NOT NULL,
  value_pct REAL NOT NULL CHECK (value_pct > -100 AND value_pct < 200),
  selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0,1)),
  inputs_json TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY(date,method));
CREATE TABLE IF NOT EXISTS exercise_images(k TEXT PRIMARY KEY, path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS progress_photos(date TEXT PRIMARY KEY, label TEXT NOT NULL DEFAULT '', path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS imported_training_files(sha256 TEXT PRIMARY KEY, imported_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS imported_openscale_files(sha256 TEXT NOT NULL, user_key TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', imported_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY(sha256,user_key));
CREATE TABLE IF NOT EXISTS ai_analyses(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, source TEXT NOT NULL, scale TEXT NOT NULL, cutoff TEXT NOT NULL, model TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, usage_json TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS idx_sets_date_ex ON sets(date,ex);
CREATE INDEX IF NOT EXISTS idx_sets_ex_date ON sets(ex,date,id);
CREATE INDEX IF NOT EXISTS idx_meas_site_date ON meas(site,date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fat_estimates_one_selected ON fat_estimates(date) WHERE selected=1;
`

/** Tablas sincronizadas con Turso: clave primaria y columnas. */
export const TABLES: Record<string, { pk: string[]; cols: string[] }> = {
  cats: { pk: ['id'], cols: ['id', 'name'] },
  exs: { pk: ['id'], cols: ['id', 'name', 'cat', 'protocol', 'custom'] },
  sets: { pk: ['id'], cols: ['id', 'date', 'ex', 'w', 'r'] },
  body: { pk: ['date'], cols: ['date', 'w', 'fat'] },
  kv: { pk: ['k'], cols: ['k', 'v'] },
  meas: { pk: ['date', 'site'], cols: ['date', 'site', 'v'] },
  scale: { pk: ['date'], cols: ['date', 'visceral', 'bmr', 'bmi', 'tdee'] },
  scale_extra: { pk: ['date', 'identity'], cols: ['date', 'identity', 'label', 'unit', 'value'] },
  nutrition: { pk: ['date'], cols: ['date', 'protein_g', 'carbs_g', 'fat_g', 'kcal_goal', 'phase'] },
  fat_estimates: { pk: ['date', 'method'], cols: ['date', 'method', 'value_pct', 'selected', 'inputs_json', 'recorded_at'] },
  exercise_images: { pk: ['k'], cols: ['k', 'path'] },
  progress_photos: { pk: ['date'], cols: ['date', 'label', 'path'] },
  imported_training_files: { pk: ['sha256'], cols: ['sha256', 'imported_at'] },
  imported_openscale_files: { pk: ['sha256', 'user_key'], cols: ['sha256', 'user_key', 'source_name', 'imported_at'] },
  ai_analyses: { pk: ['id'], cols: ['id', 'created_at', 'source', 'scale', 'cutoff', 'model', 'question', 'answer', 'usage_json'] },
}

/** Ajustes de este dispositivo: nunca salen del dispositivo. */
export const LOCAL_PREFIX = 'local.'

const pkExpr = (row: string, pk: string[]) => `json_array(${pk.map(c => `${row}.${c}`).join(',')})`

/** Registro de cambios pendientes; se silencia mientras se aplican datos remotos. */
export const OUTBOX = `
CREATE TABLE IF NOT EXISTS _outbox(tbl TEXT NOT NULL, pk TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(tbl,pk));
CREATE TABLE IF NOT EXISTS _demo(tbl TEXT NOT NULL, pk TEXT NOT NULL, PRIMARY KEY(tbl,pk)) WITHOUT ROWID;
${([['sets', 'id', 'date,w,r'], ['body', 'date', 'date,w,fat'], ['scale', 'date', 'date,visceral,bmr,bmi,tdee'], ['meas', 'date,site', 'date,site,v']] as const).map(([t, pk, cols]) => (['INSERT', `UPDATE OF ${cols}`, 'DELETE'] as const).map((op, i) => `CREATE TRIGGER IF NOT EXISTS _${t}_demo${i} AFTER ${op} ON ${t} BEGIN DELETE FROM _demo WHERE tbl='${t}' AND pk=${pkExpr(i === 2 ? 'OLD' : 'NEW', pk.split(','))}; END;`).join('\n')).join('\n')}
CREATE TABLE IF NOT EXISTS _sync(k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO _sync(k,v) VALUES('mute','0'),('cursor','0');
` + Object.entries(TABLES).map(([t, { pk, cols }]) => {
  const guard = (row: string) => `(SELECT v FROM _sync WHERE k='mute')='0'` + (t === 'kv' ? ` AND ${row}.k NOT LIKE '${LOCAL_PREFIX}%'` : '')
  const log = (row: string) => `INSERT INTO _outbox(tbl,pk) VALUES('${t}',${pkExpr(row, pk)}) ON CONFLICT(tbl,pk) DO UPDATE SET n=n+1;`
  const changed = cols.map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')
  return `
CREATE TRIGGER IF NOT EXISTS _${t}_i AFTER INSERT ON ${t} WHEN ${guard('NEW')} BEGIN ${log('NEW')} END;
CREATE TRIGGER IF NOT EXISTS _${t}_u AFTER UPDATE ON ${t} WHEN ${guard('NEW')} AND (${changed}) BEGIN ${log('OLD')} ${log('NEW')} END;
CREATE TRIGGER IF NOT EXISTS _${t}_d AFTER DELETE ON ${t} WHEN ${guard('OLD')} BEGIN ${log('OLD')} END;`
}).join('')
