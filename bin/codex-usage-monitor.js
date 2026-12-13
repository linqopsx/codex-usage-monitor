#!/usr/bin/env node
'use strict'
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { parseArgs } = require('node:util')
const { dashboardUrl, ensureServer, isRunning } = require('./ensure-server')
const { scan } = require('../backend/session-parser')
const { createSettingsStore } = require('../backend/settings-store')
const { summarize, summarizeGuardian } = require('../backend/consumption.mjs')
const { fmtCountdown, fmtCurrency, fmtPercent, fmtSec, fmtTps, getRangeBounds, hitRate } = require('../backend/format.mjs')

const ranges = ['today', 'cycle5h', 'cycle7d', '7d', '14d', '30d', 'all']
const sources = ['all', 'vscode', 'cli', 'exec', 'terminal', 'subagent']
const help = `Codex Usage Monitor · codex-usage-monitor <command>
  ensure  [--port 48731]                  Start if needed; print JSON
  status  [--port 48731] [--json]         Server, quota pace and latest session
  summary [--range ${ranges.join('|')}]
          [--source ${sources.join('|')}] [--json]
                                           Usage totals (default: 7d, all sources)
  open    [--dock-right] [--top-most] [--compact] [--browser] [--port 48731]
                                           Windows: focus or open the app, dock right or pin above other windows
                                           --browser uses the default browser instead
  stop    [--port 48731]                  Shut down the local monitor
  help | --help`

function amounts({ costUsd, savedUsd }, { currency, exchangeRate }) {
  const rate = currency === 'CNY' ? exchangeRate : 1
  return { currency, costUsd, savedUsd, cost: costUsd * rate, saved: savedUsd * rate }
}

async function status(port, settings) {
  const [running, { account, sessions }] = await Promise.all([isRunning(port), scan(settings.pricingOverrides)])
  const s = sessions.find(item => item.isActive) ?? sessions[0]
  const last = s?.turns.at(-1)
  const session = s ? { name: s.name, isActive: s.isActive, updatedAt: s.updatedAt, model: s.model,
    effort: s.reasoningEffort, contextPercent: s.contextBreakdown.usedPercent,
    tps: last.tps, ttftMs: last.ttftMs, ...amounts(s, settings) } : null
  return { url: dashboardUrl(port), port, running, quotaAt: account?.quotaAt ?? null,
    quota: { primary: account?.primary ?? null, secondary: account?.secondary ?? null }, session }
}

function printStatus({ url, running, quota, session: s }, settings) {
  console.log(`${url} · ${running ? 'running' : 'stopped'}`)
  for (const [label, pool] of [['5h', quota.primary], ['每周', quota.secondary]]) {
    console.log(`${label}：` + (pool ? `剩余 ${fmtPercent(pool.remainingPercent)} · ${fmtCountdown(pool.remainingMs)} · ${pool.paceSummary}` : '暂无快照'))
  }
  if (!s) return console.log('暂无会话')
  console.log(`${s.isActive ? '活跃' : '最近'}：${s.name} · ${s.model} · ${s.effort ?? '—'} · 上下文 ${fmtPercent(s.contextPercent)}`)
  console.log(`TPS ${fmtTps(s.tps)} · TTFT ${fmtSec(s.ttftMs)} · 会话预估 ${fmtCurrency(s.costUsd, settings)} · 缓存节省 ${fmtCurrency(s.savedUsd, settings)}`)
}

