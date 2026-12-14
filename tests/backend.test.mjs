import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { execFileSync, spawn } from 'node:child_process'
import { calculateCost, getPricingCatalog, resolveModelInfo } from '../backend/pricing.js'
import { computeQuotaPace } from '../backend/quota-pace.js'
import { createScanner } from '../backend/session-parser.js'
import { createResetRadarClient, buildCrossCheck } from '../backend/reset-radar.js'
import { compareSemver, createUpdateChecker, RELEASES_PAGE } from '../backend/update-checker.js'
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

function quotaFixture(t) {
  const home = tempDir(t)
  const dir = path.join(home, 'sessions')
  fs.mkdirSync(dir)
  const base = Math.floor(Date.now() / 1000) - 3600
  const file = id => path.join(dir, id + '.jsonl')
  const iso = seconds => new Date((base + seconds) * 1000).toISOString()
  const quota = (seconds, used, reset, pool = 'primary', limit_id) => JSON.stringify({
    timestamp: iso(seconds), type: 'event_msg', payload: { type: 'token_count',
      rate_limits: { limit_id, [pool]: { used_percent: used, resets_at: reset == null ? null : base + reset } } }
  }) + '\n'
  function write(name, account, rows, id = name) {
    fs.writeFileSync(file(name), JSON.stringify({ type: 'session_meta', payload: { id, creator_account_id: account } }) + '\n' + rows.join(''))
  }
  return { home, file, base, iso, quota, write }
}

test('unexpected resets track each limit_id independently and default missing IDs', async t => {
  const { home, file, quota, write } = quotaFixture(t)
  const sample = (at, used, limit) => quota(at, used, 5000, 'primary', limit)
  write('a', null, [sample(0, 90), sample(1, 2, 'other')])
  const scanner = createScanner(home)
  assert.deepEqual((await scanner.scan()).unexpectedResets, [])
  fs.appendFileSync(file('a'), sample(2, 95, 'other') + sample(3, 1, 'default') + sample(3, 3, 'other'))
  const { unexpectedResets } = await scanner.scan()
  assert.deepEqual(unexpectedResets.map(e => [e.fromUsedPercent, e.toUsedPercent]), [[95, 3], [90, 1]])
  assert.notEqual(unexpectedResets[0].id, unexpectedResets[1].id)
})

test('unexpected resets replay equal timestamps in file and record order', async t => {
  const { home, file, quota, write } = quotaFixture(t)
  write('a', null, [quota(0, 98, 5000)], 'z')
  write('b', null, [quota(1, 75, 5000)], 'a')
  const scanner = createScanner(home)
  assert.equal((await scanner.scan()).unexpectedResets.length, 1)
  fs.appendFileSync(file('a'), quota(1, 93, 5000) + quota(1, 85, 5000))
  const incremental = await scanner.scan()
  assert.equal(incremental.incrementalFiles, 1)
  assert.deepEqual(incremental.unexpectedResets, (await scanner.scan({}, true)).unexpectedResets)
  assert.deepEqual(incremental.unexpectedResets, [])
})

test('unexpected resets follow adjacent account and pool snapshots across files and incremental appends', async t => {
  const { home, file, base, iso, quota, write } = quotaFixture(t)
  write('a', null, [quota(20, 65, 5000), quota(30, 51, 1840), quota(40, 10, 50),
    quota(50, 0, null), quota(60, 90, null), quota(70, 2, 5000)])
  write('b', null, [quota(0, 80, 1821), quota(10, 97, 6000, 'secondary')])
  write('c', 'other', [quota(15, 1, 5000), quota(18, 92, 5000)])
  const scanner = createScanner(home)
  const first = await scanner.scan()
  assert.equal(first.unexpectedResets.length, 1)
  const { id, ...event } = first.unexpectedResets[0]
  assert.ok(id)
  assert.deepEqual(event, { accountTag: 'default', pool: '5h', detectedAt: iso(20),
    fromUsedPercent: 80, toUsedPercent: 65, dropPercent: 15, scheduledResetsAt: base + 1821 })
  fs.appendFileSync(file('a'), quota(80, 2, 9000, 'secondary'))
  const next = await scanner.scan()
  assert.equal(next.incrementalFiles, 1)
  assert.deepEqual(next.unexpectedResets.map(e => e.pool), ['7d', '5h'])
  assert.deepEqual((await scanner.scan()).unexpectedResets, next.unexpectedResets)
  // A late sample splits the original drop into two small steps.
  fs.appendFileSync(file('b'), quota(12, 72, 5000))
  assert.deepEqual((await scanner.scan()).unexpectedResets, next.unexpectedResets.slice(0, 1))
  fs.appendFileSync(file('c'), quota(90, 0, 5000))
  const tagged = (await scanner.scan()).unexpectedResets[0]
  assert.match(tagged.accountTag, /^[a-f0-9]{8}$/)
  for (let i = 0; i < 12; i++) {
    const pair = quota(100 + 2 * i, 91, 5000) + quota(101 + 2 * i, 4, 5000)
    fs.appendFileSync(file('a'), pair + pair)
  }
  const final = await scanner.scan()
  assert.deepEqual(final.unexpectedResets.map(e => e.detectedAt), Array.from({ length: 10 }, (_, i) => iso(123 - 2 * i)))
  assert.deepEqual((await scanner.scan({}, true)).unexpectedResets, final.unexpectedResets)
  fs.unlinkSync(file('a'))
  assert.deepEqual((await scanner.scan()).unexpectedResets, [tagged])
})

