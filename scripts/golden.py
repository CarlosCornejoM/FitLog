"""Ejecuta las funciones ORIGINALES de FitLog y guarda sus resultados de referencia.

Uso:  python scripts/golden.py <copia de FitLog> <carpeta de salida> [--real]
Trabaja sobre una COPIA de fitlog.db. --real usa los datos propios en vez del historial sintético.
"""
import copy, datetime as dt, hashlib, json, math, os, random, shutil, sqlite3, sys, tempfile, types, zipfile
from pathlib import Path

app, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
REAL = '--real' in sys.argv
out.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp()); db = tmp / 'fitlog.db'
shutil.copy(app / 'fitlog.db', db)
os.environ.update(FITLOG_DB=str(db), QT_QPA_PLATFORM='offscreen')
sys.path.insert(0, str(app))
TODAY = '2026-12-24'
_Date = dt.date
class FixedDate(_Date):
    @classmethod
    def today(cls): return cls.fromisoformat(TODAY)
dt.date = FixedDate
D = FixedDate.fromisoformat

import numpy as np
from fitlog_app import (services, storage, state, demo, routine, schedule, exercises, analytics, body, nutrition, progression, completion, utils, insights,
    ai_analysis, hypertrophy_coach, strength_standards as ss, technique_videos as tv, scale_csv, openscale_sync as osc, muscle_volume, defaults, exercise_names, strengthlevel_live)
from fitlog_app.ui.exercises import ExercisesPage
q = storage.query

def plain(x):
    if isinstance(x, (np.floating, float)): x = float(x); return x if math.isfinite(x) else 'NaN'
    if isinstance(x, (bool, np.bool_)): return bool(x)
    if isinstance(x, (np.integer,)): return int(x)
    if isinstance(x, dt.datetime): return x.isoformat()
    if isinstance(x, _Date): return x.isoformat()
    if isinstance(x, dict): return {str(k): plain(v) for k, v in x.items()}
    if isinstance(x, np.ndarray): return plain(x.tolist())
    if isinstance(x, (set, frozenset)): return sorted(plain(v) for v in x)
    if isinstance(x, (list, tuple)): return [plain(v) for v in x]
    return x
def attempt(fn, *a, **k):
    try: return {'ok': plain(fn(*a, **k))}
    except (ValueError, TypeError) as e: return {'error': True}

services.initialize()
if not REAL:
    for t in ('sets', 'body', 'scale', 'scale_extra', 'meas', 'fat_estimates', 'nutrition'): storage.execute(f'DELETE FROM {t}')
    storage.execute("DELETE FROM kv WHERE k NOT IN ('routine_periods_v1','routine_json')")
    plan = copy.deepcopy(state.PHASES[defaults.PROGRAM_KEY])
    second = copy.deepcopy(plan)
    days = second['days']; first = sorted(days)[0]
    days[first]['exercises'] = days[first]['exercises'][:3]
    days[first]['exercises'][0][1] = 12
    schedule.save([{'id': 'a', 'name': 'Base', 'start': '2025-10-06', 'end': '2026-07-31', 'routine': plan},
                   {'id': 'b', 'name': 'Segundo', 'start': '2026-08-01', 'end': None, 'routine': second}])
    schedule.choose('b'); routine.load_saved_routine()
    state.BODY_SIM_DAYS = 420
    demo.seed_demo_5years()
    storage.set_setting('body_periods', 'bulk 2025-10-06 2026-03-01\nnormo 2026-03-01 2026-04-01\ncut 2026-04-01 2026-08-15\nbulk 2026-08-20 2027-01-20')
    storage.execute("UPDATE body SET fat=NULL WHERE CAST(substr(date,9) AS INTEGER)%3=0")
    for i, d in enumerate(('2026-02-10', '2026-05-10', '2026-09-10')):
        m = {'height': 175, 'weight': 72 + i, 'waist': 82.5 - i, 'neck': 37.2, 'hip': 95 + i, 'age': 29}
        body.save_fat_estimations(D(d), m, body.estimate_bf_methods(m), 'US Navy')
    storage.set_setting('age', '29')

