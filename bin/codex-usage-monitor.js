#!/usr/bin/env node
'use strict'
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { parseArgs } = require('node:util')
const { dashboardUrl, ensureServer, isRunning } = require('./ensure-server')
const { scan } = require('../backend/session-parser')
const { createDemoScanner } = require('../backend/demo-fixture')
const { createSettingsStore } = require('../backend/settings-store')
const { createServer } = require('../server')
const { summarize, summarizeGuardian } = require('../backend/consumption.mjs')
const { fmtCountdown, fmtCurrency, fmtPercent, fmtSec, fmtTokens, fmtTps, getRangeBounds, hitRate } = require('../backend/format.mjs')

const ranges = ['today', 'cycle5h', 'cycle7d', '7d', '14d', '30d', 'all']
const sources = ['all', 'vscode', 'cli', 'exec', 'terminal', 'subagent']
const help = `Codex Usage Monitor · codex-usage-monitor [command] [options]
  (default)   [--port 48731] [--demo] [--browser]
                                           Start monitor if needed and open dashboard
  start       [--port 48731] [--demo]      Run local monitor server in the foreground
  ensure      [--port 48731] [--demo]      Start if needed; print JSON status
  status      [--port 48731] [--demo] [--json] [--lang en|zh-CN]
                                           Server, quota pace and latest session
  statusline  [--demo] [--plain] [--json] [--lang en|zh-CN]
                                           Single-line compact status for tmux / Starship / CLI
  summary     [--range ${ranges.join('|')}]
              [--source ${sources.join('|')}] [--demo] [--json] [--lang en|zh-CN]
                                           Usage totals (default: 7d, all sources)
  open        [--dock-right] [--top-most] [--compact] [--browser] [--demo] [--port 48731]
                                           Windows: focus or open the app, dock right or pin above other windows
                                           --browser uses the default browser instead
  stop        [--port 48731]               Shut down the local monitor
  help | --help`

function resolveCliLang(flag, settings) {
  if (flag === 'en' || flag === 'zh-CN') return flag
  if (settings?.locale === 'en' || settings?.locale === 'zh-CN') return settings.locale
  const env = process.env.LC_ALL || process.env.LANG || ''
  return /^zh/i.test(env) ? 'zh-CN' : 'en'
}

function makePalette(plain) {
  const enabled = !plain && !process.env.NO_COLOR && process.stdout.isTTY
  const wrap = (code, s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s))
  return {
    bold: s => wrap('1', s),
    dim: s => wrap('2', s),
    green: s => wrap('32', s),
    yellow: s => wrap('33', s),
    red: s => wrap('31', s),
    cyan: s => wrap('36', s)
  }
}

function bar(percent, width = 12, colorFn = s => s) {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0
  const filled = Math.round(clamped / 100 * width)
  return colorFn('█'.repeat(filled)) + '░'.repeat(Math.max(0, width - filled))
}

function countdownEn(ms) {
  if (!Number.isFinite(ms)) return 'reset unknown'
  if (ms <= 0) return 'awaiting reset'
  const minutes = Math.ceil(ms / 60000)
  const parts = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    .map((v, i) => v ? v + ['d', 'h', 'm'][i] : '').filter(Boolean).join(' ')
  return `resets in ${parts}`
}

function amounts({ costUsd, savedUsd }, { currency, exchangeRate }) {
  const rate = currency === 'CNY' ? exchangeRate : 1
  return { currency, costUsd, savedUsd, cost: costUsd * rate, saved: savedUsd * rate }
}

async function runScan(settings, demo) {
  return demo ? createDemoScanner().scan(settings.pricingOverrides) : scan(settings.pricingOverrides)
}

async function status(port, settings, demo) {
  const [running, { account, sessions }] = await Promise.all([isRunning(port), runScan(settings, demo)])
  const s = sessions.find(item => item.isActive) ?? sessions[0]
  const last = s?.turns.at(-1)
  const session = s ? { name: s.name, isActive: s.isActive, updatedAt: s.updatedAt, model: s.model,
    effort: s.reasoningEffort, contextPercent: s.contextBreakdown.usedPercent,
    tps: last.tps, ttftMs: last.ttftMs, ...amounts(s, settings) } : null
  return { url: dashboardUrl(port), port, running, quotaAt: account?.quotaAt ?? null,
    quota: { primary: account?.primary ?? null, secondary: account?.secondary ?? null }, session }
}

