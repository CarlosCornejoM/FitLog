"""Huellas de las imágenes de fábrica: permiten distinguir las propias al importar fitlog.db."""
import hashlib, json, sqlite3, sys
from pathlib import Path
c = sqlite3.connect(f'file:{Path(sys.argv[1]).resolve().as_posix()}?mode=ro', uri=True)
h = sorted({hashlib.sha256(d).hexdigest()[:12] for d, in c.execute('SELECT data FROM exercise_images')})
(Path(__file__).resolve().parents[1] / 'src/core/datos/huellas.json').write_text(json.dumps(h))
print(len(h))