test('reset radar validates consent and feed URLs before fetching', async () => {
  const store = createMemorySettingsStore()
  const { resetRadarEnabled, resetRadarUrl } = store.get()
  assert.equal(resetRadarEnabled, false)
  assert.equal(resetRadarUrl, 'https://codex-reset.com')
  assert.equal(store.save({ resetRadarEnabled: 'true' }).resetRadarEnabled, false)
  let calls = 0
  const client = createResetRadarClient({ fetchImpl: () => { calls++ } })
  const localReset = { detectedAt: new Date().toISOString() }
  assert.deepEqual(await client.get({ enabled: false, refresh: true, unexpectedResets: [localReset] }),
    { enabled: false, remote: null, fetchedAt: null, error: null, stale: false, verdict: 'silent_local_reset', localReset })
  for (const url of ['file:///etc', 'http://', 'https://user:pass@example.com', 'https://a/' + 'x'.repeat(503), null, 42]) {
    assert.equal(store.save({ resetRadarUrl: url, resetRadarEnabled: true }).resetRadarUrl, resetRadarUrl)
    assert.equal(store.get().resetRadarEnabled, false)
    assert.equal((await client.get({ enabled: true, url })).error.code, 'invalid_url')
  }
  assert.equal(calls, 0)
})

test('reset radar caches, revalidates, isolates feeds and fails open on timeout, invalid data or HTTP errors', async () => {
  const remote = { schema_version: 1, status: 'high' }
  const calls = []
  let respond = () => Response.json(remote, { headers: { ETag: '"v1"' } })
  const client = createResetRadarClient({ timeoutMs: 25, fetchImpl: async (_, options) => {
    calls.push(options)
    return respond(options)
  } })
  const get = (opts = {}) => client.get({ enabled: true, url: 'https://example.org/feed.json', ...opts })
  const [first, concurrent] = await Promise.all([get(), get()])
  assert.deepEqual(first.remote, remote)
  assert.deepEqual(first, concurrent)
  assert.equal((await get({ unexpectedResets: [{ detectedAt: new Date().toISOString() }] })).verdict, 'silent_local_reset')
  assert.equal(calls.length, 1)
  respond = () => new Response(null, { status: 304 })
  const fresh = await get({ refresh: true })
  assert.deepEqual(fresh.remote, remote)
  assert.equal(calls[1].headers['If-None-Match'], '"v1"')
  assert.equal(fresh.stale, false)
  for (const [code, handler] of [
    ['timeout', ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))],
    ['unavailable', () => { throw new Error('private details') }],
    ['invalid_feed', () => Response.json({ schema_version: 2 })],
    ['invalid_feed', () => Response.json({ schema_version: 1, prediction: { prob_24h: 1.5 } })],
    ['invalid_feed', () => Response.json({ schema_version: 1, recent_signals: [{}, { summary_en: {} }] })],
    ['http', () => new Response(null, { status: 503 })]
  ]) {
    respond = handler
    const failed = await get({ refresh: true })
    assert.equal(failed.error.code, code)
    assert.equal(failed.stale, true)
    assert.equal(failed.fetchedAt, fresh.fetchedAt)
    assert.deepEqual(failed.remote, remote)
  }
  const other = await get({ url: 'http://localhost/other' })
  assert.equal(calls.at(-1).headers['If-None-Match'], undefined)
  assert.deepEqual(other.error, { code: 'http', status: 503 })
  assert.equal(other.remote, null)
  assert.equal(other.stale, false)
})

test('reset radar discards late responses when the feed changes or consent is revoked', async () => {
  const requests = []
  const client = createResetRadarClient({ fetchImpl: (url, { signal }) =>
    new Promise(resolve => requests.push({ url, signal, resolve })) })
  const first = client.get({ enabled: true, url: 'https://example.org/a.json' })
  const options = { enabled: true, url: 'https://example.org/feed' }
  const second = client.get(options)
  assert.ok(requests[0].signal.aborted)
  requests[1].resolve(Response.json({ schema_version: 1, status: 'low' }))
  assert.equal((await second).remote.status, 'low')
  requests[0].resolve(Response.json({ schema_version: 1, status: 'high' }))
  assert.equal((await first).remote, null)
  assert.equal((await client.get(options)).remote.status, 'low')
  const refresh = client.get({ ...options, refresh: true })
  const disabled = await client.get({ enabled: false })
  assert.equal(disabled.remote, null)
  assert.ok(requests[2].signal.aborted)
  await refresh
  const reenabled = client.get(options)
  requests[3].resolve(Response.json({ schema_version: 1, status: 'quiet' }))
  assert.equal((await reenabled).remote.status, 'quiet')
})

