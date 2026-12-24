import { body, env, HttpError, json, secure } from './_lib/http.js'
import { db } from './_lib/db.js'
import instrucciones from './_lib/instrucciones.js'
export { OPTIONS } from './_lib/http.js'

/** Cupo diario por usuario: la clave de Gemini es compartida. */
async function spend(user: string) {
  const max = Number(process.env.AI_DAILY_LIMIT ?? 10) || 10
  const r = await (await db()).execute({ sql: 'INSERT INTO ai_usage(user_id,day,n) VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET n=n+1 RETURNING n', args: [user, new Date().toISOString().slice(0, 10)] })
  if (Number(r.rows[0].n) > max) throw new HttpError(429, `Llegaste al máximo de ${max} análisis por hoy.`)
}
const DEFAULT = 'gemini-3.8-flash'
export const POST = secure(async (req, _url, user) => {
  const key = env('GEMINI_API_KEY'), model = process.env.GEMINI_MODEL?.trim() || DEFAULT
  if (!/^[\w.-]+$/.test(model)) throw new HttpError(503, 'GEMINI_MODEL no es válido.')
  const { prompt, detail } = await body<{ prompt: string; detail?: string }>(req)
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 400_000) throw new HttpError(400, 'Solicitud de análisis inválida.')
  await spend(user)
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(240_000), headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], systemInstruction: { parts: [{ text: instrucciones }] },
      generationConfig: { maxOutputTokens: detail === 'rapido' ? 12288 : 24576, thinkingConfig: { thinkingLevel: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' } } }),
  }).catch(() => { throw new HttpError(504, 'Gemini tardó demasiado o no hay conexión con el servicio.') })
  const data: any = await r.json().catch(() => ({}))
  if (!r.ok) throw new HttpError(502, r.status === 429 ? 'Límite de Gemini alcanzado. Espera al restablecimiento de la cuota o reduce la escala.'
    : r.status === 404 ? 'El modelo configurado en GEMINI_MODEL no está disponible.'
    : r.status === 401 || r.status === 403 || /API_KEY_INVALID|API key not valid/.test(JSON.stringify(data)) ? 'La clave GEMINI_API_KEY no es válida o no tiene acceso.'
    : `Gemini respondió con un error (${r.status}).`)
  const c = data.candidates ?? [], reasons = c.map((x: any) => x?.finishReason).filter(Boolean)
  let answer = c.flatMap((x: any) => x?.content?.parts ?? []).filter((p: any) => !p.thought && typeof p.text === 'string').map((p: any) => p.text).join('\n\n').trim()
  if (!answer) throw new HttpError(502, `Gemini no devolvió texto (${reasons.join(', ') || 'sin motivo'}).`)
  if (reasons.includes('MAX_TOKENS')) answer += '\n\n> Aviso: se alcanzó el límite de salida; el informe puede estar incompleto.'
  const u = data.usageMetadata ?? {}
  return json({ answer, model, usage: { input_tokens: u.promptTokenCount ?? null, output_tokens: u.candidatesTokenCount ?? null, total_tokens: u.totalTokenCount ?? null } })
})
