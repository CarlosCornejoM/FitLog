/** Asesor de hipertrofia sobre la rutina guardada. No modifica planes. */
import EVIDENCIA from './datos/evidencia.json'
import { cmp, g, round, sum } from './py'
import type { Period } from './rutina'
import { weeklyMuscleVolume, type Entry } from './volumen'

export const EVIDENCE = EVIDENCIA

export function planSnapshot(p: Period) {
  const days = p.routine?.days ?? {}, entries: Entry[] = []
  let physical = 0
  const sesiones = Object.keys(days).map(Number).sort((a, b) => a - b).map(wd => {
    const day = days[wd], ejercicios = []
    let total = 0
    for (const r of day.exercises) {
      const count = Math.max(0, Math.trunc(r[1]))
      if (!count) continue
      ejercicios.push({ ejercicio: r[0], series: count, repeticiones_objetivo: r[2], grupo_principal: r[6], patron: r[3], material: r[4] })
      entries.push([`dia-${wd}`, r[0], r[6], count])
      total += count
    }
    physical += total
    return { dia_semana_iso: wd + 1, nombre: day.name, series_fisicas: total, ejercicios }
  })
  const por_musculo = [...weeklyMuscleVolume(entries)].sort((a, b) => cmp(a[0], b[0])).map(([grupo, v]) => ({
    grupo, directas: v.direct, indirectas: v.indirect, indirectas_ponderadas: round(v.indirect_equiv, 2), equivalentes: round(v.total, 2),
    dias_directos: v.direct_freq, dias_con_estimulo: v.freq }))
  return { id: p.id, nombre: p.name || 'Plan', inicio: p.start, fin: p.end, sesiones_semanales: sesiones.length, series_fisicas_semanales: physical,
    series_equivalentes_musculares_suma: round(sum(por_musculo.map(r => r.equivalentes)), 2), por_musculo, por_sesion: sesiones,
    indicacion_textual_del_plan: (p.routine?.description ?? '').slice(0, 1700),
    nota: 'La suma de series equivalentes por músculo NO es cantidad de series físicas; el mismo ejercicio puede estimular varios músculos.' }
}
export type Snapshot = ReturnType<typeof planSnapshot>

export function recommendations(s: Snapshot) {
  const n = s.sesiones_semanales
  if (n === 0) return [{ prioridad: 'Alta', titulo: 'Programar sesiones', interpretacion: 'Este período no tiene sesiones de fuerza programadas.',
    sugerencia: 'Programar días, ejercicios y series antes de comparar dosis.', evidencia: ['ACSM2026'] }]
  const out: { prioridad: string; titulo: string; interpretacion: string; sugerencia: string; evidencia: string[] }[] = []
  for (const { equivalentes: eq, grupo, directas, dias_con_estimulo } of s.por_musculo) {
    if (eq < 6) out.push({ prioridad: 'Revisión', titulo: `Volumen semanal de ${grupo}`,
      interpretacion: `${g(eq)} series equivalentes semanales (${directas} directas). Es una exposición relativamente baja; no implica ausencia de crecimiento.`,
      sugerencia: 'Si ese músculo es prioritario y progresa lentamente, valorar +1–2 series semanales y comparar la respuesta durante varias semanas, sin superar el tiempo disponible.',
      evidencia: ['ACSM2026', 'PELLAND2025'] })
    else if (eq > 20) out.push({ prioridad: 'Revisión', titulo: `Costo de volumen de ${grupo}`,
      interpretacion: `${g(eq)} series equivalentes semanales; podrían existir rendimientos decrecientes.`,
      sugerencia: 'Antes de añadir más trabajo, comprobar progreso y recuperación. Si el tiempo es limitado, considerar redistribuir algunas series hacia músculos rezagados.',
      evidencia: ['PELLAND2025', 'ACSM2026'] })
    if (dias_con_estimulo === 1 && eq >= 10 && n > 1) out.push({ prioridad: 'Optimización', titulo: `Distribución de ${grupo}`,
      interpretacion: `${g(eq)} equivalentes concentradas en un único día.`,
      sugerencia: 'Valorar dividir las series entre dos días para mejorar comodidad, distribución y calidad; no esperar más hipertrofia por frecuencia aislada con volumen igualado.',
      evidencia: ['ACSM2026', 'PELLAND2025'] })
  }
  const heavy = s.por_sesion.filter(d => d.series_fisicas >= 22)
  if (heavy.length) out.push({ prioridad: 'Optimización', titulo: 'Sesiones extensas',
    interpretacion: 'Algunas sesiones tienen ≥22 series físicas: ' + heavy.map(d => `${d.nombre} (${d.series_fisicas})`).join(', '),
    sugerencia: 'Si estas sesiones superan el tiempo disponible, valorar eliminar trabajo redundante o trasladar series a otro día; priorizar los ejercicios importantes.',
    evidencia: ['ACSM2026', 'SINGER2024'] })
  out.push({ prioridad: 'Fundamento', titulo: 'Esfuerzo, descanso y progresión',
    interpretacion: 'La prescripción de series y repeticiones no equivale a conocer el RIR real ni el descanso ejecutado.',
    sugerencia: 'Mantener técnica y rangos de movimiento tolerables; acercarse suficientemente al fallo sin exigir fallo absoluto en cada serie. Descansar lo suficiente para sostener repeticiones de calidad y progresar carga o repeticiones cuando corresponda.',
    evidencia: ['ROBINSON2024', 'REFALO2023', 'SINGER2024', 'ROM2025'] })
  return out
}

