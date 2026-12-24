import canon from './datos/nombres.json'
import { casefold, stripMarks } from './py'

const CANONICAL = canon as Record<string, string>
const key = (v: string) => stripMarks(casefold(v)).replace(/[^a-z0-9]+/g, ' ').trim()

/** Nombre normalizado del catálogo (une variantes del mismo ejercicio). */
export function standardName(value: unknown): string {
  const raw = String(value ?? '').trim().split(/\s+/).join(' ')
  return CANONICAL[key(raw)] ?? raw
}
