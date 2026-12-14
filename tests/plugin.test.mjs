import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { ensureServer, isRunning } from '../bin/ensure-server.js'
import { createSettingsStore } from '../backend/settings-store.js'

const root = path.resolve(import.meta.dirname, '..')
const name = 'codex-usage-monitor'
const manifest = '.codex-plugin/plugin.json'
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const run = promisify(execFile)

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage plugin '))
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 }))
  const codex = path.join(home, '.codex')
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codex, USAGE_PORT: 'invalid' }
  const dest = path.join(codex, 'plugins', name)
  const marketplace = path.join(home, '.agents/plugins/marketplace.json')
  const node = (...args) => execFileSync(process.execPath, args, { cwd: home, env, stdio: 'pipe', encoding: 'utf8', timeout: 8000 })
  const install = (...args) => node(path.join(root, 'scripts/install-codex-plugin.mjs'), '--no-build', ...args)
  const cli = (...args) => node(path.join(dest, 'bin/codex-usage-monitor.js'), ...args)
  return { home, codex, env, dest, marketplace, install, cli }
}

async function freePort() {
  const server = http.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return port
}

// TestContext.waitFor is unavailable on Node 22.12.
async function waitFor(check) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return
    await sleep(50)
  }
  assert.fail(`Timed out waiting for ${check}`)
}

test('Windows PowerShell 5.1 parses launcher and follower, compiles their shared helper and creates a dock shortcut',
  { skip: process.platform !== 'win32' }, t => {
    const { home, dest, install } = sandbox(t)
    install()
    const script = fs.realpathSync.native(path.join(dest, 'Start.ps1'))
    const folder = path.join(home, 'test shortcuts')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      if ($PSVersionTable.PSVersion.ToString(2) -ne '5.1') { throw 'Expected Windows PowerShell 5.1' }
      $helper = Join-Path (Split-Path $env:TEST_SCRIPT) 'scripts/dock-follower.ps1'
      foreach ($file in $env:TEST_SCRIPT, $helper) {
        $errors = $null
        $null = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors)
        if ($errors.Count) { throw ($errors -join [Environment]::NewLine) }
      }
      . $env:TEST_SCRIPT -CreateShortcut -ShortcutDir $env:TEST_FOLDER
      Initialize-MonitorWindow
      Initialize-MonitorWindow
      $null = [CodexMonitorWindow]::EnableDpi()
      if ([CodexMonitorWindow]::DockHints(420) -notlike '--window-size=420,* --window-position=*') { throw 'Dock hints failed' }
      if ([CodexMonitorWindow]::Find() -isnot [IntPtr]) { throw 'Window lookup failed' }
      if ([CodexMonitorWindow]::FindCodex() -isnot [IntPtr]) { throw 'Codex lookup failed' }
      $path = Join-Path $env:TEST_FOLDER 'Codex Usage Monitor.lnk'
      if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Missing shortcut' }
      $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
      if ((Split-Path $link.TargetPath -Leaf) -ne 'powershell.exe') { throw $link.TargetPath }
      if ($link.Arguments -ne ('-NoProfile -WindowStyle Hidden -File "{0}" -DockRight' -f $env:TEST_SCRIPT)) { throw $link.Arguments }
      if ($link.Hotkey -notin 'CTRL+ALT+U', 'ALT+CTRL+U') { throw ('Unexpected hotkey: ' + $link.Hotkey) }
    `], { env: { ...process.env, TEST_SCRIPT: script, TEST_FOLDER: folder }, windowsHide: true, timeout: 15000 })
  })

test('Codex image matching and physical DWM dock bounds for floating, maximized and absent Codex',
  { skip: process.platform !== 'win32' }, () => {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      $ErrorActionPreference = 'Stop'
      . .\scripts\dock-follower.ps1
      Initialize-MonitorWindow
      $package = 'C:\Program Files\WindowsApps\OpenAI.Codex_1.0\app\'
      foreach ($image in ($package + 'ChatGPT.exe'), 'CODEX', 'C:\Apps\Codex.exe') {
        if (![CodexMonitorWindow]::IsCodexImage($image)) { throw "Missed $image" }
      }
      foreach ($name in 'msedge', 'chrome', 'firefox', 'Antigravity', 'Code') {
        if ([CodexMonitorWindow]::IsCodexImage($package + $name + '.exe')) { throw "Matched $name" }
      }
      if ([CodexMonitorWindow]::IsCodexImage('ChatGPT.exe')) { throw 'Matched unrelated ChatGPT' }
      $work = [CodexMonitorWindow+RECT]::new(0, 0, 2560, 1400)
      $outer = [CodexMonitorWindow+RECT]::new(93, 100, 527, 907)
      $frame = [CodexMonitorWindow+RECT]::new(100, 100, 520, 900)
      function Check-Dock($anchor, $dpi, $expected) {
        $r = [CodexMonitorWindow]::DockRect($work, $anchor, 420, $dpi, $outer, $frame)
        $actual = $r.Left, $r.Top, $r.Width, $r.Height -join ','
        if ($actual -ne $expected) { throw "Expected outer x,y,w,h $expected but got $actual" }
      }
      # Visual target: (1340,236) with size 420 x 1012, plus invisible left/right/bottom.
      Check-Dock ([CodexMonitorWindow+RECT]::new(234, 236, 1340, 1248)) 96 '1333,236,434,1019'
      Check-Dock $work 96 '2133,0,434,1407'
      Check-Dock ([CodexMonitorWindow+RECT]::new(500, -10, 2050, 1420)) 144 '1923,0,644,1407'
      Check-Dock $null 144 '1923,0,644,1407'
      # Secondary display, asymmetric padding, exact fit at right edge.
      $work = [CodexMonitorWindow+RECT]::new(-1920, 30, 0, 1080)
      $outer = [CodexMonitorWindow+RECT]::new(95, 98, 529, 911)
      Check-Dock ([CodexMonitorWindow+RECT]::new(-1500, 20, -525, 810)) 120 '-530,28,539,793'
    `], { cwd: root, windowsHide: true, timeout: 15000 })
  })

