import secundarios from './datos/secundarios.json'
import { casefold, stripMarks } from './py'

const SECONDARY = secundarios as Record<string, string[]>
export const INDIRECT_SET_WEIGHT = 0.5
const key = (n: string) => stripMarks(casefold(n)).trim().split(/\s+/).join(' ')

export const secondaryGroups = (exercise: string, primary: string) =>
  (SECONDARY[key(exercise)] ?? []).filter(g => g !== primary)

export interface Volume { direct: number; indirect: number; indirect_equiv: number; total: number; direct_freq: number; freq: number }
export type Entry = [date: string, exercise: string, group: string, count: number]

/** Directas + 0,5 × indirectas por grupo muscular. */
export function weeklyMuscleVolume(entries: Entry[]): Map<string, Volume> {
  const b = new Map<string, { d: number; i: number; dd: Set<string>; id: Set<string> }>()
  const get = (g: string) => {
    if (!b.has(g)) b.set(g, { d: 0, i: 0, dd: new Set(), id: new Set() })
    return b.get(g)!
  }
  for (const [date, exercise, primary, count] of entries) {
    if (count <= 0) continue
    const main = get(primary)
    main.d += count
    main.dd.add(date)
    for (const group of secondaryGroups(exercise, primary)) {
      const s = get(group)
      s.i += count
      s.id.add(date)
    }
  }
  return new Map([...b].map(([g, v]) => [g, {
    direct: v.d, indirect: v.i, indirect_equiv: v.i * INDIRECT_SET_WEIGHT, total: v.d + v.i * INDIRECT_SET_WEIGHT,
    direct_freq: v.dd.size, freq: new Set([...v.dd, ...v.id]).size,
  }]))
}