test('reset radar revalidates after five minutes', async t => {
  let now = Date.now(), calls = 0
  t.mock.method(Date, 'now', () => now)
  const client = createResetRadarClient({ fetchImpl: async () => {
    calls++
    return Response.json({ schema_version: 1 })
  } })
  await client.get({ enabled: true, url: 'https://example.org/feed.json' })
  now += 299999
  await client.get({ enabled: true, url: 'https://example.org/feed.json' })
  assert.equal(calls, 1)
  now++
  await client.get({ enabled: true, url: 'https://example.org/feed.json' })
  assert.equal(calls, 2)
})

test('codex-reset.com adapter normalizes public APIs, sends User-Agent, degrades partially and honors Retry-After', async t => {
  const start = Date.parse('2026-12-14T13:00:00Z')
  let now = start
  t.mock.method(Date, 'now', () => now)
  const calls = []
  let failOptional = false
  let rateLimit = false
  const forecast = {
    updated_at: '2026-12-14T12:59:00Z',
    probabilities: { raw_24h: 0.141, raw_48h: 0.262, rounded_24h: 14, rounded_48h: 26 },
    confidence: 'medium',
    last_reset_at: '2026-12-12T04:00:02.000Z',
    age_days: 2.4,
    time_window: { start_hour: 12, end_hour: 15, label: '12 PM - 3 PM', timezone: 'Asia/Shanghai' },
    cadence: { weighted_mean_days: 7.1, recent_median_days: 2.6 }
  }
  const feed = {
    events: [
      { id: '1', group: 'reset', scope: 'global', announced_at: '2026-12-12T04:00:02.000Z',
        url: 'https://x.com/thsottiaux/status/1', summary: 'Reset landed. https://t.co/abc', localized_summary: '重置已完成。https://t.co/abc' },
      { id: '2', group: 'credits', scope: 'global', announced_at: '2026-12-14T12:00:00.000Z',
        url: 'https://x.com/thsottiaux/status/2', summary: 'Banked reset credit' }
    ],
    tweets: [
      { at: '2026-12-13T18:00:00.000Z', kind: 'limits', url: 'https://x.com/thsottiaux/status/3',
        text: '3X applies to weekly limits', localized_text: '3倍适用于每周限制' },
      { at: '2026-12-14T01:00:00.000Z', kind: 'other', url: 'https://x.com/thsottiaux/status/4', text: 'Random off-topic reply' }
    ]
  }
  const status = {
    current: { degraded: true, surfaces: [{ label: 'Codex CLI', status: 'degraded_performance' }, { label: 'Desktop', status: 'operational' }] },
    incidents: [{ name: 'Elevated errors in Codex', status: 'monitoring', started_at: '2026-12-13T21:43:00Z', resolved_at: null,
      source_url: 'https://status.openai.com/incidents/1', codex_related: true }]
  }
  const client = createResetRadarClient({ fetchImpl: async (url, options) => {
    calls.push({ url, ua: options.headers['User-Agent'] })
    if (rateLimit) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    if (url.includes('/api/forecast')) return Response.json(forecast)
    if (failOptional) return new Response(null, { status: 503 })
    if (url.includes('/api/feed')) return Response.json(feed)
    if (url.includes('/api/status-history')) return Response.json(status)
    return new Response(null, { status: 404 })
  } })

  const first = await client.get({ enabled: true })
  assert.equal(calls.length, 3)
  assert.ok(calls.every(c => c.ua.startsWith('codex-usage-monitor/')))
  assert.equal(first.remote.attribution.label, 'codex-reset.com')
  assert.equal(first.remote.attribution.url, 'https://codex-reset.com/')
  assert.equal(first.remote.prediction.prob_24h, 0.14)
  assert.equal(first.remote.prediction.prob_48h, 0.26)
  assert.equal(first.remote.prediction.sample_size, 1) // banked credits excluded from global reset count
  assert.equal(first.remote.prediction.peak_window.label, '12 PM - 3 PM')
  assert.equal(first.remote.prediction.degraded, true)
  assert.deepEqual(first.remote.prediction.degraded_surfaces, ['Codex CLI'])
  assert.equal(first.remote.last_confirmed_reset.summary_en, 'Reset landed.')
  assert.equal(first.remote.last_confirmed_reset.summary_zh, '重置已完成。')
  assert.equal(first.remote.recent_signals.some(s => s.summary_en.includes('off-topic')), false)
  assert.equal(first.remote.recent_signals.some(s => s.summary_en.includes('Banked')), false)

  // Optional feed/status failure still succeeds cleanly via forecast.
  failOptional = true
  const degradedRes = await client.get({ enabled: true, refresh: true })
  assert.equal(degradedRes.error, null)
  assert.equal(degradedRes.remote.prediction.prob_24h, 0.14)
  assert.equal(degradedRes.remote.attribution.licenseUrl, 'https://creativecommons.org/licenses/by/4.0/')

  // Hanging optional feed/status timeout is isolated and does not abort a valid forecast.
  const isolatedClient = createResetRadarClient({ timeoutMs: 80, fetchImpl: async (url, { signal }) => {
    if (url.includes('/api/forecast')) return Response.json(forecast)
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  } })
  const isolatedRes = await isolatedClient.get({ enabled: true })
  assert.equal(isolatedRes.error, null)
  assert.equal(isolatedRes.remote.prediction.prob_24h, 0.14)

  // Malformed or contradictory public forecasts are rejected without overwriting the last valid cache.
  for (const badForecast of [
    { probabilities: {} },
    { probabilities: { rounded_24h: 80, rounded_48h: 20 } },
    { probabilities: { rounded_24h: -5, rounded_48h: 20 } }
  ]) {
    const badClient = createResetRadarClient({ fetchImpl: async url =>
      url.includes('/api/forecast') ? Response.json(badForecast) : new Response(null, { status: 404 }) })
    assert.equal((await badClient.get({ enabled: true })).error?.code, 'invalid_feed')
  }

  // HTTP 429 Retry-After (both numeric seconds and >1h HTTP-date) suppresses retries until window elapses and serves stale cache.
  rateLimit = true
  const limited = await client.get({ enabled: true, refresh: true })
  assert.deepEqual(limited.error, { code: 'http', status: 429 })
  assert.equal(limited.stale, true)
  const countAfter429 = calls.length
  now += 60000
  const stillLimited = await client.get({ enabled: true, refresh: true })
  assert.equal(calls.length, countAfter429)
  assert.equal(stillLimited.stale, true)
  rateLimit = false
  now += 60001
  const recovered = await client.get({ enabled: true, refresh: true })
  assert.equal(recovered.error, null)
  assert.ok(calls.length > countAfter429)

  // Long (>1h) HTTP-date Retry-After is honored in full rather than truncated to 1 hour, and scoped to originating URL.
  const twoHoursLater = new Date(now + 7200000).toUTCString()
  let dateCalls = 0
  const dateClient = createResetRadarClient({ fetchImpl: async url => {
    dateCalls++
    if (url.includes('other.example')) return Response.json({ schema_version: 1, status: 'low', likelihood_score: 0.2 })
    return new Response(null, { status: 429, headers: { 'Retry-After': twoHoursLater } })
  } })
  assert.equal((await dateClient.get({ enabled: true })).error?.status, 429)
  const callsAfterDate429 = dateCalls
  now += 3600000 + 5000 // > 1h, still < 2h
  assert.equal((await dateClient.get({ enabled: true, refresh: true })).error?.status, 429)
  assert.equal(dateCalls, callsAfterDate429)
  // Switching to another feed URL immediately clears the prior URL's 429 cooldown even with empty cache.
  const switched = await dateClient.get({ enabled: true, url: 'https://other.example/feed.json' })
  assert.equal(switched.error, null)
  assert.equal(switched.remote.status, 'low')

  // Optional endpoint 429 cooldown never breaks a valid forecast or subsequent cached reads.
  let opt429FeedCalls = 0
  const opt429Client = createResetRadarClient({ fetchImpl: async url => {
    if (url.includes('/api/forecast')) return Response.json(forecast)
    if (url.includes('/api/feed')) {
      opt429FeedCalls++
      return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    }
    return Response.json(status)
  } })
  const optRes1 = await opt429Client.get({ enabled: true })
  assert.equal(optRes1.error, null)
  assert.equal(optRes1.remote.prediction.prob_24h, 0.14)
  const optRes2 = await opt429Client.get({ enabled: true })
  assert.equal(optRes2.error, null)
  assert.equal(optRes2.stale, false)
  assert.equal(opt429FeedCalls, 1)

  // Unrelated older feed events, malformed optional dates, and empty announcement shells never corrupt forecasts.
  const edgeClient = createResetRadarClient({ fetchImpl: async url => {
    if (url.includes('/api/forecast')) return Response.json({
      probabilities: { rounded_24h: 15, rounded_48h: 30 },
      last_reset_at: '2026-12-14T12:00:00Z',
      official_signal: {},
      teased_window: {}
    })
    if (url.includes('/api/feed')) return Response.json({
      events: [
        { id: 'bad', group: 'reset', announced_at: 'not a date', scope: 'weekly', summary: 'Bad date' },
        { id: 'old', group: 'reset', announced_at: '2026-12-11T00:00:00Z', scope: 'weekly', summary: 'Old weekly reset' }
      ]
    })
    return new Response(null, { status: 404 })
  } })
  const edgeRes = await edgeClient.get({ enabled: true })
  assert.equal(edgeRes.error, null)
  assert.equal(edgeRes.remote.active_announcement, null)
  assert.equal(edgeRes.remote.last_confirmed_reset.scope, 'all')
  assert.equal(edgeRes.remote.last_confirmed_reset.source_name, 'codex-reset.com')

  // Structured reset event scope beats a newer raw tweet sharing the same URL, and windowless signals carry a 72h expiry.
  const scopeClient = createResetRadarClient({ fetchImpl: async url => {
    if (url.includes('/api/forecast')) return Response.json({
      probabilities: { rounded_24h: 15, rounded_48h: 30 },
      official_signal: { summary: 'Reset soon', at: '2026-12-14T12:00:00Z' }
    })
    if (url.includes('/api/feed')) return Response.json({
      events: [{ id: 'w1', group: 'reset', scope: 'weekly', announced_at: '2026-12-14T11:00:00Z',
        url: 'https://x.com/thsottiaux/status/777', summary: 'Weekly reset' }],
      tweets: [{ at: '2026-12-14T11:05:00Z', kind: 'candidate', explicit_reset_claim: true,
        url: 'https://x.com/thsottiaux/status/777', text: 'Weekly reset' }]
    })
    if (url.includes('/api/status-history')) return Response.json({
      incidents: [{ name: 'Bad status obj', status: { nested: 1 }, started_at: '2026-12-14T10:00:00Z', resolved_at: null, codex_related: true }]
    })
    return new Response(null, { status: 404 })
  } })
  const scopeRes = await scopeClient.get({ enabled: true })
  assert.equal(scopeRes.error, null)
  assert.equal(scopeRes.remote.recent_signals.find(s => s.source_url.endsWith('/777')).scope, 'weekly')
  assert.equal(scopeRes.remote.active_announcement.expected_window_end, '2026-12-17T12:00:00.000Z')

  // Malformed attribution license objects, out-of-range likelihood_score, and non-string degraded_surfaces are rejected by validFeed.
  for (const badCustom of [
    { schema_version: 1, attribution: { label: 'x', url: 'https://example.org', license: { name: 'CC' } } },
    { schema_version: 1, status: 'high', likelihood_score: 80 },
    { schema_version: 1, prediction: { degraded: true, degraded_surfaces: [{ toString: null }] } },
    { schema_version: 1, prediction: { peak_window: { label: 123 } } }
  ]) {
    const c = createResetRadarClient({ fetchImpl: async () => Response.json(badCustom) })
    assert.equal((await c.get({ enabled: true, url: 'https://example.org/bad.json' })).error?.code, 'invalid_feed')
  }

  // Future announcement start (+5d) with no end never receives an expiry preceding its scheduled start.
  const futureAnnClient = createResetRadarClient({ fetchImpl: async url => {
    if (url.includes('/api/forecast')) return Response.json({
      probabilities: { rounded_24h: 15, rounded_48h: 30 },
      official_signal: { summary: 'Reset in 5d', at: '2026-12-14T12:00:00Z', window_start: '2026-12-19T12:00:00Z' }
    })
    return new Response(null, { status: 404 })
  } })
  const futureAnn = await futureAnnClient.get({ enabled: true })
  assert.ok(Date.parse(futureAnn.remote.active_announcement.expected_window_end) > Date.parse('2026-12-19T12:00:00Z'))
})