test('Windows open forwards flags and port to the installed launcher', { skip: process.platform !== 'win32' }, t => {
  const { install, dest, cli } = sandbox(t)
  install()
  fs.writeFileSync(path.join(dest, 'Start.ps1'), `
    param([int]$Port, [switch]$DockRight, [switch]$Compact, [switch]$TopMost, [switch]$Browser)
    "$Port $DockRight $Compact $TopMost $Browser" | Set-Content (Join-Path $PSScriptRoot 'options') -Encoding ASCII
  `)
  const options = () => fs.readFileSync(path.join(dest, 'options'), 'utf8').trim()
  cli('open', '--dock-right', '--top-most', '--port', '41234')
  assert.equal(options(), '41234 True False True False')
  cli('open', '--compact', '--browser', '--port', '45678')
  assert.equal(options(), '45678 False True False True')
})

test('autoOpenDocked defaults off and persists only boolean changes', t => {
  const { home } = sandbox(t)
  const file = path.join(home, 'settings.json')
  const store = createSettingsStore(file)
  assert.equal(store.get().autoOpenDocked, false)
  assert.equal(store.save({ autoOpenDocked: 'true' }).autoOpenDocked, false)
  store.save({ autoOpenDocked: true })
  store.save({ theme: 'light' })
  const reloaded = createSettingsStore(file)
  assert.equal(reloaded.get().autoOpenDocked, true)
  reloaded.save({ autoOpenDocked: false })
  assert.equal(createSettingsStore(file).get().autoOpenDocked, false)
})

test('manifest, skill, logo and SessionStart contract point to runnable files', () => {
  const plugin = json(path.join(root, manifest))
  const pkg = json(path.join(root, 'package.json'))
  assert.equal(plugin.name, name)
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.version, plugin.version)
  assert.equal(plugin.license, pkg.license)
  assert.equal(plugin.interface.brandColor, '#3B96FF')
  assert.equal(plugin.interface.composerIcon, plugin.interface.logo)
  assert.match(fs.readFileSync(path.join(root, plugin.interface.logo), 'utf8'), /<svg[\s\S]+#3B96FF/)
  assert.match(fs.readFileSync(path.join(root, plugin.skills, name, 'SKILL.md'), 'utf8'), /^---\r?\nname: codex-usage-monitor/)
  const { hooks } = json(path.join(root, 'hooks/hooks.json'))
  assert.deepEqual(Object.keys(hooks), ['SessionStart'])
  assert.deepEqual(hooks.SessionStart, [{ matcher: 'startup|resume|clear|compact', hooks: [
    { type: 'command', command: 'node "${PLUGIN_ROOT}/bin/ensure-server.js"', timeout: 5 }
  ] }])
  for (const file of [pkg.bin[name], 'bin/ensure-server.js']) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /^#!\/usr\/bin\/env node/)
  }
})

