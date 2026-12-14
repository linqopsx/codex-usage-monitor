import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { calculateCost, getPricingCatalog, resolveModelInfo } from '../backend/pricing.js'
import { computeQuotaPace } from '../backend/quota-pace.js'
import { createScanner } from '../backend/session-parser.js'
import { createSettingsStore, createMemorySettingsStore, defaultSettingsPath } from '../backend/settings-store.js'
import { createDemoScanner } from '../backend/demo-fixture.js'
import { buildHeatmap, isLowQuota, summarize as summarizeConsumption } from '../backend/consumption.mjs'
import { ensureServer } from '../bin/ensure-server.js'
import { buildShareCardSvg } from '../src/utils/shareCard.js'
import { createServer } from '../server.js'

const astra = 'gpt-6.3-astra'
const sum = (items, fn) => items.reduce((n, item) => n + fn(item), 0)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
function tempDir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-monitor-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  return root
}

test('catalog, tier boundary, cached input, writes and pricing overrides', () => {
  assert.ok(getPricingCatalog().length >= 35)
  const short = calculateCost(astra, { inputTokens: 272000, cachedInputTokens: 10000,
    cacheWriteInputTokens: 2000, outputTokens: 1000, reasoningOutputTokens: 800 })
  assert.equal(short.tier, 'short')
  if (short.source === 'estimated') {
    near(short.usd, 2.144)
    near(short.savedUsd, .076)
  }
  assert.equal(calculateCost(astra, { inputTokens: 272001 }).tier, 'long')
  const custom = calculateCost('custom', { inputTokens: 1e6 }, { custom: { input: 2, output: 4, cachedInput: 0 } })
  assert.equal(custom.usd, 2)
  assert.equal(custom.source, 'override')
  assert.equal(calculateCost('unknown-test-model', {}).known, false)
  const ids = { config: { input: 2 }, fingerprint: { input: 3 } }
  assert.equal(calculateCost('config', { inputTokens: 1e6 }, ids).usd, 2)
  assert.equal(getPricingCatalog(ids).find(m => m.id === 'fingerprint').short.input, 3)
})

test('pace thresholds, expired windows and linear depletion', () => {
  const pace = (usedPercent, minutes = 50) => computeQuotaPace({ usedPercent, windowMinutes: 100, resetsAt: 6000 }, minutes * 60000)
  assert.equal(pace(2, 2).status, 'early')
  assert.equal(pace(99.5).status, 'depleted')
  assert.equal(pace(100, 100).status, 'expired')
  assert.equal(pace(40).projectedEndRemaining, 20)
  assert.equal(pace(40).status, 'safe')
  assert.equal(pace(41).status, 'tight')
  const over = pace(75)
  assert.equal(over.status, 'overpace')
  assert.equal(over.projectedEndUsed, 150)
  near(over.depleteInMs, 1000000)
  near(over.earlyByMs, 2000000)
  assert.match(over.paceSummary, /早于重置/)
  assert.equal(computeQuotaPace({ usedPercent: 30 }).status, 'unknown')
  assert.equal(isLowQuota(pace(80), 20), true)
  assert.equal(isLowQuota(pace(100), 0), false)
  assert.equal(isLowQuota(pace(100, 100), 20), false)
  assert.equal(isLowQuota(null, 20), false)
})

