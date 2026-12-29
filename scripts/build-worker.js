import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { build } from 'vite'

// Keep the sync code inside the worker so background delivery can start
// without downloading another bundle. This second build never writes to dist.
const built = await build({
  configFile: false,
  mode: process.argv.includes('--sites') ? 'sites' : 'production',
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false, target: 'es2022',
    lib: { entry: 'scripts/sw-sync.js', name: 'KadrSync', formats: ['iife'] },
  },
})
const { output } = Array.isArray(built) ? built[0] : built
if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('Expected a single sync bundle')

const worker = readFileSync('public/sw.js', 'utf8') + '\n;' + output[0].code
const hosted = process.argv.includes('--sites')
const dir = hosted ? '.studio-ui' : 'dist'
// The hosting edge can add request-specific markup to HTML. Only use
// bundled, visitor-independent markup for the installed offline fallback.
const offlinePage = hosted ? readFileSync(dir + '/index.html','utf8') : undefined
const assets = readdirSync(dir + '/assets').sort()
  .filter(file => /-[\w-]{8}\.(?:css|js|woff2|svg|png|webp)$/.test(file))
  .map(file => '/assets/' + file)
const paths = [
  ...(hosted ? [] : ['/index.html']), '/manifest.webmanifest', '/mark.svg', '/icon-192.png', '/icon-512.png',
  ...assets,
]
const files = Object.fromEntries(paths.map(path => [
  path, 'sha256-' + createHash('sha256').update(readFileSync(dir + path)).digest('base64'),
]))
const version = createHash('sha256').update(JSON.stringify(files)).update(offlinePage || '').update(worker).digest('hex')
const name = 'kadr-static-' + version
writeFileSync(dir + '/sw.js', 'self.__KADR_STATIC=' + JSON.stringify({ name, files, offlinePage }) + ';\n' + worker)