test('dry-run, runtime-only copy, marketplace merge and repeat installation', t => {
  const { home, dest, marketplace, install, cli } = sandbox(t)
  const other = { name: 'unrelated', source: { source: 'local', path: './elsewhere' } }
  const original = JSON.stringify({ name: 'mine', interface: { displayName: 'Mine' }, plugins: [other] })
  fs.mkdirSync(path.dirname(marketplace), { recursive: true })
  fs.writeFileSync(marketplace, original)
  const args = ['--dir', dest, '--marketplace', marketplace, '--register']
  const plan = JSON.parse(install(...args, '--dry-run'))
  assert.equal(plan.dest, dest)
  assert.ok(plan.files.includes('scripts/dock-follower.ps1'))
  assert.ok(plan.files.includes('backend/reset-radar.js'))
  assert.ok(!fs.existsSync(dest))
  assert.equal(fs.readFileSync(marketplace, 'utf8'), original)
  install(...args)
  assert.ok(fs.existsSync(path.join(dest, 'backend/reset-radar.js')))
  const allowed = ['.codex-plugin', 'assets', 'hooks', 'skills', 'bin', 'backend', 'server.js', 'index.html',
    'app.js', 'app.css', 'Start.ps1', 'scripts', 'LICENSE', 'README.md', 'package.json']
  assert.deepEqual(fs.readdirSync(dest).sort(), allowed.sort())
  assert.deepEqual(fs.readdirSync(path.join(dest, 'scripts')), ['dock-follower.ps1'])
  for (const file of fs.readdirSync(dest, { recursive: true })) {
    assert.doesNotMatch(file, /(^|[\\/])(node_modules|data|src|\.git)([\\/]|$)|\.log$/i)
  }
  const help = cli('--help')
  assert.match(help, /summary/)
  assert.match(help, /open .*--dock-right.*--top-most/)
  fs.mkdirSync(path.join(dest, 'data'))
  fs.writeFileSync(path.join(dest, 'data/settings.json'), '{"currency":"USD"}')
  install(...args)
  assert.equal(json(path.join(dest, 'data/settings.json')).currency, 'USD')
  const catalog = json(marketplace)
  assert.equal(catalog.name, 'mine')
  assert.equal(catalog.interface.displayName, 'Mine')
  assert.equal(catalog.plugins.length, 2)
  assert.deepEqual(catalog.plugins[0], other)
  assert.deepEqual(catalog.plugins[1].source, { source: 'local', path: `./.codex/plugins/${name}` })
  assert.equal(catalog.plugins[1].name, name)
  assert.deepEqual(fs.readdirSync(path.dirname(marketplace)), ['marketplace.json'])
  const custom = path.join(home, 'custom')
  install('--dir', custom, '--name', 'custom')
  assert.equal(json(path.join(custom, manifest)).name, 'custom')
  assert.deepEqual(json(marketplace), catalog)
  fs.writeFileSync(marketplace, '{bad json')
  assert.throws(() => install(...args), /JSON/)
  assert.equal(fs.readFileSync(marketplace, 'utf8'), '{bad json')
})