test('reset radar cross-checks confirmations, announcements and local observations within their time windows', () => {
  const now = Date.now()
  const at = hours => new Date(now + hours * 3600000).toISOString()
  const result = (remote, hours = []) => buildCrossCheck(remote, hours.map(h => ({ detectedAt: at(h) })), now).verdict
  const confirmed = { event_type: 'confirmed_reset', effective_at: at(-2) }
  const remote = { last_confirmed_reset: confirmed }
  const upcoming = { active_announcement: { expected_window_end: at(1) } }
  assert.equal(result({ ...remote, ...upcoming }, [-1]), 'verified_active')
  assert.equal(result({ status: 'recently_reset' }, [-24]), 'verified_active')
  assert.equal(result(upcoming, [-1]), 'announced_upcoming')
  assert.equal(result({ recent_signals: [confirmed] }), 'announced_unconfirmed')
  assert.equal(result(remote, [-25]), 'announced_unconfirmed')
  assert.equal(result({ last_confirmed_reset: { ...confirmed, effective_at: at(-25) } }, [-1]), 'silent_local_reset')
  assert.equal(result(null, [-72]), 'silent_local_reset')
  // A local drop from 2+ days ago that matches a historical confirmed reset must not masquerade as a silent reset today.
  assert.equal(result({ status: 'elevated', last_confirmed_reset: { event_type: 'confirmed_reset', scope: 'unknown', published_at: at(-56) } }, [-52]), 'monitoring')
  // A 22h-apart same-pool pair that was verified_active stays explained after crossing 24h; mismatched pools or future confirmations never suppress real local drops.
  assert.equal(buildCrossCheck(
    { last_confirmed_reset: { event_type: 'confirmed_reset', scope: 'weekly', effective_at: at(-25) } },
    [{ pool: '7d', detectedAt: at(-3) }], now
  ).verdict, 'monitoring')
  assert.equal(buildCrossCheck(
    { last_confirmed_reset: { event_type: 'confirmed_reset', scope: 'weekly', effective_at: at(-25) } },
    [{ pool: '5h', detectedAt: at(-3) }], now
  ).verdict, 'silent_local_reset')
  assert.equal(result({ last_confirmed_reset: { event_type: 'confirmed_reset', scope: 'all', effective_at: at(2) } }, [-1]), 'silent_local_reset')
  // Expired scoped confirmation must not be widened by a fresh status-only recently_reset flag.
  assert.equal(buildCrossCheck(
    { status: 'recently_reset', generated_at: at(0), last_confirmed_reset: { event_type: 'confirmed_reset', scope: 'weekly', effective_at: at(-25) } },
    [{ pool: '5h', detectedAt: at(-1) }], now
  ).verdict, 'silent_local_reset')
  assert.equal(result({ status: 'recently_reset', generated_at: at(-26) }, [-73, 1]), 'monitoring')
  assert.equal(result({ active_announcement: { expected_window_end: at(-1) } }), 'monitoring')
  assert.equal(result({ status: 'high' }), 'monitoring')
})