test('mixed exact and legacy turns, reviews, privacy, cache invalidation and activity', async t => {
  const home = tempDir(t)
  for (const dir of ['sessions', 'archived_sessions']) fs.mkdirSync(path.join(home, dir))
  const file = path.join(home, 'sessions', 'main.jsonl')
  const index = path.join(home, 'session_index.jsonl')
  const now = Date.now()
  const rec = (type, payload) => JSON.stringify({ timestamp: new Date(now).toISOString(), type, payload })
  const event = (type, fields) => rec('event_msg', { type, ...fields })
  const count = (input_tokens, output_tokens) => ({ input_tokens, output_tokens })
  const token = (total, last) => event('token_count', { info: { total_token_usage: total, last_token_usage: last } })
  const step = { turn_id: 'a', response_id: 'normal', usage: count(100, 10), thread_token_usage: count(100, 10) }
  fs.writeFileSync(file, [
    rec('session_meta', { id: 'main', creator_account_id: 'private-account-id', context_window: 1000, cwd: 'D:\\Apps\\Demo' }),
    'broken line', 'null', rec('turn_context', { turn_id: 'a', model: astra, effort: 'high' }),
    rec('response_item', { type: 'message', role: 'user', content: [{ text: 'private prompt' }] }),
    rec('response_item', { type: 'custom_tool_call', name: 'edit', input: 'code' }),
    rec('token_usage_record', step), rec('token_usage_record', step), token(count(100, 10), count(100, 10)),
    event('task_complete', { turn_id: 'a', duration_ms: 500, time_to_first_token_ms: 50 }),
    event('task_started', { turn_id: 'b' }), token(count(220, 12), count(120, 2)), token(count(220, 12), count(120, 2)),
    event('task_complete', { turn_id: 'b', duration_ms: 499 }),
    event('task_started', { turn_id: 'c' }), token(count(350, 12), count(130, 0)),
    event('task_complete', { turn_id: 'c', duration_ms: 600 }),
    event('task_started', { turn_id: 'd' }), token(count(490, 15), count(140, 3)),
    event('token_count', { rate_limits: { plan_type: 'plus', secondary: { used_percent: 12 } } }),
    event('raw_response_completed', { guardian: { model: 'codex-auto-review' }, token_usage: count(30, 2), response_id: 'review' })
  ].join('\n'))
  fs.utimesSync(file, new Date(now - 90000), new Date(now - 90000))
  fs.writeFileSync(index, JSON.stringify({ id: 'main', thread_name: 'Demo' }))
  fs.writeFileSync(path.join(home, 'archived_sessions', 'review.jsonl'), [
    rec('session_meta', { session_id: 'main', id: 'child', source: { subagent: {} } }),
    rec('token_usage_record', { response_id: 'review', usage: count(30, 2), model: 'codex-auto-review' })
  ].join('\n'))
  const scanner = createScanner(home)
  const result = await scanner.scan()
  assert.equal(result.totalFiles, 2)
  assert.equal(result.sessions.length, 1)
  assert.equal(result.safety.totalCalls, 1)
  assert.equal(result.safety.totalTokens, 32)
  assert.equal(result.account.secondary.usedPercent, 12)
  assert.doesNotMatch(JSON.stringify(result), /private-account-id|private prompt/)
  const s = result.sessions[0]
  assert.equal(s.project, 'Demo')
  assert.equal(s.accountTag.length, 8)
  assert.equal(s.usage.totalTokens, 505)
  assert.equal(s.lastInputTokens, 140)
  assert.equal(s.isActive, true)
  assert.equal(s.avgTps, 20)
  assert.equal(s.avgTtftMs, 50)
  assert.deepEqual(s.turns.map(t => t.speedStatus), ['ok', 'short', 'no_output', 'incomplete'])
  assert.deepEqual(s.turns[0].toolCalls, ['edit'])
  assert.equal(s.steps.length, 1)
  fs.appendFileSync(index, '\n' + JSON.stringify({ id: 'main', thread_name: 'Updated' }))
  const repriced = await scanner.scan({ [astra]: { input: 1, output: 1, cachedInput: 1 } })
  assert.equal(repriced.parsedFiles, 0)
  assert.equal(repriced.sessions[0].name, 'Updated')
  near(repriced.sessions[0].costUsd, .000505)
  fs.appendFileSync(file, '\n' + event('task_complete', { turn_id: 'd', duration_ms: 3000 }))
  fs.utimesSync(file, new Date(now - 90000), new Date(now - 90000))
  const changed = await scanner.scan()
  assert.equal(changed.parsedFiles, 1)
  assert.equal(changed.sessions[0].isActive, false)
  scanner.clearCache()
  assert.equal((await scanner.scan()).parsedFiles, 2)
})