test('SessionStart warms one detached server, serves the bundle and setup fallback, and stops cleanly', async t => {
  const { install, cli, env, dest } = sandbox(t)
  install()
  const port = await freePort()
  const url = `http://127.0.0.1:${port}/`
  const hook = path.join(dest, 'bin/ensure-server.js')
  const server = path.join(dest, 'server.js')
  // Count actual server launches, including duplicate processes that would lose the bind race.
  fs.writeFileSync(server, `require('node:fs').appendFileSync('starts', '1')\n` + fs.readFileSync(server, 'utf8'))
  const invoke = async (close = true) => {
    const task = run(process.execPath, [hook], { env: { ...env, USAGE_PORT: String(port) }, timeout: 4000 })
    if (close) task.child.stdin.end('{"source":"startup"}')
    const { stdout, stderr } = await task
    assert.equal(stdout.trim(), '{"continue":true}')
    assert.equal(stderr, '')
  }
  try {
    await invoke()
    assert.equal(await isRunning(port), true)
    await invoke(false)
    assert.deepEqual(JSON.parse(cli('ensure', '--port', String(port))), { ok: true, url, port, started: false })
    assert.equal(JSON.parse(cli('status', '--port', String(port), '--json')).running, true)
    assert.equal(fs.readFileSync(path.join(dest, 'starts'), 'utf8'), '1')
    assert.equal(await (await fetch(url + 'favicon.ico')).text(), fs.readFileSync(path.join(dest, 'assets/logo.svg'), 'utf8'))
    const js = path.join(dest, 'app.js')
    fs.renameSync(js, js + '.bak')
    const setup = await fetch(url)
    assert.equal(setup.status, 503)
    assert.match(setup.headers.get('content-type'), /text\/html/)
    assert.match(await setup.text(), /pnpm install && pnpm run build/)
    assert.equal(await isRunning(port), true)
    fs.renameSync(js + '.bak', js)
    const normal = await fetch(url)
    assert.equal(normal.status, 200)
    assert.match(await normal.text(), /src="\/app.js"/)
    assert.match(cli('stop', '--port', String(port)), /Stopped/)
    assert.equal(await isRunning(port), false)
    assert.deepEqual(await ensureServer({ port, pluginRoot: dest, waitMs: 2000 }), { ok: true, url, port, started: true })
  } finally {
    if (await isRunning(port)) cli('stop', '--port', String(port))
  }
})

test('SessionStart requests a dock only on an opted-in fresh start without the environment override', async t => {
  const { install, env, dest } = sandbox(t)
  install()
  const port = await freePort()
  const hook = path.join(dest, 'bin/ensure-server.js')
  const log = path.join(dest, 'opens')
  fs.writeFileSync(path.join(dest, 'bin/codex-usage-monitor.js'), `
    require('node:fs').appendFileSync(require('node:path').join(__dirname, '..', 'opens'), process.argv.slice(2).join(' ') + '\\n')
  `)
  const invoke = async (disable = '0') => {
    const task = run(process.execPath, [hook], { timeout: 4000,
      env: { ...env, USAGE_PORT: String(port), CODEX_USAGE_MONITOR_NO_AUTO_OPEN: disable } })
    task.child.stdin.end()
    assert.equal((await task).stdout.trim(), '{"continue":true}')
    assert.ok(await isRunning(port))
  }
  const stop = async () => {
    if (!await isRunning(port)) return
    await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: 'POST' })
    await waitFor(async () => !await isRunning(port))
  }
  t.after(stop)
  await invoke()
  await stop()
  createSettingsStore(path.join(dest, 'data/settings.json')).save({ autoOpenDocked: true })
  await invoke('1')
  await invoke()
  await stop()
  assert.ok(!fs.existsSync(log))
  await invoke()
  await waitFor(() => fs.existsSync(log))
  await invoke()
  await stop()
  assert.equal(fs.readFileSync(log, 'utf8'), `open --dock-right --port ${port}\n`)
})

test('hook fails open on invalid port and a stalled HTTP listener', async t => {
  const { env, home } = sandbox(t)
  const hook = path.join(root, 'bin/ensure-server.js')
  const server = http.createServer(() => {}).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  for (const port of ['invalid', String(server.address().port)]) {
    const task = run(process.execPath, [hook], { env: { ...env, USAGE_PORT: port }, cwd: home, timeout: 4000 })
    task.child.stdin.end()
    assert.equal((await task).stdout.trim(), '{"continue":true}')
  }
})

