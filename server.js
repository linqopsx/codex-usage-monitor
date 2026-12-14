'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createHash } = require('node:crypto')
const { version: appVersion } = require('./package.json')
const { createScanner } = require('./backend/session-parser')
const { getPricingCatalog, getPricingFingerprint } = require('./backend/pricing')
const { createSettingsStore, createMemorySettingsStore } = require('./backend/settings-store')
const { createDemoScanner } = require('./backend/demo-fixture')
const { createResetRadarClient, createDemoResetRadar } = require('./backend/reset-radar')
const { validRadarUrl } = require('./backend/reset-radar-url')
const { createUpdateChecker, RELEASES_PAGE } = require('./backend/update-checker')

const host = '127.0.0.1'
const assets = new Map([
  ['/favicon.ico', ['assets/logo.svg', 'image/svg+xml']],
  ['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/app.css', ['app.css', 'text/css']]
])
const setupPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Codex Usage Monitor · Build Required</title>
<style>
  :root { color-scheme: light dark; font: 16px/1.6 system-ui,sans-serif }
  body { max-width: 34rem; margin: 12vh auto; padding: 0 1.25rem }
  h1 { font-size: 1.5rem } code { display: block; padding: 1rem; border-radius: .75rem; background: #3b96ff20 }
  .zh { opacity: .72; font-size: .92rem }
</style>
<img src="/favicon.ico" width="48" height="48" alt="">
<h1>Codex Usage Monitor</h1><p>Local server is running. Build the dashboard bundle from the source directory:</p>
<code>pnpm install && pnpm run build</code>
<p>Once built, <a href="/">reload the dashboard</a>.</p>
<p class="zh">本地服务已启动，请先在源码目录运行上方构建命令，完成后刷新页面。</p></html>`

function json(res, value, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }).end(body)
}

async function readSettings(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65536) return null
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* invalid JSON */ }
  return null
}

function overview(result, settings, { includeRows = false, demo = false } = {}) {
  const sessions = result.sessions.map(({ steps, turns, ...s }) => ({ ...s,
    turns: turns.map(({ toolCalls, ...turn }) => turn) }))
  const payload = { ...result, sessions, demo, version: appVersion, uptimeSec: Math.floor(process.uptime()), settings,
    pricingCatalog: getPricingCatalog(settings.pricingOverrides, { ignoreConfig: demo }) }
  if (includeRows) {
    // Retain compact rows only for legacy /data clients.
    payload.rows = sessions.map(s => ({ id: s.id, name: s.name, at: s.updatedAt, model: s.model,
      source: s.source, cap: s.contextWindow, input: s.lastInputTokens, usage: s.usage,
      limits: s.limits, plan: s.plan, quotaAt: s.quotaAt,
      turns: s.turns.map(t => ({ at: t.updatedAt, model: t.model, u: t.usage, ms: t.durationMs, ttft: t.ttftMs })) }))
  }
  return payload
}

// Hash all observable session, account, pricing, and settings state to prevent false 304s.
function computeOverviewEtag(result, settings, demo) {
  const h = createHash('sha1')
  h.update(demo ? 'demo|' : 'live|')
  h.update(JSON.stringify(result.unexpectedResets ?? []))
  h.update(`${result.totalFiles}|${result.sessions.length}|${result.safety.totalCalls}|${result.safety.totalTokens}|`)
  h.update(`${result.pricingFingerprint || getPricingFingerprint(settings.pricingOverrides, { ignoreConfig: demo })}|`)
  h.update(`${Math.floor(result.now / 15000)}|${JSON.stringify(settings)}|`)
  for (const s of result.sessions) {
    h.update(`${s.id}:${s.name}:${s.updatedAt}:${s.turns.length}:${s.usage.totalTokens}:${s.costUsd}:${s.isActive ? 1 : 0}:${s.avgTps ?? ''};`)
  }
  // Untagged snapshots appear only in account. Ignore ticking countdowns but
  // invalidate on a changed window or a transition to expired.
  const poolKey = p => p && [p.usedPercent, p.resetsAt, p.windowMinutes, p.status]
  for (const a of [result.account, ...result.accounts]) {
    if (a) h.update(JSON.stringify([a.accountTag, a.plan, a.quotaAt, a.credits, poolKey(a.primary), poolKey(a.secondary)]))
  }
  return 'W/"' + h.digest('base64url').slice(0, 20) + '"'
}

const columns = ['sessionId', 'name', 'project', 'source', 'turnId', 'updatedAt', 'model', 'inputTokens',
  'cachedInputTokens', 'cacheWriteInputTokens', 'outputTokens', 'reasoningOutputTokens', 'totalTokens',
  'costUsd', 'savedUsd', 'durationMs', 'ttftMs', 'tps', 'toolCallCount']

function csvCell(value) {
  if (typeof value === 'number') return String(value)
  let cell = String(value ?? '')
  if (/^\s*[=+@-]/.test(cell)) cell = "'" + cell
  return `"${cell.replaceAll('"', '""')}"`
}