test('unindexed exec titles skip injected context and use only the first clean user prompt', async t => {
  const home = tempDir(t)
  fs.mkdirSync(path.join(home, 'sessions'))
  const message = content => ({ type: 'response_item', payload: { type: 'message', role: 'user', content } })
  const event = message => ({ type: 'event_msg', payload: { type: 'user_message', message } })
  function write(id, ...prompts) {
    const records = [
      { type: 'session_meta', payload: { id, originator: 'codex_exec' } },
      message([{ text: '  <environment_context>private environment' }]), event('# AGENTS.md instructions'),
      ...prompts, { type: 'token_usage_record', payload: { usage: { input_tokens: 10 } } }
    ]
    fs.writeFileSync(path.join(home, 'sessions', `${id}.jsonl`), records.map(r => JSON.stringify(r)).join('\n'))
  }
  write('first', message([{ text: '# **修复**\n- `CLI`' }, { text: '\t__标题__ ' + '🚀'.repeat(30) + 'private tail' }]), event('later'))
  write('second', event('> Update   **monitor**'), message('later'))
  write('empty', message('<permissions>private permissions'))
  const { sessions } = await createScanner(home).scan()
  const names = Object.fromEntries(sessions.map(s => [s.id, s.name]))
  assert.deepEqual(names, { first: '修复 CLI 标题 ' + '🚀'.repeat(26) + '…', second: 'Update monitor', empty: '命令行 empty' })
  assert.doesNotMatch(JSON.stringify(sessions), /promptTitle|private|later/)
})

