import { build } from 'vite'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'

const files = {}
const mime = { '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.html':'text/html; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png',
  '.woff2':'font/woff2', '.webmanifest':'application/manifest+json' }
const client = '.studio-ui'
const paths = ['index.html','manifest.webmanifest','sw.js','mark.svg','icon-192.png','icon-512.png',
  ...readdirSync(join(client, 'assets')).sort().map(f => 'assets/' + f)]
for (const path of paths) {
  const type = mime[extname(path)]
  if (!type) throw Error('Unsupported asset: ' + path)
  files['/' + path] = [type, readFileSync(join(client, path)).toString('base64')]
}
const built = await build({
  configFile: false, publicDir: false, logLevel: 'warn',
  define: { __STUDIO_ASSETS__: JSON.stringify(files) },
  build: { write: false, target: 'es2022', minify: true,
    lib: { entry: 'sites/worker.js', formats: ['es'] } },
})
const { output } = Array.isArray(built) ? built[0] : built
if (output.length !== 1 || output[0].type !== 'chunk' ||
    output[0].imports.length || output[0].dynamicImports.length) throw Error('Expected a standalone ES module')
const config = JSON.parse(readFileSync('.openai/hosting.json','utf8'))
if (!config.project_id || config.d1 !== 'DB' || config.static) throw Error('Expected a Sites project with D1')
mkdirSync('dist/server', {recursive:true})
mkdirSync('dist/.openai', {recursive:true})
copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json')
writeFileSync('dist/server/index.js', output[0].code)
const { default: worker } = await import('../dist/server/index.js')
for (const path of ['/', '/request', ...Object.keys(files)]) {
  const result = await worker.fetch(new Request('https://studio.example' + path), {})
  const ref = readFileSync(join(client, ['/','/request'].includes(path) ? 'index.html' : path))
  if (!result.ok || !ref.equals(Buffer.from(await result.arrayBuffer()))) throw Error('Asset mismatch ' + path)
}
const guard = await worker.fetch(new Request('https://studio.example/api/activity', { headers:{'oai-authenticated-user-id':'preview'} }), {})
if (guard.status !== 401) throw Error('A platform identity alone must not grant access')
console.log('Verified', paths.length, 'assets and application login guard. Worker bytes:', Buffer.byteLength(output[0].code))
