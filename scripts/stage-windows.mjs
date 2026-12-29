// Called by build-installer.ps1 after isolated npm ci --omit=dev.
import { readFileSync, readdirSync, mkdirSync, copyFileSync, lstatSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const staging = resolve(process.argv[2] || '')
const prod = join(staging, 'dependencies')
const payload = join(staging, 'payload')
if (!process.argv[2] || !/^stage-[0-9a-f]{32}$/.test(relative(dirname(staging), staging))) throw Error('Use build-installer.ps1')
mkdirSync(payload)
function copy(source, dest = relative(root, source)) {
  if (lstatSync(source).isSymbolicLink() || !lstatSync(source).isFile() ||
      /(^|[/\\])\.env($|\.)|\.(?:sqlite.*|db|log|key|pem|pfx|exe|cmd|ps1|bat|map)$/i.test(dest) ||
      !resolve(payload, dest).startsWith(payload + sep)) throw Error('Unexpected artifact ' + dest)
  mkdirSync(dirname(join(payload, dest)), {recursive:true})
  copyFileSync(source, join(payload, dest))
}

for (const path of ['server','shared']) {
  for (const file of readdirSync(join(root, path))) {
    if (!/^[\w.-]+\.js$/.test(file) || /^(demo|seed|windows|windows-setup)\.js$/.test(file)) continue
    copy(join(root,path,file))
  }
}
// The optional Site archive reader needs the exact original schema to
// restore an isolated database, including on an offline installation.
const migrations = join(root, 'drizzle', 'meta', '_journal.json')
copy(migrations)
for (const { tag } of JSON.parse(readFileSync(migrations,'utf8')).entries) {
  if (!/^\d{4}_[a-z0-9_]+$/.test(tag)) throw Error('Invalid migration path')
  copy(join(root,'drizzle',tag+'.sql'))
}
copy(join(root, 'package.json'))
copy(join(root, 'installer', 'Readme.txt'), 'Readme.txt')
const sw = readFileSync(join(root, 'dist/sw.js'), 'utf8')
const declaration = sw.match(/^self\.__KADR_STATIC=(.*);$/m)
if (!declaration) throw Error('Run npm run build first')
for (const url of Object.keys(JSON.parse(declaration[1]).files)) {
  if (!/^\/(?:assets\/)?[\w.-]+\.(js|css|html|woff2|png|svg|webmanifest)$/.test(url)) throw Error('Unexpected public asset ' + url)
  copy(join(root,'dist',url))
}
copy(join(root, 'dist', 'sw.js'))

const client = new Set(['react','react-dom','scheduler','lucide-react','@fontsource-variable/inter','@fontsource-variable/manrope'])
function tree(folder) {
  for (const item of readdirSync(folder, {withFileTypes:true})) {
    if (item.name === 'node_modules' || item.name.startsWith('.')) continue
    const path = join(folder, item.name)
    if (item.isDirectory()) tree(path)
    else if (!path.endsWith('.map')) copy(path, relative(prod,path))
  }
}
const lock = JSON.parse(readFileSync(join(prod, 'package-lock.json'), 'utf8'))
for (const [path,meta] of Object.entries(lock.packages)) {
  if (!path || meta.dev) continue
  if (!path.startsWith('node_modules/') || path.includes('..') || meta.link) throw Error('Unexpected package path')
  const name = path.slice('node_modules/'.length)
  const folder = join(prod, path)
  if (lstatSync(folder).isSymbolicLink()) throw Error('Refusing to package a link')
  if (name === '@types/react' || name === 'csstype') continue
  if (client.has(name)) copy(join(folder, 'LICENSE'), 'licenses/' + name.replace('/', '-') + '.txt')
  else tree(folder)
}