test('custom exports include both epoch-ms boundaries and respect source filters', async t => {
  const from = Date.UTC(2025, 0, 1), to = from + 100
  const sessions = ['cli', 'exec', 'vscode'].map(source => ({ id: source, source,
    turns: [from - 1, from, to, to + 1].map(at => ({ turnId: String(at), updatedAt: new Date(at).toISOString() })) }))
  const server = createServer({ scanner: { scan: async () => ({ now: Date.now(), sessions }) } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/api/export?`
  const bounds = `from=${from}&to=${to}`
  const rows = await (await fetch(url + `format=json&range=custom&source=vscode&${bounds}`)).json()
  assert.deepEqual(rows.map(r => r.turnId), [String(from), String(to)])
  const csv = await (await fetch(url + `format=csv&source=terminal&${bounds}`)).text()
  assert.equal(csv.trim().split('\r\n').length, 5)
  assert.doesNotMatch(csv, /vscode/)
  for (const query of ['from=', 'from=NaN', 'to=1.2', 'from=2&to=1', 'range=custom']) {
    assert.equal((await fetch(url + query)).status, 400, query)
  }
})

test('local Codex logs and loopback HTTP endpoints', async t => {
  const file = path.join(tempDir(t), 'data', 'settings.json')
  const scanner = createScanner()
  const result = await scanner.scan()
  const { sessions, totalFiles, skipped, safety, account } = result
  const astraStep = sessions.flatMap(s => s.steps).find(step => step.model === astra && step.costUsd > 0)
  const sampleCost = astraStep?.costUsd ?? calculateCost(astra, { inputTokens: 1000 }).usd
  assert.ok(sampleCost > 0)
  let matched = 0
  for (const s of sessions) {
    assert.equal(sum(s.turns, turn => turn.usage.totalTokens), s.usage.totalTokens)
    assert.equal(sum(s.models, model => model.usage.totalTokens), s.usage.totalTokens)
    near(sum(s.turns, turn => turn.costUsd), s.costUsd)
    assert.equal(sum(s.contextBreakdown.segments, part => part.tokens), s.lastInputTokens)
    if (s.steps.at(-1)?.threadUsage?.totalTokens === s.usage.totalTokens) matched++
    assert.notEqual(s.model, 'codex-auto-review')
  }
  console.log(JSON.stringify({ totalFiles, skipped, sessions: sessions.length, matchedThreadTotals: matched,
    safetyCalls: safety.totalCalls, safetyTokens: safety.totalTokens, astraCostUsd: sampleCost,
    scanMs: result.scanMs, context: sessions[0]?.contextBreakdown, quota: account?.primary ?? account?.secondary }, null, 2))
  const server = createServer({ scanner, store: createSettingsStore(file) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { if (server.listening) server.close() })
  const base = `http://127.0.0.1:${server.address().port}`
  async function request(route, options = {}) {
    const response = await fetch(base + route, options)
    assert.equal(response.status, 200, route)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    console.log(options.method || 'GET', route.startsWith('/api/session/') ? '/api/session/:id' : route, response.status)
    return response
  }
  const get = async route => (await request(route)).json()
  const post = async (route, body) => (await request(route, { method: 'POST', body: JSON.stringify(body) })).json()
  assert.equal(await (await request('/health')).text(), 'usage-monitor')
  for (const route of ['/', '/app.css', '/app.js', '/favicon.ico']) assert.ok((await (await request(route)).text()).length)
  const view = await get('/api/overview')
  assert.equal(view.sessions.length, sessions.length)
  assert.equal(view.safety.totalTokens, safety.totalTokens)
  assert.ok(view.sessions.every(s => !('steps' in s) && s.turns.every(t => !('toolCalls' in t))))
  const data = await get('/data')
  assert.equal(data.rows.length, view.sessions.length)
  console.log('Warm scan:', data.scanMs, 'ms;', data.parsedFiles, 'files reparsed')
  const latest = view.sessions[0]
  if (latest) {
    const detail = await get('/api/session/' + encodeURIComponent(latest.id))
    assert.deepEqual(detail.steps, sessions[0].steps)
    assert.deepEqual(detail.turns, sessions[0].turns)
    assert.equal(data.rows[0].turns.at(-1).u.totalTokens, detail.turns.at(-1).usage.totalTokens)
  } else t.diagnostic('No local sessions available for the detail endpoint')
  assert.deepEqual(await get('/api/settings'), view.settings)
  const csv = await request('/api/export?format=csv&range=7d')
  assert.match(csv.headers.get('content-disposition'), /attachment.*\.csv/)
  assert.match(await csv.text(), /^sessionId,name,project,source,turnId,.*totalTokens,costUsd,/)
  const exported = await get('/api/export?format=json&range=all&source=all')
  assert.equal(sum(exported, row => row.totalTokens), sum(sessions, s => s.usage.totalTokens))
  const saved = await post('/api/settings', { locale: 'en', theme: 'light', refreshInterval: -1, accentColor: 'bad',
    pricingOverrides: { [astra]: { input: 1, cachedInput: 1, output: 1 } } })
  assert.equal(saved.locale, 'en')
  assert.equal(saved.theme, 'light')
  assert.equal(saved.refreshInterval, 1)
  assert.equal(saved.accentColor, '#3b96ff')
  const invalidLocale = await post('/api/settings', { locale: 'fr-FR' })
  assert.equal(invalidLocale.locale, 'en')
  assert.deepEqual(createSettingsStore(file).get(), invalidLocale)
  const changed = await get('/api/overview')
  for (const m of changed.sessions.flatMap(s => s.models).filter(m => m.model === astra)) {
    near(m.costUsd, (m.usage.inputTokens + m.usage.outputTokens) / 1e6)
  }
  const fresh = await post('/api/rescan')
  assert.equal(fresh.totalFiles, totalFiles)
  assert.equal(fresh.parsedFiles + fresh.skipped, totalFiles)
  const closed = once(server, 'close')
  assert.deepEqual(await post('/api/shutdown'), { ok: true })
  await closed
  assert.equal(server.listening, false)
})

test('byte-offset incremental append parser handles mid-write partial lines and matches full scan', async t => {
  const home = tempDir(t)
  fs.mkdirSync(path.join(home, 'sessions'))
  const file = path.join(home, 'sessions', 'live.jsonl')
  const now = Date.now()
  const line = (offsetMs, type, payload) => JSON.stringify({ timestamp: new Date(now + offsetMs).toISOString(), type, payload })
  const initial = [
    line(-30000, 'session_meta', { id: 'live-1', cwd: '/repo/app', source: 'vscode' }),
    line(-29000, 'turn_context', { turn_id: 't1', model: 'gpt-5.4', effort: 'high' }),
    line(-25000, 'token_usage_record', { turn_id: 't1', response_id: 'r1', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 } })
  ].join('\n') + '\n'
  fs.writeFileSync(file, initial)

  const scanner = createScanner(home)
  const first = await scanner.scan()
  assert.equal(first.incrementalFiles, 0)
  assert.equal(first.sessions[0].usage.totalTokens, 1100)

  // Append an incomplete JSON line (simulating mid-write flush)
  const turn2Line = line(-5000, 'token_usage_record', { turn_id: 't2', response_id: 'r2', usage: { input_tokens: 2000, cached_input_tokens: 1000, output_tokens: 250 } }) + '\n'
  const half = Math.floor(turn2Line.length / 2)
  fs.appendFileSync(file, turn2Line.slice(0, half))
  const mid = await scanner.scan()
  assert.equal(mid.incrementalFiles, 1)
  assert.equal(mid.sessions[0].usage.totalTokens, 1100)
  assert.equal(mid.sessions[0].turns, first.sessions[0].turns, 'partial writes reuse the priced turns')

  // Finish writing the remainder of the line
  fs.appendFileSync(file, turn2Line.slice(half))
  const second = await scanner.scan()
  assert.equal(second.incrementalFiles, 1)
  assert.equal(second.sessions[0].usage.totalTokens, 3350)

  // Verify incremental state exactly matches a fresh full scan
  const full = await createScanner(home).scan()
  assert.equal(second.sessions[0].usage.totalTokens, full.sessions[0].usage.totalTokens)
  assert.equal(second.sessions[0].turns.length, full.sessions[0].turns.length)

  // Equal-length in-place overwrite (same size, newer mtime) must trigger full re-parse
  const before = fs.readFileSync(file, 'utf8')
  const overwritten = before.replace('"input_tokens":1000', '"input_tokens":9000')
  assert.equal(Buffer.byteLength(overwritten), Buffer.byteLength(before))
  fs.writeFileSync(file, overwritten)
  const bump = new Date(Date.now() + 2000)
  fs.utimesSync(file, bump, bump)
  const afterOverwrite = await scanner.scan()
  assert.equal(afterOverwrite.sessions[0].usage.totalTokens, 11350)

  // Truncate-then-grow replacement must detect tail signature mismatch and rebuild cleanly
  const replaced = [
    line(-30000, 'session_meta', { id: 'live-1', cwd: '/repo/app', source: 'vscode' }),
    line(-29000, 'turn_context', { turn_id: 't1', model: 'gpt-5.4', effort: 'high' }),
    line(-25000, 'token_usage_record', { turn_id: 't1', response_id: 'r9', usage: { input_tokens: 5000, cached_input_tokens: 0, output_tokens: 500 } }),
    line(-24000, 'response_item', { type: 'message', role: 'user', content: [{ text: 'x'.repeat(Buffer.byteLength(overwritten)) }] })
  ].join('\n') + '\n'
  assert.ok(Buffer.byteLength(replaced) > Buffer.byteLength(overwritten))
  fs.writeFileSync(file, replaced)
  const afterReplace = await scanner.scan()
  assert.equal(afterReplace.sessions[0].usage.totalTokens, 5500)
})

test('long UTF-8 records survive chunk boundaries, CRLF and partial appends', async t => {
  const home = tempDir(t)
  fs.mkdirSync(path.join(home, 'sessions'))
  const file = path.join(home, 'sessions', 'large.jsonl')
  const meta = JSON.stringify({ type: 'session_meta', payload: { id: 'large' } })
  const row = JSON.stringify({ type: 'token_usage_record', payload: {
    note: '中'.repeat(300000), model: '模型', usage: { input_tokens: 33 }
  } })
  const bytes = Buffer.from(row)
  const split = bytes.indexOf('模型') + 1
  fs.writeFileSync(file, meta + '\r\n')
  fs.appendFileSync(file, bytes.subarray(0, split))
  const scanner = createScanner(home)
  assert.equal((await scanner.scan()).sessions.length, 0)
  fs.appendFileSync(file, bytes.subarray(split))
  fs.appendFileSync(file, '\r\n' + row)
  const result = await scanner.scan()
  assert.equal(result.incrementalFiles, 1)
  assert.equal(result.sessions[0].model, '模型')
  assert.equal(result.sessions[0].usage.totalTokens, 66)
  fs.appendFileSync(file, '\r\n' + row)
  assert.equal((await scanner.scan()).sessions[0].usage.totalTokens, 99)
})

test('overview invalidates an untagged quota change at the same timestamp', async t => {
  const snapshot = await createDemoScanner().scan()
  snapshot.account.accountTag = null
  snapshot.accounts = []
  const server = createServer({ demo: true, scanner: { scan: async () => snapshot } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/api/overview`
  const first = await fetch(url)
  const headers = { 'If-None-Match': first.headers.get('etag') }
  await first.json()
  snapshot.account.primary.remainingMs--
  assert.equal((await fetch(url, { headers })).status, 304)
  snapshot.account.primary.resetsAt++
  const changed = await fetch(url, { headers })
  assert.equal(changed.status, 200)
  assert.equal((await changed.json()).account.primary.resetsAt, snapshot.account.primary.resetsAt)
})

test('demo mode isolates disk settings/pricing and rejects cross-mode server reuse', async t => {
  const dir = tempDir(t)
  const prevHome = process.env.CODEX_HOME
  process.env.CODEX_HOME = dir
  t.after(() => { if (prevHome == null) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = prevHome })

  // Put a custom price in real config.json; demo server must ignore it and never touch disk settings.json
  fs.mkdirSync(path.join(dir, 'usage-monitor'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'usage-monitor', 'config.json'), JSON.stringify({ 'gpt-5.4': { input: 999, cachedInput: 999, output: 999 } }))
  const settingsFile = defaultSettingsPath()
  assert.equal(fs.existsSync(settingsFile), false)

  const demoServer = createServer({ demo: true })
  demoServer.listen(0, '127.0.0.1')
  await once(demoServer, 'listening')
  t.after(() => { demoServer.close(); demoServer.closeIdleConnections?.() })
  const demoPort = demoServer.address().port
  const base = `http://127.0.0.1:${demoPort}`

  // POST /api/settings in demo mode mutates only in-memory store, NOT disk
  const saved = await (await fetch(base + '/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'light', lowQuotaAlertPercent: 20 })
  })).json()
  assert.equal(saved.theme, 'light')
  assert.equal(saved.lowQuotaAlertPercent, 20)
  assert.equal(fs.existsSync(settingsFile), false)

  // Demo pricing catalog ignores real config.json override
  const ov = await (await fetch(base + '/api/overview')).json()
  const gpt54 = ov.pricingCatalog.find(m => m.id === 'gpt-5.4')
  assert.equal(gpt54.short.input, 2.5)

  // Live ensureServer must refuse to attach to a running demo server on the same port
  const mismatch = await ensureServer({ port: demoPort, demo: false })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.error, 'mode-mismatch')
  assert.equal(mismatch.runningMode, 'demo')

  // Matching demo ensureServer reuses cleanly
  const matched = await ensureServer({ port: demoPort, demo: true })
  assert.equal(matched.ok, true)
  assert.equal(matched.started, false)
})

test('pricing config hot-reload recomputes cached summaries and busts ETag; non-top session append busts ETag', async t => {
  const dir = tempDir(t)
  const prevHome = process.env.CODEX_HOME
  process.env.CODEX_HOME = dir
  t.after(() => { if (prevHome == null) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = prevHome })

  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true })
  const now = Date.now()
  const rec = (ms, type, payload) => JSON.stringify({ timestamp: new Date(now + ms).toISOString(), type, payload })
  const sTop = path.join(dir, 'sessions', 'top.jsonl')
  const sOld = path.join(dir, 'sessions', 'old.jsonl')
  fs.writeFileSync(sTop, [
    rec(-5000, 'session_meta', { id: 'top-1', source: 'vscode' }),
    rec(-4000, 'turn_context', { turn_id: 't1', model: 'my-hot-model' }),
    rec(-3000, 'token_usage_record', { turn_id: 't1', response_id: 'top-r1', usage: { input_tokens: 1_000_000, output_tokens: 0 } })
  ].join('\n') + '\n')
  fs.writeFileSync(sOld, [
    rec(-60000, 'session_meta', { id: 'old-1', source: 'cli' }),
    rec(-59000, 'turn_context', { turn_id: 'o1', model: 'gpt-5.4' }),
    rec(-58000, 'token_usage_record', { turn_id: 'o1', response_id: 'old-r1', usage: { input_tokens: 1000, output_tokens: 100 } })
  ].join('\n') + '\n')

  const server = createServer({ scanner: createScanner(dir), store: createMemorySettingsStore() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeIdleConnections?.() })
  const base = `http://127.0.0.1:${server.address().port}`

  const r1 = await fetch(base + '/api/overview')
  assert.match(r1.headers.get('content-security-policy') || '', /img-src 'self' data: blob:/)
  const etag1 = r1.headers.get('etag')
  const b1 = await r1.json()
  assert.equal(b1.sessions.find(s => s.id === 'top-1').costUsd, 0)
  assert.equal((await fetch(base + '/api/overview', { headers: { 'If-None-Match': etag1 } })).status, 304)

  // Hot-reload config.json pricing -> must bust ETag and recompute cached summary
  fs.mkdirSync(path.join(dir, 'usage-monitor'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'usage-monitor', 'config.json'), JSON.stringify({ 'my-hot-model': { input: 10, cachedInput: 1, output: 20 } }))
  const r2 = await fetch(base + '/api/overview', { headers: { 'If-None-Match': etag1 } })
  assert.equal(r2.status, 200)
  const etag2 = r2.headers.get('etag')
  const b2 = await r2.json()
  assert.equal(b2.sessions.find(s => s.id === 'top-1').costUsd, 10)

  // Append to non-top session -> must bust ETag even though top session is unchanged
  fs.appendFileSync(sOld, rec(-55000, 'token_usage_record', { turn_id: 'o2', response_id: 'old-r2', usage: { input_tokens: 5000, output_tokens: 500 } }) + '\n')
  const r3 = await fetch(base + '/api/overview', { headers: { 'If-None-Match': etag2 } })
  assert.equal(r3.status, 200)
  const b3 = await r3.json()
  assert.equal(b3.sessions.find(s => s.id === 'old-1').usage.totalTokens, 6600)
})