test('reset radar verifies only matching pools, even when a different pool reset more recently', () => {
  const now = Date.now()
  const ago = hours => new Date(now - hours * 3600000).toISOString()
  const confirmed = scope => ({ event_type: 'confirmed_reset', scope, published_at: ago(1) })
  for (const [scope, pool, other] of [['weekly', '7d', '5h'], ['5h', '5h', '7d']]) {
    const remote = { status: 'recently_reset', generated_at: ago(1), last_confirmed_reset: confirmed(scope) }
    const match = { pool, detectedAt: ago(2) }
    const newer = { pool: other, detectedAt: ago(1) }
    assert.equal(buildCrossCheck(remote, [newer], now).verdict, 'announced_unconfirmed')
    assert.equal(buildCrossCheck(remote, [newer, { ...match, detectedAt: ago(25) }], now).verdict, 'announced_unconfirmed')
    assert.deepEqual(buildCrossCheck(remote, [newer, match], now), { verdict: 'verified_active', localReset: match })
    for (const broad of ['all', 'unknown', 'plus', 'pro']) {
      assert.equal(buildCrossCheck({ recent_signals: [confirmed(broad)] }, [match], now).verdict, 'verified_active')
    }
  }
})

test('reset radar expires cached status-only confirmations 24 hours after fetching', async t => {
  const start = Date.now()
  let now = start
  t.mock.method(Date, 'now', () => now)
  const remote = { schema_version: 1, status: 'recently_reset' }
  const client = createResetRadarClient({ fetchImpl: async () =>
    now === start ? Response.json(remote) : new Response(null, { status: 503 }) })
  const get = () => client.get({ enabled: true, url: 'https://example.org/feed.json', unexpectedResets: [{ detectedAt: new Date(now).toISOString() }] })
  assert.equal((await get()).verdict, 'verified_active')
  now += 86400000
  assert.equal((await get()).verdict, 'verified_active')
  now++
  const stale = await get()
  assert.equal(stale.stale, true)
  assert.equal(stale.fetchedAt, start)
  assert.equal(stale.verdict, 'silent_local_reset')
  assert.equal(buildCrossCheck({ ...remote, generated_at: new Date(start).toISOString() }, [], now, now).verdict, 'monitoring')

  // HTTP 304 revalidation refreshes fetchedAt without extending a status-only confirmation past 24h from first observation.
  now = start
  const client304 = createResetRadarClient({ fetchImpl: async () =>
    now === start
      ? new Response(JSON.stringify(remote), { status: 200, headers: { ETag: '"v1"' } })
      : new Response(null, { status: 304 }) })
  const get304 = () => client304.get({ enabled: true, url: 'https://example.org/feed.json', unexpectedResets: [{ detectedAt: new Date(now).toISOString() }] })
  assert.equal((await get304()).verdict, 'verified_active')
  now += 12 * 3600000
  assert.equal((await get304()).verdict, 'verified_active')
  now += 12 * 3600000 + 1
  const expired304 = await get304()
  assert.equal(expired304.fetchedAt, now)
  assert.equal(expired304.verdict, 'silent_local_reset')

  // Structurally unchanged HTTP 200 payload with reordered keys also preserves observedAt; inconsistent prob_24h > prob_48h is rejected.
  now = start
  const client200 = createResetRadarClient({ fetchImpl: async () =>
    now === start
      ? Response.json({ schema_version: 1, status: 'recently_reset' })
      : Response.json({ status: 'recently_reset', schema_version: 1 }) })
  const get200 = () => client200.get({ enabled: true, url: 'https://example.org/feed.json', unexpectedResets: [{ detectedAt: new Date(now).toISOString() }] })
  assert.equal((await get200()).verdict, 'verified_active')
  now += 24 * 3600000 + 1
  const expired200 = await get200()
  assert.equal(expired200.fetchedAt, now)
  assert.equal(expired200.verdict, 'silent_local_reset')

  const invalidProbClient = createResetRadarClient({ fetchImpl: async () =>
    Response.json({ schema_version: 1, prediction: { prob_24h: 0.8, prob_48h: 0.3 } }) })
  assert.equal((await invalidProbClient.get({ enabled: true, url: 'https://example.org/feed.json' })).error?.code, 'invalid_feed')
})

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}

