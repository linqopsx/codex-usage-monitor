import assert from 'node:assert/strict'
import { execFileSync, execSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex pack-'))
const cwd = path.join(tmp, 'package')
const output = path.join(tmp, 'stdout')
const env = { ...process.env, CODEX_HOME: path.join(tmp, 'home'), NODE_PATH: '' }
const options = { cwd, env, windowsHide: true, timeout: 15000 }

async function verify() {
  // npm is a cmd shim on Windows. Pass the temporary path through the environment.
  const dest = process.platform === 'win32' ? '"%PACK_DIR%"' : '"$PACK_DIR"'
  execSync('npm pack --silent --pack-destination ' + dest, {
    cwd: root, env: { ...env, PACK_DIR: tmp, npm_config_cache: path.join(tmp, 'cache') },
    stdio: 'inherit', timeout: 30000
  })
  const tarball = fs.readdirSync(tmp).find(file => file.endsWith('.tgz'))
  assert.ok(tarball)
  execFileSync('tar', ['-xzf', tarball], { cwd: tmp, stdio: 'inherit' })
  const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'))
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [])
  assert.deepEqual(Object.keys(pkg.optionalDependencies ?? {}), [])
  assert.ok(!fs.existsSync(path.join(cwd, 'node_modules')))
  const cli = pkg.bin['codex-usage-monitor']
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  listener.close()
  await once(listener, 'close')
  env.USAGE_PORT = String(port)

  function statusline(...args) {
    const fd = fs.openSync(output, 'w')
    try {
      execFileSync(process.execPath, [cli, 'statusline', '--demo', ...args],
        { ...options, stdio: ['ignore', fd, 'inherit'] })
    } finally { fs.closeSync(fd) }
    const line = fs.readFileSync(output, 'utf8').trimEnd()
    assert.doesNotMatch(line, /[\r\n\x1b]/)
    return line
  }

  assert.match(statusline('--plain', '--lang', 'en'), /^Codex 5h 68\.6% · 7d 57\.2% .*ctx /)
  const cold = JSON.parse(statusline('--json'))
  assert.equal(cold.mode, 'demo')
  assert.equal(cold.accountTag, 'pro-a1b2')
  assert.equal(cold.plan, 'pro')
  assert.equal(cold.activeModel, 'gpt-5.4')
  assert.equal(cold.fiveHour.remainingPercent, 68.6)
  assert.ok(cold.fiveHour.resetsInMs > 0)
  assert.equal(cold.weekly.usedPercent, 42.8)
  assert.equal(cold.today.currency, 'USD')
  assert.equal(cold.lowQuota, false)

  const fd = fs.openSync(output, 'w')
  const child = spawn(process.execPath, [cli, 'start', '--demo', '--port', String(port)],
    { ...options, stdio: ['ignore', fd, 'inherit'] })
  fs.closeSync(fd)
  const exited = once(child, 'exit')
  const base = `http://127.0.0.1:${port}/`
  async function request(route, init) {
    const res = await fetch(base + route, { ...init, redirect: 'error', signal: AbortSignal.timeout(3000) })
    assert.equal(res.status, 200, route)
    return res
  }
  try {
    while (!fs.readFileSync(output, 'utf8').includes('listening on ' + base)) {
      assert.ok(child.exitCode == null && !child.signalCode, 'Packaged server exited before listening')
      await sleep(50)
    }
    const health = await request('health')
    assert.equal(health.headers.get('x-monitor-mode'), 'demo')
    assert.equal(await health.text(), 'usage-monitor')
    const html = await (await request('')).text()
    for (const file of ['app.js', 'app.css']) {
      assert.ok(html.includes(`"/${file}"`))
      const body = await (await request(file)).text()
      assert.ok(body.length > 0)
      assert.equal(body, fs.readFileSync(path.join(cwd, file), 'utf8'))
    }
    const overview = await (await request('api/overview')).json()
    assert.equal(overview.demo, true)
    const radar = await (await request('api/reset-radar')).json()
    assert.equal(radar.verdict, 'verified_active')
    assert.deepEqual(radar.localReset, overview.unexpectedResets[0])
    await (await request('api/settings', { method: 'POST', body: '{"currency":"CNY"}' })).json()
    const warm = JSON.parse(statusline('--json', '--lang', 'zh-CN', '--port', String(port)))
    assert.equal(warm.today.currency, 'CNY')
    assert.equal(warm.weekly.resetsInMs, overview.account.secondary.remainingMs)
    const midnight = new Date(overview.now).setHours(0, 0, 0, 0)
    const today = overview.sessions.flatMap(s => s.turns).filter(t => Date.parse(t.updatedAt) >= midnight)
    assert.equal(warm.today.tokens, today.reduce((n, t) => n + t.usage.totalTokens, 0))
    assert.equal(warm.today.costUsd, today.reduce((n, t) => n + t.costUsd, 0))
    assert.deepEqual(await (await request('api/shutdown', { method: 'POST' })).json(), { ok: true })
    assert.deepEqual(await exited, [0, null])
  } finally {
    if (child.exitCode == null && !child.signalCode) child.kill()
    await exited
  }
}

try {
  await verify()
  console.log('Pack OK · zero dependencies, plain/JSON statusline, demo HTTP assets, overview and clean shutdown')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