test('heatmap starts on Monday and includes this Sunday without adding a 53rd column', () => {
  const sunday = new Date(2026, 0, 4, 12)
  const monday = new Date(2026, 0, 5, 12)
  const sessions = ['cli', 'vscode'].map(source => ({ id: source, source,
    turns: [sunday, monday].map(updatedAt => ({ updatedAt, usage: { totalTokens: 12 }, costUsd: 1 })) }))
  const full = buildHeatmap(sessions, sunday, 52, 'terminal')
  assert.equal(full.days.length, 364)
  assert.equal(full.days[0].dow, 1)
  assert.equal(full.days.at(-1).date, '2026-01-04')
  assert.equal(full.days.at(-1).tokens, 12)
  const next = buildHeatmap(sessions, monday, 52)
  assert.equal(next.days.length, 358)
  assert.equal(next.days.at(-1).date, '2026-01-05')
  assert.equal(next.days.at(-1).tokens, 24)
  assert.equal(next.streak, 2)
})

test('multi-model turn attribution, multi-writer settings store, 52-week heatmap, and Share Card SVG 1.1', async t => {
  const dir = tempDir(t)
  // 1. Multi-writer settings preservation
  const sFile = path.join(dir, 'settings.json')
  const storeA = createSettingsStore(sFile)
  const storeB = createSettingsStore(sFile)
  storeA.save({ theme: 'light' })
  storeB.save({ currency: 'USD' })
  const reloaded = createSettingsStore(sFile).get()
  assert.equal(reloaded.theme, 'light')
  assert.equal(reloaded.currency, 'USD')

  // 2. Multi-model turn splits usage accurately across models in consumption summary
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true })
  const now = Date.now()
  const rec = (ms, type, payload) => JSON.stringify({ timestamp: new Date(now + ms).toISOString(), type, payload })
  fs.writeFileSync(path.join(dir, 'sessions', 'multi.jsonl'), [
    rec(-10000, 'session_meta', { id: 'multi-1', source: 'vscode', cwd: '/ws/demo' }),
    rec(-9000, 'turn_context', { turn_id: 'same-turn', model: 'gpt-5.4' }),
    rec(-8500, 'token_usage_record', { turn_id: 'same-turn', response_id: 'm0', model: 'gpt-5.4', usage: { input_tokens: 400, output_tokens: 50 } }),
    rec(-8000, 'token_usage_record', { turn_id: 'same-turn', response_id: 'm1', model: 'gpt-5.4', usage: { input_tokens: 500, output_tokens: 50 } }),
    rec(-7000, 'token_usage_record', { turn_id: 'same-turn', response_id: 'm2', model: 'gpt-5.4-mini', usage: { input_tokens: 1800, output_tokens: 200 } })
  ].join('\n') + '\n')
  const scanned = await createScanner(dir).scan()
  const cons = summarizeConsumption(scanned.sessions, { from: now - 86400000, to: now + 1000 }, 'all', false)
  const byModel = Object.fromEntries(cons.models.map(m => [m.model, m.usage.totalTokens]))
  assert.deepEqual(byModel, { 'gpt-5.4': 1000, 'gpt-5.4-mini': 2000 })
  assert.equal(cons.models.find(m => m.model === 'gpt-5.4').calls, 1)
  assert.equal(scanned.sessions[0].models.find(m => m.model === 'gpt-5.4').calls, 2)

  // 3. 52-week heatmap & Share Card SVG 1.1 compliance
  const demoData = await createDemoScanner().scan()
  const hm52 = buildHeatmap(demoData.sessions, demoData.now, 52, 'all')
  assert.ok(hm52.days.length >= 358 && hm52.days.length <= 364)
  assert.ok(hm52.streak >= 1)

  const singleModelSummary = summarizeConsumption(
    [scanned.sessions[0]].map(s => ({ ...s, turns: [{ ...s.turns[0], modelBreakdown: undefined, model: 'gpt-5.4' }] })),
    { from: 0, to: now }, 'all', false
  )
  const svg = buildShareCardSvg({
    data: singleModelSummary, range: 'all', rangeLabel: 'All', sourceLabel: 'All',
    bounds: { from: 0, to: now }, settings: createMemorySettingsStore({ currency: 'USD' }).get(),
    dark: true, isEn: true
  })
  assert.ok(!svg.includes('1970-01-01'))
  assert.doesNotMatch(svg, /#[0-9a-f]{8}\b/i)
  assert.ok(svg.includes('width="384"'))
})

test('CLI statusline --demo --plain returns crisp single-line status', () => {
  const out = execFileSync(process.execPath, [path.resolve(import.meta.dirname, '..', 'bin/codex-usage-monitor.js'), 'statusline', '--demo', '--plain', '--lang', 'en'], { encoding: 'utf8' }).trim()
  assert.match(out, /^Codex 5h \d+(\.\d+)?% · 7d \d+(\.\d+)?%/)
  assert.ok(!out.includes('\n'))
})