export function assessPeriods(periods: Period[], reference: string | null) {
  const planes = periods.map(planSnapshot).map(s => ({ ...s, oportunidades: recommendations(s) }))
  const cambios = planes.slice(1).map((later, i) => {
    const earlier = planes[i]
    const a = new Map(earlier.por_musculo.map(r => [r.grupo, r.equivalentes])), b = new Map(later.por_musculo.map(r => [r.grupo, r.equivalentes]))
    return { de_plan: earlier.nombre, a_plan: later.nombre, fecha_cambio: later.inicio,
      delta_series_fisicas_semanales: later.series_fisicas_semanales - earlier.series_fisicas_semanales,
      delta_sesiones_semanales: later.sesiones_semanales - earlier.sesiones_semanales,
      cambios_volumen_equivalente_por_grupo: [...new Set([...a.keys(), ...b.keys()])].sort(cmp).flatMap(grupo => {
        const x = a.get(grupo) ?? 0, y = b.get(grupo) ?? 0
        return Math.abs(y - x) > 0.01 ? [{ grupo, antes_eq_semana: x, despues_eq_semana: y, delta_eq_semana: round(y - x, 2) }] : []
      }) }
  })
  const chosen = planes.find(p => reference && p.inicio && p.inicio <= reference && (!p.fin || reference <= p.fin)) ?? planes[planes.length - 1]
  return { referencia_fecha: reference, plan_de_referencia_id: chosen?.id ?? null, planes, cambios_entre_planes: cambios, evidencia: EVIDENCE,
    criterios: {
      objetivo: 'Maximizar hipertrofia sostenible manteniendo factibilidad y progresión',
      series: 'Directas + 0,5 × indirectas como descriptor; no equivalencia biológica exacta',
      volumen: 'Mayor volumen generalmente favorece hipertrofia con rendimientos decrecientes; sin techo individual fijo',
      frecuencia: 'Interpretar como distribución semanal del trabajo; no beneficio independiente garantizado',
      ejecucion: 'Prescripción no equivale a series completadas; cruzar con registros',
      nutricion: 'Sin registro de ingesta no afirmar suficiencia energética ni proteica; referencia ISSN 1,4–2,0 g/kg/día para la mayoría de entrenantes',
      cambios: 'Solo recomendaciones; ningún plan se edita automáticamente' } }
}