function printStatus({ url, running, quota, session: s }, settings, lang, plain) {
  const c = makePalette(plain)
  const isEn = lang !== 'zh-CN'
  const state = running ? c.green(isEn ? 'running' : '运行中') : c.dim(isEn ? 'stopped' : '已停止')
  console.log(`${c.bold('Codex Usage Monitor')}  ${c.cyan(url)}  [${state}]`)
  const tone = st => st === 'overpace' || st === 'depleted' ? c.red : st === 'tight' ? c.yellow : c.green
  for (const [label, pool] of [[isEn ? '5h    ' : '5h  ', quota.primary], [isEn ? 'Weekly' : '每周', quota.secondary]]) {
    if (!pool) {
      console.log(`  ${label}  ${c.dim(isEn ? 'no quota snapshot' : '暂无快照')}`)
      continue
    }
    const col = tone(pool.status)
    const rem = fmtPercent(pool.remainingPercent)
    const cd = isEn ? countdownEn(pool.remainingMs) : fmtCountdown(pool.remainingMs)
    const extra = isEn
      ? (pool.projectedEndUsed != null ? `est. ~${pool.projectedEndUsed}% by reset` : pool.status)
      : pool.paceSummary
    console.log(`  ${label}  ${bar(pool.remainingPercent, 12, col)} ${col(rem.padStart(5))}  ${c.dim(cd)}  ${c.dim('· ' + extra)}`)
  }
  if (!s) return console.log(c.dim(isEn ? '  No Codex sessions found.' : '  暂无会话'))
  const tag = s.isActive ? c.green(isEn ? 'Active' : '活跃') : c.dim(isEn ? 'Latest' : '最近')
  console.log(`  ${tag}  ${c.bold(s.name)}  ${c.dim(`${s.model} (${s.effort ?? '—'}) · ctx ${fmtPercent(s.contextPercent)}`)}`)
  console.log(`  ${isEn ? 'Perf  ' : '性能  '}  TPS ${c.green(fmtTps(s.tps))} · TTFT ${fmtSec(s.ttftMs)} · ${isEn ? 'Cost' : '预估'} ${c.bold(fmtCurrency(s.costUsd, settings))} (${isEn ? 'saved' : '省'} ${fmtCurrency(s.savedUsd, settings)})`)
}

function printStatusline({ quota, session: s }, settings, lang, plain) {
  const c = makePalette(plain)
  const isEn = lang !== 'zh-CN'
  const tone = pool => !pool ? c.dim : (pool.status === 'overpace' || pool.status === 'depleted' ? c.red : pool.status === 'tight' ? c.yellow : c.green)
  const p5 = quota.primary ? tone(quota.primary)(fmtPercent(quota.primary.remainingPercent)) : c.dim('—')
  const p7 = quota.secondary ? tone(quota.secondary)(fmtPercent(quota.secondary.remainingPercent)) : c.dim('—')
  const parts = [`Codex 5h ${p5}`, `7d ${p7}`]
  if (s) {
    if (s.tps != null) parts.push(`${c.cyan(fmtTps(s.tps))} tok/s`)
    parts.push(`${isEn ? 'ctx' : '上下文'} ${fmtPercent(s.contextPercent)}`)
    parts.push(c.bold(fmtCurrency(s.costUsd, settings)))
  }
  console.log(parts.join(' · '))
}

async function summary({ range = '7d', source = 'all' }, settings, demo) {
  if (!ranges.includes(range) || !sources.includes(source)) throw new Error('Invalid --range or --source. See --help.')
  const data = await runScan(settings, demo)
  const bounds = getRangeBounds(range, data.account, null, null, data.now)
  if (!bounds) throw new Error(`No current quota snapshot for ${range}`)
  const { total, models, sessions } = summarize(data.sessions, bounds, source, range === 'cycle5h' || range === 'today')
  const topModels = models.sort((a, b) => b.usage.totalTokens - a.usage.totalTokens).slice(0, 5)
    .map(m => ({ model: m.model, turns: m.calls, totalTokens: m.usage.totalTokens, ...amounts(m, settings) }))
  return { range, source, ...bounds, sessions: sessions.length, turns: total.calls, ...total.usage,
    cacheHitPercent: hitRate(total.usage), ...amounts(total, settings), topModels,
    guardian: summarizeGuardian(data.safety.events, bounds) }
}

