"""Catálogo público de fábrica (nombres, grupos e imágenes WebP) desde una copia de fitlog.db.

Uso: python scripts/exportar_catalogo.py <copia de fitlog.db>      (requiere Pillow)
No exporta ejercicios personalizados, registros, medidas ni ajustes.
"""
import io, json, os, sqlite3, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]
c = sqlite3.connect(f'file:{Path(sys.argv[1]).resolve().as_posix()}?mode=ro', uri=True)
exs = c.execute('SELECT id,name,cat FROM exs WHERE COALESCE(custom,0)=0 ORDER BY id').fetchall()
used = {e[2] for e in exs}
cats = [r for r in c.execute('SELECT id,name FROM cats ORDER BY id') if r[0] in used]
blobs = dict(c.execute("SELECT substr(k,10),data FROM exercise_images WHERE k LIKE 'exercise:%'"))
folder = root / 'public' / 'catalogo'; folder.mkdir(parents=True, exist_ok=True)

def convert(e):
    if e[1] not in blobs: return None
    im = Image.open(io.BytesIO(blobs[e[1]])).convert('RGB'); im.thumbnail((880, 880))
    im.save(folder / f'{e[0]}.webp', 'WEBP', quality=58, method=4)
    return e[0]
with ThreadPoolExecutor(max(2, (os.cpu_count() or 4) - 2)) as pool: done = [i for i in pool.map(convert, exs) if i]
missing = [e[0] for e in exs if e[0] not in set(done)]
data = {'cats': cats, 'exs': exs, 'sinImagen': missing}
(root / 'src' / 'core' / 'datos' / 'catalogo.ts').write_text(
    '// Generado por scripts/exportar_catalogo.py\nconst catalogo: { cats: [number, string][]; exs: [number, string, number][]; sinImagen: number[] } = '
    + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\nexport default catalogo\n', encoding='utf-8')
print(len(cats), len(exs), len(done), 'imágenes', sum(p.stat().st_size for p in folder.iterdir()) // 1024, 'KB')
