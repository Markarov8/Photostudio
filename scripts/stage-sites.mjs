import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const target = resolve(process.argv[2] || '')
if (!process.argv[2] || !existsSync(join(target,'.openai/hosting.json')) || resolve(root) === target)
  throw Error('Select a separate registered Sites working directory')
const source = path => readFileSync(join(root,path),'utf8')
function copy(path) {
  const out = join(target,path)
  mkdirSync(dirname(out), { recursive:true })
  copyFileSync(join(root,path),out)
}
// Only application source and its public assets. In particular never wildcard
// the installation root, local environment, SQLite or other runtime files.
for (const f of ['index.html','tsconfig.json','vite.config.ts','package-lock.json','.gitignore',
  'server/notify-rules.js','scripts/build-worker.js','scripts/build-sites.js','scripts/sw-sync.js',
  'public/mark.svg','public/manifest.webmanifest','public/sw.js','public/icon-192.png','public/icon-512.png']) copy(f)
for (const folder of ['src','sites','shared','drizzle','drizzle/meta']) {
  for (const f of readdirSync(join(root,folder))) {
    if (/^[A-Za-z0-9._-]+\.(?:tsx?|js|css|sql|json)$/.test(f)) copy(folder + '/' + f)
  }
}
const pkg = JSON.parse(source('package.json'))
pkg.scripts = { build: 'tsc --noEmit && vite build --mode sites --outDir .studio-ui && node scripts/build-worker.js --sites && node scripts/build-sites.js' }
writeFileSync(join(target, 'package.json'), JSON.stringify(pkg,null,2) + '\n')