function exportUsage(res, result, params) {
  const format = params.get('format') ?? 'csv', source = params.get('source') ?? 'all'
  const bounded = params.has('from') || params.has('to')
  const range = params.get('range') ?? (bounded ? 'custom' : '7d')
  if (!['csv', 'json'].includes(format) || !/^(all|custom|[1-9]\d{0,3}d)$/.test(range) ||
      !['all', 'vscode', 'exec', 'subagent', 'cli', 'terminal'].includes(source)) return json(res, { error: 'Invalid export options' }, 400)
  function bound(name, fallback) {
    const raw = params.get(name)
    if (raw === null) return fallback
    return /^\d+$/.test(raw) && Number(raw) <= 8640000000000000 ? Number(raw) : NaN
  }
  const since = bound('from', range.endsWith('d') ? result.now - parseInt(range, 10) * 86400000 : -Infinity)
  const until = bound('to', Infinity)
  if (!(since <= until) || (range === 'custom' && !bounded)) return json(res, { error: 'Invalid export interval' }, 400)
  const rows = []
  for (const s of result.sessions) {
    if (source === 'terminal' ? !['cli', 'exec'].includes(s.source) : source !== 'all' && source !== s.source) continue
    for (const t of s.turns) {
      const at = Date.parse(t.updatedAt)
      if (!(since <= at && at <= until)) continue
      rows.push({ sessionId: s.id, name: s.name, project: s.project, source: s.source, turnId: t.turnId,
        updatedAt: t.updatedAt, model: t.model, ...t.usage, costUsd: t.costUsd, savedUsd: t.savedUsd,
        durationMs: t.durationMs, ttftMs: t.ttftMs, tps: t.tps, toolCallCount: t.toolCallCount })
    }
  }
  res.setHeader('Content-Disposition', `attachment; filename="codex-usage-${range}.${format}"`)
  if (format === 'json') return json(res, rows)
  const lines = [columns.join(','), ...rows.map(row => columns.map(key => csvCell(row[key])).join(','))]
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' }).end(lines.join('\r\n') + '\r\n')
}