test('reset radar HTTP proxy honors disk feed changes and revocation during a scan', async t => {
  const requests = []
  const feed = await listen(t, http.createServer((req, res) => {
    requests.push(req.url)
    res.end(JSON.stringify({ schema_version: 1 }))
  }))
  const writer = createSettingsStore(path.join(tempDir(t), 'settings.json'))
  writer.save({ resetRadarEnabled: true, resetRadarUrl: feed + '/old' })
  const store = createSettingsStore(writer.file)
  let patch
  const scanner = { async scan() { writer.save(patch); return {} } }
  const base = await listen(t, createServer({ demo: false, store, scanner }))
  const get = async () => (await fetch(base + '/api/reset-radar?refresh=1')).json()
  patch = { resetRadarUrl: feed + '/new' }
  assert.equal((await get()).enabled, true)
  patch = { resetRadarEnabled: false }
  assert.equal((await get()).enabled, false)
  assert.deepEqual(requests, ['/new'])
  assert.equal(store.get().resetRadarEnabled, false)
  store.save({ resetRadarEnabled: true })
  fs.writeFileSync(writer.file, '{')
  assert.equal(store.get({ fresh: true }).resetRadarEnabled, false)
  // Saving an unrelated setting after file deletion/corruption must never resurrect cached radar consent.
  store.save({ resetRadarEnabled: true, resetRadarUrl: 'https://example.org/custom.json' })
  fs.rmSync(store.file, { force: true })
  const afterTheme = store.save({ theme: 'light' })
  assert.equal(afterTheme.theme, 'light')
  assert.equal(afterTheme.resetRadarEnabled, false)
  assert.equal(afterTheme.resetRadarUrl, 'https://codex-reset.com')
})

