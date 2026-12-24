import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'ana'
const store = new Map<string, { data: Blob; type: string; access: string }>()
vi.mock('@vercel/blob', () => ({
  put: vi.fn(async (p: string, data: Blob, o: any) => { store.set(p, { data, type: o.contentType, access: o.access }); return { pathname: p } }),
  get: vi.fn(async (p: string) => { const f = store.get(p); return f ? { statusCode: 200, stream: f.data.stream(), blob: { contentType: f.type } } : null }),
  del: vi.fn(async (p: string) => { store.delete(p) }),
}))
vi.mock('../api/_lib/auth.js', async () => { const { HttpError } = await import('../api/_lib/http'); return { userOf: async (r: Request) => { const u = r.headers.get('authorization')?.slice(7); if (u !== 'ana' && u !== 'beto') throw new HttpError(401, 'Inicia sesión para continuar.'); return u } } })
let used = 0
vi.mock('../api/_lib/db.js', () => ({ db: async () => ({ execute: async () => ({ rows: [{ n: ++used }] }) }) }))
const images = await import('../api/images'), drive = await import('../api/drive'), ai = await import('../api/ai'), estado = await import('../api/estado')
const req = (path: string, init: RequestInit = {}, key = KEY) => new Request('http://x' + path, { ...init, headers: { authorization: `Bearer ${key}` } })
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
beforeEach(() => {
  used = 0; store.clear(); vi.unstubAllGlobals()
  Object.assign(process.env, { BLOB_READ_WRITE_TOKEN: 'tok', GEMINI_API_KEY: 'secreto-gemini' })
  delete process.env.TURSO_DATABASE_URL
})

describe('imágenes en Vercel Blob', () => {
  const url = '/api/images?path=fotos/2026-12-01-abc.jpg'
  it('sube como privada, descarga y borra', async () => {
    expect((await images.PUT(req(url, { method: 'PUT', body: JPG }))).status).toBe(200)
    expect([...store]).toMatchObject([['usuarios/ana/fotos/2026-12-01-abc.jpg', { access: 'private', type: 'image/jpeg' }]])
    const r = await images.GET(req(url))
    expect(r.headers.get('content-type')).toBe('image/jpeg')
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPG)
    expect((await images.GET(req(url, {}, 'beto'))).status).toBe(404)
    expect((await images.DELETE(req(url, { method: 'DELETE' }))).status).toBe(200)
    expect((await images.GET(req(url))).status).toBe(404)
  })
  it('exige clave, ruta válida, tipo de imagen y tamaño', async () => {
    expect((await images.GET(req(url, {}, 'x'))).status).toBe(401)
    for (const p of ['../a.jpg', 'fotos/a.svg', 'otra/a.jpg', 'fotos/a/b.jpg', '']) expect((await images.GET(req('/api/images?path=' + encodeURIComponent(p)))).status).toBe(400)
    expect((await images.PUT(req(url, { method: 'PUT', body: '<svg/>' }))).status).toBe(415)
    expect((await images.PUT(req(url, { method: 'PUT', body: new Uint8Array(4_400_000) }))).status).toBe(413)
    expect(store.size).toBe(0)
  })
  it('sin token configurado lo dice', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN
    const r = await images.PUT(req(url, { method: 'PUT', body: JPG }))
    expect([r.status, (await r.json()).error]).toEqual([503, 'Falta configurar BLOB_READ_WRITE_TOKEN en el servidor.'])
  })
})

it('estado informa sin revelar valores', async () => {
  const text = await (await estado.GET(req('/api/estado'))).text()
  expect(JSON.parse(text)).toEqual({ turso: false, blob: true, ia: true })
})

it('Drive: lista solo ZIP y descarga', async () => {
  const entry = (id: string, n: string) => `<div class="flip-entry" id="entry-${id}"><a href="https://drive.google.com/file/d/${id}/view"></a><div class="flip-entry-title">${n}</div><div class="flip-entry-last-modified"><div>Dec 1</div></div></div>`
  const calls: string[] = []
  vi.stubGlobal('fetch', async (u: string) => { calls.push(u); return u.includes('embeddedfolderview') ? new Response(entry('AAAAAAAAAAAA', 'a&amp;b.zip') + entry('BBBBBBBBBBBB', 'x.pdf')) : new Response(new Uint8Array([80, 75]), { headers: { 'content-type': 'application/octet-stream' } }) })
  expect((await (await drive.GET(req('/api/drive?folder=CCCCCCCCCCCC'))).json()).files).toEqual([{ id: 'AAAAAAAAAAAA', name: 'a&b.zip', modified: 'Dec 1' }])
  expect((await (await drive.GET(req('/api/drive?file=AAAAAAAAAAAA'))).arrayBuffer()).byteLength).toBe(2)
  expect((await drive.GET(req('/api/drive?file=http://evil'))).status).toBe(400)
  expect(calls).toHaveLength(2)
})

it('IA: usa la clave del servidor y no la filtra en errores', async () => {
  let sent: any
  vi.stubGlobal('fetch', async (_u: string, o: any) => { sent = o; return Response.json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'oculto', thought: true }, { text: '# Informe' }] } }], usageMetadata: { totalTokenCount: 5 } }) })
  const post = () => ai.POST(req('/api/ai', { method: 'POST', body: JSON.stringify({ prompt: 'hola' }) }))
  const r = await (await post()).json()
  expect(r.answer).toMatch(/^# Informe\n\n> Aviso/)
  expect(sent.headers['x-goog-api-key']).toBe('secreto-gemini')
  expect(JSON.parse(sent.body).systemInstruction.parts[0].text).toContain('FitLog')
  vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'API key not valid: secreto-gemini' } }, { status: 400 }))
  const e = await post()
  expect(e.status).toBe(502)
  used = 10
  expect((await post()).status).toBe(429)
  expect(await e.text()).not.toContain('secreto-gemini')
})