G = {'today': TODAY}
def snapshot_db(name):
    p = out / name; p.unlink(missing_ok=True)
    c = sqlite3.connect(p)
    for t, cols in (('cats', 'id INTEGER PRIMARY KEY,name TEXT UNIQUE'), ('exs', 'id INTEGER PRIMARY KEY,name TEXT UNIQUE,cat INTEGER,protocol INTEGER DEFAULT 0,custom INTEGER DEFAULT 0'),
                    ('sets', 'id INTEGER PRIMARY KEY,date TEXT,ex INTEGER,w REAL,r INTEGER'), ('body', 'date TEXT PRIMARY KEY,w REAL,fat REAL'), ('kv', 'k TEXT PRIMARY KEY,v TEXT'),
                    ('meas', 'date TEXT,site TEXT,v REAL,PRIMARY KEY(date,site)'), ('scale', 'date TEXT PRIMARY KEY,visceral REAL,bmr REAL,bmi REAL,tdee REAL')):
        names = [x.split()[0] for x in cols.split(',PRIMARY')[0].split(',')]
        c.execute(f'CREATE TABLE {t}({cols})')
        c.executemany(f"INSERT INTO {t} VALUES({','.join('?'*len(names))})", q(f"SELECT {','.join(names)} FROM {t}"))
    c.execute("""CREATE TABLE fat_estimates(date TEXT NOT NULL,method TEXT NOT NULL,value_pct REAL NOT NULL,selected INTEGER NOT NULL DEFAULT 0,inputs_json TEXT NOT NULL,
        recorded_at TEXT NOT NULL DEFAULT (datetime('now')),PRIMARY KEY(date,method))""")
    c.executemany('INSERT INTO fat_estimates VALUES(?,?,?,?,?,?)', q('SELECT date,method,value_pct,selected,inputs_json,recorded_at FROM fat_estimates'))
    c.commit(); c.execute('VACUUM'); c.close()
snapshot_db('fixture.db')

start = routine.protocol_start_date()
span = [start + dt.timedelta(days=i) for i in range(-5, 460)]
mondays = [d for d in span if d.weekday() == 0]
G['start'] = plain(start)
G['category_order'] = list(state.CATEGORY_ORDER)
G['visible'] = plain(exercises.visible_exercises())
G['calendar'] = [[plain(d), routine.workout_key(d), (routine.phase_workout(d) or {}).get('name')] for d in span]
G['weeks'] = [[plain(m), plain(analytics.week_compare_data(m))] for m in mondays[::3]]

fake = types.SimpleNamespace(_chart_cache={}, metric_selector=types.SimpleNamespace(count=lambda: 11))
G['charts'] = {str(i): plain(ExercisesPage.chart_series(fake, i)) for i, *_ in exercises.visible_exercises() if exercises.exercise_set_count(i)}
probe = [start + dt.timedelta(days=x) for x in (0, 3, 30, 95, 180, 300, 400)]
G['suggest'] = [[plain(d), i, progression.suggest(i, d, routine.phase_workout(d))] for d in probe for i, *_ in exercises.visible_exercises()]
G['last'] = [[plain(d), i, plain(exercises.get_last_set(i, d))] for d in probe for i, *_ in exercises.visible_exercises()]
G['status'] = [[a, b, completion.status(a, b)] for a in range(6) for b in range(6)]
G['ranges'] = [[r, plain(progression.parse_range(r))] for r in ('8-12', '8–12', '10', 'AMRAP', '12-8', '0-5', '6 a 10 por lado', '')]

rng = random.Random(7)
vals = [rng.uniform(-1, 1) * 10 ** rng.randint(-6, 7) for _ in range(1500)] + [0.5, 1.5, 2.5, 0.125, 0.375, 2.675, 1.005, 80.005, 80.015, 80.025, 0.0, 100.0, 99.995, 1e6, 123456.5, 1e-5]
G['num'] = [[v, round(v, 2), round(v, 1), round(v), f'{v:.2f}', f'{v:.0f}', f'{v:g}', utils.round_significant(v, 2), utils.round_decimal_places(v, 2),
             utils.format_decimal_places(v, 2), ss.format_significant(v, 2)] for v in vals]
G['e1rm'] = [[w, r, utils.e1rm(w, r)] for w in (0, 2.5, 47.5, 100, 133.3) for r in range(1, 31)]

rows = body.all_body_rows()
def metrics():
    m = body.compute_body_metrics(body.all_body_rows())
    return plain({'source': m['bf_source'], 'series': {k: {**{x: s[x] for x in ('dates', 'vals', 'meas', 'unit', 'dec', 'refs', 'direct', 'eq', 'base_label')},
        'calc': [{x: c[x] for x in ('label', 'dates', 'vals', 'mask', 'lower', 'upper', 'rmse')} for c in s['calc']]} for k, s in m['series'].items()}})
