import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

/** Service worker con la lista exacta de archivos de esta compilación. */
const pwa = (): Plugin => ({
  name: 'fitlog-pwa', apply: 'build',
  generateBundle(_o, bundle) {
    const fixed = readdirSync('public', { recursive: true, withFileTypes: true }).filter(f => f.isFile() && !/catalogo/.test(f.parentPath)).map(f => `/${f.parentPath.replace(/\\/g, '/').replace(/^public\/?/, '')}/${f.name}`.replace(/\/+/g, '/'))
    const files = ['/index.html', ...Object.keys(bundle).filter(f => f !== 'index.html').map(f => '/' + f), ...fixed], hash = createHash('sha256')
    for (const f of Object.values(bundle)) hash.update(f.type === 'chunk' ? f.code : f.source)
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: readFileSync('src/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 10)).replace('= __FILES__', '= ' + JSON.stringify(files)) })
  },
})
/** `npm run dev` y `npm run preview` atienden /api con los mismos manejadores que Vercel. */
const localApi = (): Plugin => {
  const use = (server: any, load: (f: string) => Promise<any>) => server.middlewares.use(async (req: any, res: any, next: () => void) => {
    const m = /^\/api\/(auth|sync|images|drive|ai|estado)(?:\/([^?]*))?(\?.*)?$/.exec(req.url ?? '')
    if (!m) return next()
    try {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c)
      const url = new URL(`http://${req.headers.host}/api/${m[1]}${m[3] ?? ''}`)
      if (m[2]) url.searchParams.set('ruta', m[2])
      const fn = (await load(`/api/${m[1]}.ts`))[req.method]
      if (!fn) { res.statusCode = 405; return res.end() }
      const r: Response = await fn(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }))
      res.statusCode = r.status
      r.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v) })
      const cookies = r.headers.getSetCookie()
      if (cookies.length) res.setHeader('set-cookie', cookies)
      res.end(Buffer.from(await r.arrayBuffer()))
    } catch (e) { console.error(e); res.statusCode = 500; res.end() }
  })
  return { name: 'fitlog-api', configureServer(s) { use(s, f => s.ssrLoadModule(f)) } }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (mode !== 'test') for (const k of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'BLOB_READ_WRITE_TOKEN', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'AI_DAILY_LIMIT']) if (env[k]) process.env[k] ??= env[k]
  return {
    plugins: [react(), pwa(), localApi()],
    build: { target: ['chrome83', 'safari14'], chunkSizeWarningLimit: 1200 },
    test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
  }
})