test('reset radar HTTP proxy only reads the configured feed after opt-in, never in demo', async t => {
  const requests = []
  const feed = await listen(t, http.createServer((req, res) => {
    requests.push([req.method, req.url, req.headers['if-none-match']])
    if (req.headers['if-none-match']) return res.writeHead(304).end()
    res.writeHead(200, { ETag: '"test"' }).end(JSON.stringify({ schema_version: 1, status: 'recently_reset' }))
  })) + '/feed'
  for (const demo of [false, true]) {
    requests.length = 0
    const store = createMemorySettingsStore({ resetRadarUrl: feed })
    const base = await listen(t, createServer({ demo, store, scanner: createDemoScanner() }))
    const get = async route => (await fetch(base + '/api/' + route)).json()
    const save = patch => fetch(base + '/api/settings', { method: 'POST', body: JSON.stringify(patch) })
    const overview = await get('overview')
    const off = await get('reset-radar?refresh=1')
    assert.deepEqual(overview.unexpectedResets[0], off.localReset)
    assert.equal(off.verdict, demo ? 'verified_active' : 'silent_local_reset')
    assert.equal(requests.length, 0)
    assert.equal((await save({ resetRadarUrl: 'file:///invalid' })).status, 400)
    assert.equal((await save({ resetRadarEnabled: true })).status, 200)
    assert.equal((await get('reset-radar')).verdict, 'verified_active')
    await get('reset-radar')
    await get('reset-radar?refresh=1')
    await save({ resetRadarEnabled: false })
    assert.equal((await get('reset-radar')).enabled, false)
    assert.deepEqual(requests, demo ? [] : [['GET', '/feed', undefined], ['GET', '/feed', '"test"']])
  }
})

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
  headers['If-None-Match'] = changed.headers.get('etag')
  snapshot.unexpectedResets = []
  const resetChange = await fetch(url, { headers })
  assert.equal(resetChange.status, 200)
  assert.deepEqual((await resetChange.json()).unexpectedResets, [])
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
  // Barrier-synchronized OS processes race on a dead-PID stale lock with single writes each so lost updates cannot be masked.
  storeA.save({ resetRadarEnabled: true, locale: 'zh-CN', theme: 'light' })
  fs.writeFileSync(`${sFile}.lock`, '999999999:dead-token', 'utf8')
  const goFile = path.join(dir, 'barrier.go')
  const patches = [{ resetRadarEnabled: false }, { locale: 'en' }, { theme: 'dark' }]
  const readyFiles = patches.map((_, i) => path.join(dir, `ready-${i}`))
  const workerScript = `const fs = require('node:fs');
    const { createSettingsStore } = require(${JSON.stringify(path.resolve('backend/settings-store.js'))});
    const store = createSettingsStore(${JSON.stringify(sFile)});
    const deadline = Date.now() + 6000;
    fs.writeFileSync(process.argv[2], '1');
    while (!fs.existsSync(process.argv[3])) {
      if (Date.now() > deadline) process.exit(2);
    }
    store.save(JSON.parse(process.argv[1]));`
  const spawned = []
  t.after(() => spawned.forEach(c => { try { c.kill() } catch {} }))
  const children = patches.map((patch, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', workerScript, JSON.stringify(patch), readyFiles[i], goFile], { stdio: 'ignore' })
    spawned.push(child)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`worker exit ${code}`)))
    child.on('error', reject)
  }))
  const waitStart = Date.now()
  while (!readyFiles.every(f => fs.existsSync(f))) {
    if (Date.now() - waitStart > 5000) throw new Error('workers failed to reach barrier')
    await new Promise(r => setTimeout(r, 10))
  }
  fs.writeFileSync(goFile, 'go')
  await Promise.all(children)
  const afterRace = createSettingsStore(sFile).get()
  assert.equal(afterRace.resetRadarEnabled, false)
  assert.equal(afterRace.locale, 'en')
  assert.equal(afterRace.theme, 'dark')
  assert.equal(fs.existsSync(`${sFile}.lock`), false)
  assert.equal(fs.existsSync(`${sFile}.lock.reclaim`), false)
})

