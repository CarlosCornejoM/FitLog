"""Extrae de numpy lo necesario para repetir la simulación original y guarda su resultado de referencia.

Uso:  python scripts/simulacion.py <copia de FitLog> <salida.json> [--real]
"""
import base64, hashlib, json, os, shutil, sys, tempfile
from pathlib import Path
import numpy as np

app, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
root = Path(__file__).resolve().parents[1]
data = next((Path(np.__file__).parent / 'random').glob('_generator*.pyd')).read_bytes()
def find(check):
    for o in range(0, 16, 8):
        a = np.frombuffer(data, '<f8', offset=o, count=(len(data) - o) // 8)
        with np.errstate(all='ignore'):
            for i in np.flatnonzero(check(a)): return o + 8 * int(i)
near = lambda x, y: abs(x - y) < abs(y) * 1e-9
R, V = 3.6541528853610088, 0.00492867323399
# fi[0]=1 y fi[255]=exp(-r²/2); wi[255]=r/2^52; ki va junto a ellas y se identifica por ki[1]=0.
fi = find(lambda a: np.r_[(a[:-255] == 1.0) & near(a[255:], np.exp(-R * R / 2)), np.zeros(255, bool)])
wi = find(lambda a: np.r_[near(a[:-255], V / np.exp(-R * R / 2) / 2**52) & near(a[255:], R / 2**52), np.zeros(255, bool)])
F, W = np.frombuffer(data, '<f8', 256, fi), np.frombuffer(data, '<f8', 256, wi)
u = np.frombuffer(data, '<u8', len(data) // 8)
want0 = R * np.exp(-R * R / 2) / V * 2**52
ki = next(int(i) for i in np.flatnonzero(u[:-255] == u[:-255]) if u[i + 1] == 0 and abs(float(u[i]) - want0) < 1e6)
K = u[ki:ki + 256]
seeds = {}
for s in (1234, 777, 2468, 42):
    st = np.random.default_rng(s).bit_generator.state['state']; seeds[s] = [str(st['state']), str(st['inc'])]
b = lambda a: base64.b64encode(np.asarray(a, '<f8').tobytes()).decode()
(root / 'src/core/datos/azar.json').write_text(json.dumps({'seeds': seeds, 'k': b(K.astype(float)), 'w': b(W), 'f': b(F)}))

rng = np.random.default_rng(42); check = []
for i in range(200_000): check.append(float(rng.normal())); check.append(int(rng.integers(6, 6 + i % 9 + 1)))
G = {'azar': hashlib.sha256(','.join(f'{x:.9f}' for x in check).encode()).hexdigest()}

db = Path(tempfile.mkdtemp()) / 'fitlog.db'; shutil.copy(app / 'fitlog.db', db)
os.environ.update(FITLOG_DB=str(db), QT_QPA_PLATFORM='offscreen'); sys.path.insert(0, str(app))
from fitlog_app import services, storage, demo, routine
services.initialize()
if '--real' not in sys.argv:
    for t in ('sets', 'body', 'scale', 'scale_extra', 'meas', 'fat_estimates', 'nutrition', 'kv'): storage.execute(f'DELETE FROM {t}')
    storage.set_setting('protocol_start_date', '2026-01-14')
    storage.execute("INSERT INTO body(date,w,fat) VALUES('2026-01-10',74.3,NULL)"); storage.execute("INSERT INTO body(date,w,fat) VALUES('2026-02-01',75,NULL)")
    storage.execute("INSERT INTO meas(date,site,v) VALUES('2026-05-14','Cintura',80)")
    routine.load_saved_routine()
G['report'] = demo.seed_demo_5years()
Q = {'sets': 'SELECT s.date,e.name,s.w,s.r FROM sets s JOIN exs e ON e.id=s.ex ORDER BY s.id', 'body': 'SELECT date,w,fat FROM body ORDER BY date',
     'scale': 'SELECT date,visceral,bmr FROM scale ORDER BY date', 'meas': 'SELECT date,site,v FROM meas ORDER BY date,site'}
for k, sql in Q.items():
    rows = [list(r) for r in storage.query(sql)]
    text = '\n'.join('|'.join('' if v is None else v if isinstance(v, str) else f'{v:.2f}' for v in r) for r in rows)
    G[k] = {'n': len(rows), 'sha': hashlib.sha256(text.encode()).hexdigest(), 'first': rows[:5], 'last': rows[-3:]}
G['clear'] = demo.clear_generated_records()
G['after'] = {k: len(storage.query(s)) for k, s in Q.items()}
out.write_text(json.dumps(G, ensure_ascii=False))
print({k: (v['n'] if isinstance(v, dict) and 'n' in v else v) for k, v in G.items()})
