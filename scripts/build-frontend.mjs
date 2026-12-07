import { copyFile, mkdir, mkdtemp, readdir, readFile, lstat, rename, rm } from 'node:fs/promises'
import { extname, join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const requiredPages = [
  'index.html', 'hall.html', 'contacts.html', 'privacy.html', 'event.html',
  'invitation.html', 'manage-booking.html', 'admin.html', 'admin-entry-print.html',
]
const staticExtension = /\.(?:js|mjs|css|svg|png|jpe?g|webp|ico|woff2?|json)$/i
const permittedAsset = /\.(?:js|css|svg|png|jpe?g|webp|ico|woff2?)$/i
const safeName = /^[a-z0-9][a-z0-9_.-]*$/i

async function flatFiles(folder, accept) {
  const entries = await readdir(folder, { withFileTypes: true })
  return entries.map(entry => {
    if (!entry.isFile() || !safeName.test(entry.name) || !accept(entry.name)) {
      throw new Error('Unexpected build input: ' + join(folder, entry.name))
    }
    return entry.name
  }).sort()
}

function localResource(name, ref) {
  const pathname = ref.split(/[?#]/, 1)[0].trim()
  if (!pathname || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(pathname) || !staticExtension.test(pathname)) return null
  return pathname.startsWith('/') ? pathname.slice(1) : posix.resolve('/', posix.dirname(name), pathname).slice(1)
}

export async function collectFrontend(project) {
  const input = join(project, 'frontend')
  const pages = await flatFiles(join(input, 'pages'), name => requiredPages.includes(name))
  const config = await flatFiles(join(input, 'config'), name => name === 'server-mode.json')
  const assets = await flatFiles(join(input, 'assets'), name => permittedAsset.test(name))
  for (const page of requiredPages) if (!pages.includes(page)) throw new Error('Missing page: ' + page)
  if (config.length !== 1 || JSON.parse(await readFile(join(input, 'config', 'server-mode.json'), 'utf8')).server !== true) {
    throw new Error('Missing or invalid server-mode.json')
  }
  const sources = new Map([
    ...pages.map(name => [name, join(input, 'pages', name)]),
    ...assets.map(name => ['assets/' + name, join(input, 'assets', name)]),
    ['server-mode.json', join(input, 'config', 'server-mode.json')],
  ])
  const missing = new Set()
  for (const [name, file] of sources) {
    const ext = extname(name)
    let pattern
    if (ext === '.html') pattern = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi
    else if (ext === '.css') pattern = /\burl\(\s*["']?([^)"'\s]+)["']?\s*\)/gi
    else if (ext === '.js') pattern = /(?:\bimport\s*(?:\(\s*)?|\bfrom\s*)["'](\.\.?\/[^"'\r\n]+)["']/g
    else continue
    for (const [, ref] of (await readFile(file, 'utf8')).matchAll(pattern)) {
      const expected = localResource(name, ref)
      if (expected && !sources.has(expected)) missing.add(name + ' → ' + ref)
    }
  }
  if (missing.size) throw new Error('Missing local resources:\n' + [...missing].join('\n'))
  return sources
}

export async function buildFrontend(project) {
  const sources = await collectFrontend(project)
  const dist = join(project, 'dist')
  const stage = await mkdtemp(join(project, '.kruzheva-frontend-build-'))
  const next = join(stage, 'next')
  const previous = join(stage, 'previous')
  let movedOld = false
  let published = false
  try {
    await mkdir(join(next, 'assets'), { recursive: true })
    await Promise.all([...sources].map(([name, file]) => copyFile(file, join(next, name))))
    const current = await lstat(dist).catch(e => { if (e.code !== 'ENOENT') throw e })
    if (current) {
      if (!current.isDirectory() || current.isSymbolicLink()) throw new Error('dist must be an ordinary directory')
      await rename(dist, previous)
      movedOld = true
    }
    await rename(next, dist)
    published = true
    return sources.size
  } finally {
    if (movedOld && !published) await rename(previous, dist)
    await rm(stage, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const count = await buildFrontend(root)
  console.log('Built ' + count + ' files in dist/.')
}