test('manual update checker compares semver, revalidates with ETag 304, rejects drafts/untrusted URLs, and stays offline in demo', async t => {
  assert.equal(compareSemver('1.4.0', '1.3.0'), 1)
  assert.equal(compareSemver('v1.3.0', '1.3.0'), 0)
  assert.equal(compareSemver('1.3.0-rc.1', '1.3.0'), -1)
  assert.equal(compareSemver('1.10.0', '1.9.9'), 1)
  assert.equal(compareSemver('not-a-ver', '1.3.0'), null)

  let now = Date.parse('2026-12-14T14:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const calls = []
  let handler = () => new Response(JSON.stringify({
    tag_name: 'v1.4.0',
    name: 'v1.4.0 — Reset Radar',
    html_url: 'https://github.com/linqopsx/codex-usage-monitor/releases/tag/v1.4.0',
    published_at: '2026-12-14T13:00:00Z',
    draft: false,
    prerelease: false,
    assets: [{ browser_download_url: 'https://github.com/linqopsx/codex-usage-monitor/releases/download/v1.4.0/codex-usage-monitor-1.4.0.tgz' }]
  }), { status: 200, headers: { ETag: '"rel-140"' } })

  const checker = createUpdateChecker({
    currentVersion: '1.3.0',
    timeoutMs: 40,
    cooldownMs: 60000,
    fetchImpl: async (url, options) => {
      calls.push({ url, headers: options.headers })
      return handler(url, options)
    }
  })

  const first = await checker.check()
  assert.equal(calls.length, 1)
  assert.ok(calls[0].headers['User-Agent'].startsWith('codex-usage-monitor/1.3.0'))
  assert.equal(first.status, 'update_available')
  assert.equal(first.updateAvailable, true)
  assert.equal(first.latestVersion, '1.4.0')
  assert.equal(first.releaseUrl, 'https://github.com/linqopsx/codex-usage-monitor/releases/tag/v1.4.0')
  assert.equal(first.upgradeCommand, 'npx https://github.com/linqopsx/codex-usage-monitor/releases/download/v1.4.0/codex-usage-monitor-1.4.0.tgz')

  // Cooldown suppresses duplicate rapid clicks.
  const cached = await checker.check()
  assert.equal(calls.length, 1)
  assert.equal(cached.latestVersion, '1.4.0')

  // After cooldown, sends If-None-Match and honors 304 Not Modified cleanly.
  now += 60001
  handler = () => new Response(null, { status: 304 })
  const revalidated = await checker.check()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].headers['If-None-Match'], '"rel-140"')
  assert.equal(revalidated.status, 'update_available')
  assert.equal(revalidated.error, null)

  // Releases without a tarball asset return upgradeCommand: null (never invent an alias URL); untrusted html_url is sanitized.
  now += 60001
  handler = () => Response.json({ tag_name: 'v1.3.0', html_url: 'https://evil.example/phish', draft: false, prerelease: false })
  const upToDate = await checker.check()
  assert.equal(upToDate.status, 'up_to_date')
  assert.equal(upToDate.updateAvailable, false)
  assert.equal(upToDate.upgradeCommand, null)
  assert.equal(upToDate.releaseUrl, RELEASES_PAGE)

  now += 60001
  handler = () => Response.json({ tag_name: 'v2.0.0-beta.1', html_url: RELEASES_PAGE, prerelease: false })
  assert.equal((await checker.check()).error?.code, 'invalid_release')

  // When api.github.com returns 403 rate limit, fallback to public /releases/latest 302 Location resolves the tag cleanly.
  now += 60001
  handler = url => url.includes('api.github.com')
    ? new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
    : new Response(null, { status: 302, headers: { location: 'https://github.com/linqopsx/codex-usage-monitor/releases/tag/v1.5.0' } })
  const viaRedirect = await checker.check()
  assert.equal(viaRedirect.error, null)
  assert.equal(viaRedirect.status, 'update_available')
  assert.equal(viaRedirect.latestVersion, '1.5.0')
  assert.equal(viaRedirect.upgradeCommand, null)

  // When both api.github.com and redirect fail, 403 primary rate limit honors x-ratelimit-reset cooldown.
  now += 60001
  const resetSec = Math.floor((now + 180000) / 1000)
  handler = url => url.includes('api.github.com')
    ? new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec) } })
    : new Response(null, { status: 503 })
  const limited = await checker.check()
  assert.equal(limited.error?.code, 'rate_limited')
  const countAtLimit = calls.length
  now += 60001
  assert.equal((await checker.check()).error?.code, 'rate_limited')
  assert.equal(calls.length, countAtLimit)

  // Demo server endpoint never contacts GitHub and returns demo status cleanly.
  const demoUrl = await listen(t, createServer({ demo: true }))
  const demoRes = await fetch(`${demoUrl}/api/check-update`, { method: 'POST' })
  assert.equal(demoRes.status, 200)
  const demoBody = await demoRes.json()
  assert.equal(demoBody.demo, true)
  assert.equal(demoBody.status, 'demo')
  assert.equal(demoBody.updateAvailable, false)
})

test('multi-model turn attribution, 52-week heatmap, and Share Card SVG 1.1', async t => {
  const dir = tempDir(t)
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