function createServer({ demo = process.env.CODEX_USAGE_MONITOR_DEMO === '1',
  scanner = demo ? createDemoScanner() : createScanner(),
  store = demo ? createMemorySettingsStore({ currency: 'USD', locale: 'en' }) : createSettingsStore() } = {}) {
  const mode = demo ? 'demo' : 'live'
  const radar = createResetRadarClient()
  const updater = createUpdateChecker()
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-DNS-Prefetch-Control', 'off')
    const { headers, method } = req
    const port = req.socket.localPort
    if (![`${host}:${port}`, `localhost:${port}`].includes(headers.host)) return res.writeHead(403).end()
    const origin = `http://${headers.host}`
    let url
    try { url = new URL(req.url, origin) } catch { return res.writeHead(400).end() }
    const route = url.pathname
    if (route.startsWith('/api/') || route === '/data') {
      const site = headers['sec-fetch-site']
      if ((site && site !== 'same-origin' && site !== 'none') || (headers.origin && headers.origin !== origin)) {
        return res.writeHead(403).end()
      }
    }
    try {
      if (method === 'POST') {
        if (route === '/api/shutdown') {
          json(res, { ok: true })
          setTimeout(() => {
            server.close()
            server.closeIdleConnections?.()
          }, 150)
          return
        }
        if (route === '/api/settings') {
          const patch = await readSettings(req)
          if (!patch) return json(res, { error: 'Expected a settings object up to 64 KiB' }, 400)
          if ('resetRadarUrl' in patch && !validRadarUrl(patch.resetRadarUrl)) {
            return json(res, { error: 'Invalid radar feed URL' }, 400)
          }
          const before = store.get()
          const saved = store.save(patch)
          if (!saved.resetRadarEnabled || saved.resetRadarUrl !== before.resetRadarUrl) radar.clear()
          return json(res, saved)
        }
        if (route === '/api/rescan') {
          const { sessions, safety, account, accounts, ...stats } = await scanner.scan(store.get().pricingOverrides, true)
          return json(res, { ...stats, sessionCount: sessions.length, safetyCalls: safety.totalCalls })
        }
        if (route === '/api/check-update') {
          if (demo) {
            return json(res, {
              demo: true, currentVersion: appVersion, latestVersion: null, updateAvailable: false,
              status: 'demo', releaseUrl: RELEASES_PAGE, upgradeCommand: null, checkedAt: Date.now(), error: null
            })
          }
          return json(res, await updater.check())
        }
      }
      if (method !== 'GET') return res.writeHead(405).end()
      if (route === '/health') {
        return res.writeHead(200, { 'Content-Type': 'text/plain', 'X-Monitor-Mode': mode }).end('usage-monitor')
      }
      if (route === '/' && !fs.existsSync(path.join(__dirname, 'app.js'))) {
        return res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' }).end(setupPage)
      }
      const settings = store.get()
      if (route === '/manifest.webmanifest') {
        const bg = settings.theme === 'dark' ? '#0b0c0e' : '#ffffff'
        return res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' }).end(JSON.stringify({
          name: 'Codex Usage Monitor', short_name: 'Usage Monitor', start_url: '/', display: 'standalone',
          theme_color: bg, background_color: bg
        }))
      }
      if (assets.has(route)) {
        const [file, type] = assets.get(route)
        let body = await fs.promises.readFile(path.join(__dirname, file))
        if (route === '/') {
          const themeAttr = settings.theme === 'system' ? 'data-theme="system"' : `data-theme="${settings.theme === 'dark' ? 'dark' : 'light'}"`
          const color = settings.theme === 'dark' ? '#0b0c0e' : '#ffffff'
          body = body.toString('utf8')
            .replace(/data-theme="(?:dark|light|system)"/, themeAttr)
            .replace(/(<meta name="theme-color" content=")[^"]*(">)/, `$1${color}$2`)
        }
        return res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(body)
      }
      if (route === '/api/settings') return json(res, settings)
      if (route === '/api/reset-radar') {
        const { now, unexpectedResets } = await scanner.scan(settings.pricingOverrides)
        if (demo) return json(res, createDemoResetRadar(now, unexpectedResets))
        // Consent or the feed may have changed while scanning.
        const { resetRadarEnabled, resetRadarUrl } = store.get({ fresh: true })
        return json(res, await radar.get({ enabled: resetRadarEnabled, url: resetRadarUrl,
          refresh: url.searchParams.get('refresh') === '1', unexpectedResets }))
      }
      if (route === '/api/overview') {
        const result = await scanner.scan(settings.pricingOverrides)
        const etag = computeOverviewEtag(result, settings, demo)
        if (headers['if-none-match'] === etag) {
          return res.writeHead(304, { ETag: etag }).end()
        }
        return json(res, overview(result, settings, { includeRows: false, demo }), 200, { ETag: etag })
      }
      if (route === '/data') {
        return json(res, overview(await scanner.scan(settings.pricingOverrides), settings, { includeRows: true, demo }))
      }
      if (route === '/api/export') return exportUsage(res, await scanner.scan(settings.pricingOverrides), url.searchParams)
      if (route.startsWith('/api/session/')) {
        const id = decodeURIComponent(route.slice('/api/session/'.length))
        const result = await scanner.scan(settings.pricingOverrides)
        const session = result.sessions.find(s => s.id === id)
        if (session) return json(res, session)
      }
      return json(res, { error: 'Not found' }, 404)
    } catch (error) {
      if (error instanceof URIError) return res.writeHead(400).end()
      console.error(error)
      return json(res, { error: 'Internal server error' }, 500)
    }
  })
  server.on('close', () => {
    radar.clear()
    updater.clear()
  })
  return server
}

if (require.main === module) {
  const demo = process.argv.includes('--demo') || process.env.CODEX_USAGE_MONITOR_DEMO === '1'
  const port = Number(process.env.USAGE_PORT || (demo ? 48732 : 48731))
  createServer({ demo }).listen(port, host)
}
module.exports = { createServer }
