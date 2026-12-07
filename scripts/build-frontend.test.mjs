import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, readFile, readdir, rm, appendFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildFrontend } from './build-frontend.mjs'

const source = fileURLToPath(new URL('../frontend', import.meta.url))

test('fresh build, editable source, missing resource protection, and replacement', async () => {
  const project = await mkdtemp(join(tmpdir(), 'kruzheva-test-'))
  try {
    await cp(source, join(project, 'frontend'), { recursive: true })
    const builtFile = join(project, 'dist', 'assets', 'seat-section-name.js')
    const sourceFile = join(project, 'frontend', 'assets', 'seat-section-name.js')
    const old = await readFile(sourceFile, 'utf8')
    const count = await buildFrontend(project)
    assert.equal((await readdir(join(project, 'dist'), { recursive: true, withFileTypes: true })).filter(e => e.isFile()).length, count)
    assert.equal(await readFile(builtFile, 'utf8'), old)
    assert.match(await readFile(join(project, 'dist', 'admin.html'), 'utf8'), /admin-flow-v3\.js/)
    await appendFile(sourceFile, '\n// Local edit\n')
    await buildFrontend(project)
    assert.match(await readFile(builtFile, 'utf8'), /\/\/ Local edit/)
    await unlink(sourceFile)
    await assert.rejects(buildFrontend(project), /Missing local resources:[\s\S]*seat-section-name\.js/)
    assert.match(await readFile(builtFile, 'utf8'), /\/\/ Local edit/)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
})