function printSummary(s, settings, lang, plain) {
  const c = makePalette(plain)
  const isEn = lang !== 'zh-CN'
  console.log(`${c.bold('Codex Usage Summary')}  ${c.cyan(`${s.range} · ${s.source}`)}  ${c.dim(isEn ? `${s.sessions} sessions · ${s.turns} turns` : `${s.sessions} 个会话 · ${s.turns} 轮`)}`)
  console.log(`  ${isEn ? 'Tokens  ' : 'Token   '}  ${c.bold(fmtTokens(s.totalTokens))}  ${c.dim(isEn
    ? `(in ${fmtTokens(s.inputTokens)} · cached ${fmtTokens(s.cachedInputTokens)} [${fmtPercent(s.cacheHitPercent)}] · out ${fmtTokens(s.outputTokens)})`
    : `(输入 ${fmtTokens(s.inputTokens)} · 缓存 ${fmtTokens(s.cachedInputTokens)} [${fmtPercent(s.cacheHitPercent)}] · 输出 ${fmtTokens(s.outputTokens)})`)}`)
  console.log(`  ${isEn ? 'Est Cost' : '预估费用'}  ${c.bold(fmtCurrency(s.costUsd, settings))}  ${c.green(isEn ? `cache saved ${fmtCurrency(s.savedUsd, settings)}` : `缓存节省 ${fmtCurrency(s.savedUsd, settings)}`)}`)
  if (s.topModels.length) {
    console.log(`  ${c.dim(isEn ? 'Top Models:' : '主要模型:')}`)
    for (const m of s.topModels) {
      console.log(`    ${m.model.padEnd(20)} ${fmtTokens(m.totalTokens).padStart(8)} tok  ${String(m.turns).padStart(4)} ${isEn ? 'turns' : '轮'}  ${fmtCurrency(m.costUsd, settings).padStart(8)}`)
    }
  }
  console.log(`  ${c.dim(`Guardian (${isEn ? 'all sources, isolated' : '全部来源，单列'}): ${s.guardian.calls} ${isEn ? 'calls' : '次'} · ${fmtTokens(s.guardian.tokens)} tok`)}`)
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
  const env = { ...process.env }
  if (options.demo) env.CODEX_USAGE_MONITOR_DEMO = '1'
  const child = spawn('powershell.exe', args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] })
  const [code] = await once(child, 'exit')
  if (code !== 0) throw new Error(`Start.ps1 failed on port ${port}`)
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    port: { type: 'string' }, range: { type: 'string' }, source: { type: 'string' }, lang: { type: 'string' },
    json: { type: 'boolean' }, plain: { type: 'boolean' }, 'no-color': { type: 'boolean' },
    demo: { type: 'boolean' }, compact: { type: 'boolean' }, browser: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, 'dock-right': { type: 'boolean' }, 'top-most': { type: 'boolean' }
  } })
  const rawCommand = positionals[0]
  if (rawCommand === 'help' || values.help) return console.log(help)
  if (positionals.length > 1) throw new Error(help)
  const command = rawCommand || 'open'
  const port = Number(values.port ?? (process.env.USAGE_PORT || 48731))
  const demo = Boolean(values.demo || process.env.CODEX_USAGE_MONITOR_DEMO === '1')
  const plain = Boolean(values.plain || values['no-color'])

  if (command === 'stop') return stop(port)
  if (command === 'start') {
    const server = createServer({ demo })
    server.listen(port, '127.0.0.1', () => {
      console.log(`Codex Usage Monitor${demo ? ' [DEMO]' : ''} listening on ${dashboardUrl(port)}`)
    })
    return
  }
  if (command === 'open' && process.platform === 'win32' && !demo) return openWindows(port, values)
  if (command === 'ensure' || command === 'open') {
    const result = await ensureServer({ port, demo })
    if (command === 'ensure') console.log(JSON.stringify(result))
    if (!result.ok) throw new Error(`Cannot start monitor on port ${port}`)
    if (command === 'open') {
      const target = demo ? `${result.url}?lang=en` : result.url
      if (process.platform === 'win32') await launch('cmd.exe', ['/d', '/c', 'start', '', target])
      else await launch(process.platform === 'darwin' ? 'open' : 'xdg-open', [target])
      console.log(`Opened ${target}${demo ? ' (demo mode)' : ''}`)
    }
    return
  }
  if (!['status', 'statusline', 'summary'].includes(command)) throw new Error(help)
  const settings = createSettingsStore().get()
  const lang = resolveCliLang(values.lang, settings)
  const report = command === 'summary' ? await summary(values, settings, demo) : await status(port, settings, demo)
  if (values.json) return console.log(JSON.stringify(report))
  if (command === 'statusline') printStatusline(report, settings, lang, plain)
  else if (command === 'status') printStatus(report, settings, lang, plain)
  else printSummary(report, settings, lang, plain)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