def bands():
    rs = body.all_body_rows(); ps = analytics._load_body_periods(rs)
    comp = analytics._compute_body_periods(ps, [utils.pdate(r[0]) for r in rs], [r[1] for r in rs])
    return plain([{**{k: p[k] for k in ('kind', 'd0', 'd1', 'sw', 'ew', 'sw_meas', 'ew_meas', 'sw_proj', 'ew_proj')}, 'low': p['tier_low'][::20], 'high': p['tier_high'][::20], 'target': p['target'][::20],
        'rates': analytics.body_band_weekly_rates(p), 'text': analytics.body_band_weekly_range_text(p)} for p in comp])
# Las mismas sentencias SQL se aplican en ambos lados para recorrer todas las fuentes de % de grasa.
variants = [('base', []), ('sin_bascula', ['UPDATE body SET fat=NULL']), ('ecuacion', ['DELETE FROM fat_estimates']),
            ('manual', ["INSERT OR REPLACE INTO kv(k,v) VALUES('manual_bf','17,5')"]),
            ('sin_plan', ["DELETE FROM kv WHERE k='body_periods'", "DELETE FROM kv WHERE k='manual_bf'", "DELETE FROM meas WHERE site='Cuello'"]),
            ('minimo', ["DELETE FROM meas", "DELETE FROM kv WHERE k IN ('wrist_cm','height_cm','age')"])]
storage.con.commit(); backup = tmp / 'backup.db'
b = sqlite3.connect(backup); storage.con.backup(b)
G['body'] = []
for name, sql in variants:
    for s in sql: storage.execute(s)
    G['body'].append({'name': name, 'sql': sql, 'metrics': metrics() if q('SELECT 1 FROM body LIMIT 1') else None, 'bands': bands() if q('SELECT 1 FROM body LIMIT 1') else None})
b.backup(storage.con); storage.con.commit()

G['scale_stats'] = [[plain(d), h, plain(body.body_scale_stats(rows, d, h))] for d in span[::9] for h in (None, 175.0)]
G['bodyfat'] = []
for _ in range(120):
    m = {k: (None if rng.random() < .15 else round(rng.uniform(a, z), 1)) for k, a, z in (('height', 150, 200), ('weight', 45, 130), ('waist', 60, 130), ('neck', 30, 70), ('hip', 80, 130), ('age', 14, 70))}
    G['bodyfat'].append([m, attempt(body.estimate_bf_methods, m)])
G['butt'] = [[h, w, a, plain(body.butt_potential(h, w, a))] for h in (160, 175.5, 190) for w in (15.5, 17.2) for a in (21, 23.4)]
texts = ['bulk 2026-01-01 2026-02-01', 'cut lento 2026-01-01 2026-02-01 # nota', 'x 2026-01-01 2026-02-01', 'bulk 2026-02-01 2026-01-01', 'bulk 2026-01-01 2026-03-01\ncut 2026-02-01 2026-04-01',
         'Normocalórica;2026-01-01;2026-02-01\n\nBULK,2026-02-01,2026-03-01', 'bulk 2026-13-01 2026-14-01', '']
G['body_periods'] = [[t, attempt(analytics._parse_body_periods, t)] for t in texts]

G['nutrition'] = [[plain(d), plain(nutrition.automatic_targets(d))] for d in span[::4]]
G['targets'] = [[w, p, k, z, attempt(nutrition.targets, w, p, k, z)] for w in (10, 55, 72.35, 110) for p in ('bulk', 'maintain', 'cut') for k in (None, 400, 1300, 2600) for z in (0, 75)]

