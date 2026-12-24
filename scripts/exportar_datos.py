"""Exporta las constantes de la app de escritorio a JSON para el port.

Uso: python scripts/exportar_datos.py RUTA_FITLOG   (no abre fitlog.db)
"""
import json, os, sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
os.environ['FITLOG_DB'] = ':memory:'
sys.path.insert(0, str(root))
from fitlog_app import (ai_analysis, body, defaults, exercise_names, hypertrophy_coach,
                        muscle_volume, nutrition, openscale_sync, state, strength_standards,
                        technique_videos)

import ast, re
def literal(path, name):
    for node in ast.walk(ast.parse((root / path).read_text(encoding='utf8'))):
        if isinstance(node, ast.Assign) and any(getattr(t, 'id', '') == name for t in node.targets):
            return node.value
def guide(name):
    ns = {}
    src = (root / 'fitlog_app/ui/measurement_guides.py').read_text(encoding='utf8').split('def apply_tip')[0]
    exec(src, ns)
    return ns[name]
fn = next(n for n in ast.walk(ast.parse((root / 'fitlog_app/strength_standards.py').read_text(encoding='utf8')))
          if isinstance(n, ast.FunctionDef) and n.name == 'english_exercise_name')
maps = {n.targets[0].id: ast.literal_eval(n.value) for n in ast.walk(fn)
        if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') in ('phrase_map', 'token_map')}

out = Path(__file__).resolve().parents[1] / 'src/core/datos'
def dump(name, data):
    (out / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf8')

dump('rutina', defaults.DEFAULT_PHASES[defaults.PROGRAM_KEY])
dump('nombres', exercise_names._CANONICAL)
dump('secundarios', {k: list(v) for k, v in muscle_volume.SECONDARY.items()})
dump('fuerza', {
    'indice': strength_standards.INDEX, 'tablas': strength_standards.STANDARDS,
    'ingles': strength_standards.EXACT_ENGLISH_NAMES, 'frases': maps['phrase_map'], 'tokens': maps['token_map']})
dump('guias', {'medidas': guide('MEASUREMENT_TIPS'), 'referencia': guide('REFERENCE_TIPS'),
               'cuerpo': guide('BODY_TIPS'), 'estimacion': guide('ESTIMATE_TIPS')})
dump('videos', technique_videos._TERMS)
dump('evidencia', list(hypertrophy_coach.EVIDENCE))
dump('openscale', {'tipos': openscale_sync.default_field_catalog(), 'etiquetas': openscale_sync._FIELD_LABELS_ES})
dump('benchmark', body.BF_BENCHMARK_84)
dump('proteina', nutrition.PROTEIN_PHASES)
api = out.parents[2] / 'api/_lib'
api.mkdir(parents=True, exist_ok=True)
(api / 'instrucciones.ts').write_text('// Generado por scripts/exportar_datos.py\nexport default ' + json.dumps(ai_analysis.INSTRUCTIONS, ensure_ascii=False) + '\n', encoding='utf8')
print('ok', sorted(p.name for p in out.iterdir()))