test('offline CLI scans fixtures for pace, speed, source and cycle totals, pricing and Guardian deduplication', async t => {
  const { install, cli, dest, codex } = sandbox(t)
  install()
  fs.mkdirSync(path.join(dest, 'data'))
  fs.writeFileSync(path.join(dest, 'data/settings.json'), JSON.stringify({ currency: 'CNY', exchangeRate: 5, lowQuotaAlertPercent: 40,
    pricingOverrides: { demo: { input: 2, cachedInput: 1, output: 4 } } }))
  fs.mkdirSync(path.join(codex, 'sessions'))
  const now = Date.now()
  const pool = (used_percent, window_minutes) => ({ used_percent, window_minutes,
    resets_at: Math.floor(now / 1000) + window_minutes * 30 })
  function write(id, source, age) {
    const row = (type, payload) => JSON.stringify({ timestamp: new Date(now - age).toISOString(), type, payload })
    const review = row('event_msg', { type: 'raw_response_completed', guardian: {}, response_id: id,
      token_usage: { input_tokens: 9, output_tokens: 1 } })
    fs.writeFileSync(path.join(codex, 'sessions', id + '.jsonl'), [
      row('session_meta', { id, source, context_window: 1000 }),
      row('turn_context', { turn_id: 'a', model: 'demo', effort: 'high' }),
      row('token_usage_record', { turn_id: 'a', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20 } }),
      row('event_msg', { type: 'token_count', rate_limits: { primary: pool(60, 300), secondary: pool(10, 10080) } }),
      row('event_msg', { type: 'task_complete', turn_id: 'a', duration_ms: 1000, time_to_first_token_ms: 55 }),
      review, review
    ].join('\n'))
  }
  write('current', 'exec', 1000)
  write('desktop', 'vscode', 86400000)
  write('old', 'cli', 9 * 86400000)
  fs.writeFileSync(path.join(codex, 'session_index.jsonl'), JSON.stringify({ id: 'current', thread_name: 'Current' }))
  const port = await freePort()
  const status = JSON.parse(cli('status', '--port', String(port), '--json'))
  assert.equal(status.running, false)
  assert.equal(status.quota.primary.remainingPercent, 40)
  assert.equal(status.quota.primary.status, 'overpace')
  assert.ok(status.quota.primary.depleteInMs < status.quota.primary.remainingMs)
  assert.equal(status.quota.secondary.remainingPercent, 90)
  assert.equal(status.quota.secondary.projectedEndRemaining, 80)
  const s = status.session
  assert.deepEqual([s.name, s.model, s.effort, s.contextPercent, s.tps, s.ttftMs], ['Current', 'demo', 'high', 10, 20, 55])
  const summary = (...args) => JSON.parse(cli('summary', ...args, '--json'))
  const line = JSON.parse(cli('statusline', '--port', String(port), '--lang', 'zh-CN', '--json'))
  assert.equal(line.mode, 'live')
  assert.equal(line.lowQuota, true)
  assert.equal(line.activeModel, 'demo')
  assert.equal(line.fiveHour.remainingPercent, 40)
  assert.equal(line.weekly.status, 'safe')
  assert.equal(line.accountTag, null)
  assert.equal(line.plan, null)
  assert.ok(!('session' in line))
  const today = summary('--range', 'today')
  assert.deepEqual(line.today, { tokens: today.totalTokens, costUsd: today.costUsd, currency: 'CNY' })
  const report = summary('--range', '7d')
  assert.deepEqual([report.sessions, report.turns, report.inputTokens, report.cachedInputTokens, report.outputTokens,
    report.totalTokens, report.cacheHitPercent], [2, 2, 200, 80, 40, 240, 40])
  assert.equal(report.currency, 'CNY')
  assert.ok(Math.abs(report.cost - .0024) < 1e-10)
  assert.ok(Math.abs(report.saved - .0004) < 1e-10)
  assert.equal(report.topModels[0].model, 'demo')
  assert.equal(report.topModels[0].totalTokens, 240)
  assert.equal(report.guardian.calls, 2)
  assert.equal(report.guardian.tokens, 20)
  assert.equal(summary('--range', 'cycle5h').sessions, 1)
  assert.equal(summary('--range', 'cycle7d').sessions, 2)
  assert.equal(summary('--source', 'terminal').sessions, 1)
  assert.equal(summary('--source', 'terminal', '--range', 'all').sessions, 2)
  assert.equal(summary('--source', 'subagent').sessions, 0)
  assert.match(cli('summary'), /Guardian/)
  assert.match(cli('status', '--port', String(port)), /Current/)
})