names = [r[0] for r in q('SELECT name FROM exs ORDER BY id')]
extra = ['Press de banca con barra', 'press banca', 'Sentadilla', 'Barbell Squat', 'Barbell Squats', 'Peso muerto rumano', 'Curl martillo', 'Incline Dumbell Bench Press', 'Lat Puldown', '', 'zzz']
G['strength'] = [[n, ss.exercise_standard(n), ss.english_exercise_name(n), tv.english_exercise_name(n)] for n in names + extra]
slugs = sorted({x[1] for x in G['strength'] if x[1]})
G['thresholds'] = [[s, w, plain(ss.thresholds(s, w))] for s in slugs for w in (30, 50, 68.4, 72.5, 90, 139.9, 200)]
G['levels'] = [[v, plain(ss.level_for(v, (40, 60, 85, 110, 140)))] for v in (0, 39.9, 40, 60, 84, 85, 120, 140, 200)]
G['youtube'] = [[u, attempt(tv.canonical_youtube_url, u)] for u in ('https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'javascript:alert(1)', '')]
G['standard_name'] = [[n, exercise_names.standard_name(n)] for n in names + list(exercise_names.__dict__.get('ALIASES', {}))]

G['reports'] = {s: plain(insights.report(s, D('2026-10-15'), 'all')) for s in insights.SCALES}
for r in G['reports'].values(): r.pop('raw_sets'); r.pop('raw_body'); r.pop('raw_measures')
G['datasets'] = [[s, d, detail, plain(ai_analysis.build_dataset(s, D(d) if d else None, 'all', detail))] for s, d, detail in (('Todo el historial', None, 'profundo'), ('90 días', '2026-10-15', 'rapido'))]
G['coach'] = plain(hypertrophy_coach.assess_periods(schedule.periods(), '2026-07-01'))

for name, fn in (('export_training', services.export_training), ('export_body', services.export_body)):
    p = tmp / 'x.csv'; fn(p); G[name] = p.read_bytes().decode('utf-8-sig')

# ── Báscula ────────────────────────────────────────────────────────────────
csvs = {'coma': 'Date,Weight (kgs),Body fat %,User,BMI\n2026-12-01 07:30:00,80.456,18.24,Ana,24.6\n2026-12-01 21:00:00,81.2,19,Ana,\n2026-12-02T06:00:00,79.995,,Beto,\n02/12/2026 08:00,80.1,2,ana,4\nmala,80,,,\n2026-12-03,500,,,\n',
        'punto_y_coma': '\ufeffFecha;Peso (kg);Grasa corporal;Metabolismo basal (kcal)\n2026/12/05;80,45;18,55;1745,5\n13/12/2026;79,005;;1700\n12/25/2026;79;;\n'}
csvs['punto_y_coma'] = csvs['punto_y_coma'].replace('Grasa corporal', 'Grasa')
G['scale_csv'] = []
for name, text in csvs.items():
    p = tmp / 's.csv'; p.write_text(text, encoding='utf-8')
    recs, skipped = scale_csv.read_scale_csv(p)
    G['scale_csv'].append([text, plain(recs), skipped, *[plain({k.isoformat(): v for k, v in f(recs, u).items()}) for f in (scale_csv.pick_first_per_day, scale_csv.pick_latest_per_day) for u in (None, 'ana')]])

src = tmp / 'openScale.db'
c = sqlite3.connect(src)
c.executescript('''PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
CREATE TABLE "User"(id INTEGER PRIMARY KEY,name TEXT);
CREATE TABLE "Measurement"(id INTEGER PRIMARY KEY,userId INTEGER,timestamp INTEGER);
CREATE TABLE "MeasurementType"(id INTEGER PRIMARY KEY,identity TEXT,name TEXT,unit TEXT,inputType TEXT,isDerived INTEGER,isInternal INTEGER,isEnabled INTEGER,displayOrder INTEGER);
CREATE TABLE "MeasurementValue"(id INTEGER PRIMARY KEY,measurementId INTEGER,typeId INTEGER,floatValue REAL,intValue INTEGER);
INSERT INTO "User" VALUES(1,'Ana'),(2,'beto');''')
types_ = [('builtin.weight', 'Weight', 'KG', 'FLOAT'), ('builtin.body_fat', 'Fat', 'PERCENT', 'FLOAT'), ('builtin.waist', '', 'CM', 'FLOAT'), ('builtin.heart_rate', 'HR', 'BPM', 'INT'), ('builtin.bmr', 'BMR', 'KCAL', 'FLOAT'), ('custom.x', 'Mi campo', 'X', 'FLOAT'), ('builtin.water', '', 'PERCENT', 'FLOAT')]
for i, t in enumerate(types_, 1): c.execute('INSERT INTO "MeasurementType" VALUES(?,?,?,?,?,0,0,1,?)', (i, *t, 10 - i))
vid = 0
for m in range(1, 121):
    ts = int(dt.datetime(2026, 11, 1, 7, 13).timestamp() * 1000) + m * 7 * 3600 * 1000
    c.execute('INSERT INTO "Measurement" VALUES(?,?,?)', (m, 1 + (m % 5 == 0), ts))
    for tid, f, i in ((1, None if m == 7 else 80 + math.sin(m), None), (2, 18 + math.cos(m) * 20, None), (3, 82.55, None), (4, None, 60 + m % 9), (5, 1700 + m * 1.7, None), (6, m / 3, None), (7, 55.123, None)):
        vid += 1; c.execute('INSERT INTO "MeasurementValue" VALUES(?,?,?,?,?)', (vid, m, tid, f, i))
    if m == 60: c.commit(); c.execute('PRAGMA wal_checkpoint(TRUNCATE)')
c.execute('UPDATE "MeasurementType" SET unit=\'LB\' WHERE id=99'); c.commit()
zp = out / 'openscale_wal.zip'
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(src, 'respaldo/openScale.db'); z.write(str(src) + '-wal', 'respaldo/openScale.db-wal')
assert Path(str(src) + '-wal').stat().st_size > 10000
c.close()
r = osc.read_openscale_zip(zp)
sel = osc.get_import_selection(r['field_catalog'])
flt = osc.filter_records_for_import(r['records'], sel)
G['openscale'] = plain({**r, 'selection': sel, 'filtered': flt, 'latest': {k.isoformat(): v for k, v in scale_csv.pick_latest_per_day(flt, 'ANA').items()}})

# ── Escenario de escritura ─────────────────────────────────────────────────
def tables():
    return plain({'sets': q('SELECT s.date,e.name,s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex ORDER BY s.date,s.id'), 'body': q('SELECT date,w,fat FROM body ORDER BY date'),
        'scale': q('SELECT date,visceral,bmr,bmi,tdee FROM scale ORDER BY date'), 'meas': q('SELECT date,site,v FROM meas ORDER BY date,site'),
        'extra': q('SELECT date,identity,label,unit,value FROM scale_extra ORDER BY date,identity'), 'exs': q('SELECT e.name,c.name,COALESCE(e.protocol,0) FROM exs e LEFT JOIN cats c ON c.id=e.cat ORDER BY e.name'),
        'periods': schedule.periods(), 'moves': json.loads(storage.get_setting('calendar_moves', '{}') or '{}')})
ids = [i for i, *_ in exercises.visible_exercises()]
d0, d1, d2 = D('2026-12-21'), D('2026-12-23'), D('2026-12-26')
sid = services.save_set(d0, ids[0], '82,5', 8); services.save_set(d0, ids[0], 80, 10); services.save_set(d0, ids[1], 0, 12)
services.save_set(d0, ids[0], '85', 6, sid)
services.save_body(d0, {'w': '80,456', 'fat': '18,3', 'bmi': '24.6', 'visceral': '7', 'bmr': '1750', 'tdee': ''})
services.save_measurements(d0, {'Cintura': '82,5', 'Cuello': '', 'Brazo': '35'})
new = exercises.create_exercise('Remo inventado con barra', 'Espalda')
services.save_set(d1, new, 60, 10)
exercises.update_exercise(new, 'Remo inventado renombrado', 'Hombros')
renamed = q('SELECT name FROM exs WHERE id=?', (ids[2],))[0][0]
exercises.update_exercise(ids[2], 'Nombre nuevo de prueba', 'Pecho')
gone = q('SELECT name FROM exs WHERE id=?', (ids[5],))[0][0]
exercises.delete_exercise(ids[5])
moved = [plain(routine.move_workout(a, z)) for a, z in ((D('2026-12-21'), D('2026-12-23')), (D('2026-12-22'), D('2026-12-26')), (D('2026-12-28'), D('2026-12-29')))]
routine.reset_week_moves(D('2026-12-29'))
scale_csv.apply_scale_import(scale_csv.pick_latest_per_day(flt, 'Ana'))
schedule.add('Tercero', '2027-01-04')
G['write'] = {'ids': ids, 'moved': moved, 'tables': tables(), 'calendar': [[plain(d), routine.workout_key(d)] for d in (D('2026-12-14') + dt.timedelta(days=i) for i in range(40))]}

(out / 'golden.json').write_text(json.dumps(G, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print({k: len(v) if hasattr(v, '__len__') else v for k, v in G.items()}, (out / 'golden.json').stat().st_size)
storage.con.close(); b.close(); shutil.rmtree(tmp, ignore_errors=True)
