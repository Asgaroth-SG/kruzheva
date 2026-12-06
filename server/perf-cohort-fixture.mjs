import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

const turn = 10_000
const cohortSize = 50
const cycles = 3
const maxInFlight = 24
const loopback = '127.0.0.1'

export async function withLocalProxy(backendPort, directory, operation) {
  assert.ok(Number.isInteger(backendPort) && backendPort > 0 && backendPort <= 65535)
  const probe = createServer().listen(0, loopback)
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const origin = 'http://' + loopback + ':' + port
  const config = join(directory, 'Caddyfile')
  await writeFile(config,
    '{\n admin off\n}\n' + origin + ' {\n bind ' + loopback +
    '\n reverse_proxy ' + loopback + ':' + backendPort + '\n}\n')
  const proxy = spawn(process.env.PERF_CADDY_BIN || 'caddy', ['run', '--config', config, '--adapter', 'caddyfile'], {
    env: { ...process.env, XDG_DATA_HOME: join(directory, 'caddy-data'), XDG_CONFIG_HOME: join(directory, 'caddy-config') },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  proxy.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
  const terminated = Promise.race([
    once(proxy, 'exit').then(() => true, () => true),
    once(proxy, 'error').then(() => true, () => true),
  ])
  try {
    let ready = false
    for (let attempt = 0; attempt < 30 && proxy.exitCode === null; attempt++) {
      if (await Promise.race([terminated, sleep(100).then(() => false)])) break
      try {
        const response = await fetch(origin + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(300) })
        if (response.ok && (await response.json()).ok === true) { ready = true; break }
      } catch { /* Wait for the loopback proxy. */ }
    }
    assert.ok(ready, 'Isolated Caddy not ready: ' + stderr)
    return await operation(origin)
  } finally {
    if (proxy.pid && proxy.exitCode === null && proxy.signalCode === null) proxy.kill()
    await terminated
  }
}

export async function cohortTimings(mode, request, checkout) {
  assert.ok(['together', 'staggered'].includes(mode))
  const schedule = Array.from({ length: cycles }, (_, cycle) =>
    Array.from({ length: cohortSize }, (_, visitor) => ({
      due: cycle * turn + (mode === 'staggered' ? visitor * turn / cohortSize : 0),
      kind: cycle === 0 ? 0 : 1,
    }))).flat()
  const started = performance.now()
  const report = [[], []]
  const pending = new Set()
  let errors = 0
  const checkoutTask = sleep(turn).then(async () => {
    const start = performance.now()
    await checkout()
    return Math.round((performance.now() - start) * 10) / 10
  }).then(value => ({ ok: true, elapsedMs: value }), error => ({ ok: false, error: error.message }))
  for (const { due, kind } of schedule) {
    const wait = started + due - performance.now()
    if (wait >= 1) await sleep(wait)
    if (pending.size >= maxInFlight) await Promise.race(pending)
    const active = request(kind).then(response => report[kind].push({
      latencyMs: response.latency,
      fromScheduledMs: performance.now() - started - due,
    }), () => errors++).finally(() => pending.delete(active))
    pending.add(active)
  }
  await Promise.all(pending)
  await sleep(Math.max(0, started + cycles * turn - performance.now()))
  const checkoutResult = await checkoutTask
  return { mode, cohortSize, cycles, planned: schedule.length, errors, checkoutResult, report }
}