async function summary({ range = '7d', source = 'all' }, settings) {
  if (!ranges.includes(range) || !sources.includes(source)) throw new Error('Invalid --range or --source. See --help.')
  const data = await scan(settings.pricingOverrides)
  const bounds = getRangeBounds(range, data.account, null, null, data.now)
  if (!bounds) throw new Error(`No current quota snapshot for ${range}`)
  const { total, models, sessions } = summarize(data.sessions, bounds, source, range === 'cycle5h' || range === 'today')
  const topModels = models.sort((a, b) => b.usage.totalTokens - a.usage.totalTokens).slice(0, 5)
    .map(m => ({ model: m.model, turns: m.calls, totalTokens: m.usage.totalTokens, ...amounts(m, settings) }))
  return { range, source, ...bounds, sessions: sessions.length, turns: total.calls, ...total.usage,
    cacheHitPercent: hitRate(total.usage), ...amounts(total, settings), topModels,
    guardian: summarizeGuardian(data.safety.events, bounds) }
}

function printSummary(s, settings) {
  console.log(`${s.range} · ${s.source} · ${s.sessions} 个会话 · ${s.turns} 轮`)
  console.log(`Token：输入 ${s.inputTokens}（缓存 ${s.cachedInputTokens}，命中 ${fmtPercent(s.cacheHitPercent)}）· 输出 ${s.outputTokens} · 总计 ${s.totalTokens}`)
  console.log(`预估费用 ${fmtCurrency(s.costUsd, settings)} · 缓存节省 ${fmtCurrency(s.savedUsd, settings)}`)
  console.log('主要模型：' + (s.topModels.map(m => `${m.model} ${m.totalTokens}`).join(' · ') || '—'))
  console.log(`Guardian（全部来源，单列）：${s.guardian.calls} 次 · ${s.guardian.tokens} Token`)
}

async function stop(port) {
  const url = dashboardUrl(port)
  if (await isRunning(port)) {
    const res = await fetch(url + 'api/shutdown', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000) })
    if (!res.ok || !(await res.json()).ok) throw new Error('Shutdown request failed')
    for (let i = 0; i < 20; i++) {
      await sleep(150)
      if (!await isRunning(port)) return console.log(`Stopped ${url}`)
    }
    throw new Error(`Still running at ${url}`)
  }
  console.log(`Already stopped: ${url}`)
}

async function launch(exe, args) {
  const child = spawn(exe, args, { detached: true, windowsHide: true, stdio: 'ignore' })
  await once(child, 'spawn')
  child.unref()
}

async function openWindows(port, options) {
  const args = ['-NoProfile', '-WindowStyle', 'Hidden', '-File', path.resolve(__dirname, '..', 'Start.ps1'), '-Port', String(port)]
  if (options['dock-right']) args.push('-DockRight')
  if (options.compact) args.push('-Compact')
  if (options['top-most']) args.push('-TopMost')
  if (options.browser) args.push('-Browser')
  const child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] })
  const [code] = await once(child, 'exit')
  if (code !== 0) throw new Error(`Start.ps1 failed on port ${port}`)
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    port: { type: 'string' }, range: { type: 'string' }, source: { type: 'string' }, json: { type: 'boolean' },
    compact: { type: 'boolean' }, browser: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    'dock-right': { type: 'boolean' }, 'top-most': { type: 'boolean' }
  } })
  const [command] = positionals
  if (!command || command === 'help' || values.help) return console.log(help)
  if (positionals.length > 1) throw new Error(help)
  const port = Number(values.port ?? (process.env.USAGE_PORT || 48731))
  if (command === 'stop') return stop(port)
  if (command === 'open' && process.platform === 'win32') return openWindows(port, values)
  if (command === 'ensure' || command === 'open') {
    const result = await ensureServer({ port })
    if (command === 'ensure') console.log(JSON.stringify(result))
    if (!result.ok) throw new Error(`Cannot start monitor on port ${port}`)
    if (command === 'open') await launch(process.platform === 'darwin' ? 'open' : 'xdg-open', [result.url])
    return
  }
  if (command !== 'status' && command !== 'summary') throw new Error(help)
  const settings = createSettingsStore().get()
  const report = command === 'status' ? await status(port, settings) : await summary(values, settings)
  if (values.json) return console.log(JSON.stringify(report))
  if (command === 'status') printStatus(report, settings)
  else printSummary(report, settings)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
