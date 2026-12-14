'use strict'
const { calculateCost, createPricingSnapshot } = require('./pricing')
const { computeQuotaPace } = require('./quota-pace')

function createDemoScanner(anchorNow = Date.now()) {
  async function scan(overrides = {}) {
    const now = anchorNow
    const pricingSnapshot = createPricingSnapshot(overrides, { ignoreConfig: true })
    const iso = ms => new Date(ms).toISOString()
    const day = 86400000

    function makeTurn(turnId, at, model, effort, inT, cacheT, outT, reasonT, durMs, ttftMs, tools) {
      const usage = {
        inputTokens: inT, cachedInputTokens: cacheT, cacheWriteInputTokens: 0,
        outputTokens: outT, reasoningOutputTokens: reasonT, totalTokens: inT + outT
      }
      const { usd, savedUsd, tier } = calculateCost(model, usage, pricingSnapshot)
      const tps = durMs >= 500 && outT > 0 ? outT * 1000 / durMs : null
      const step = { timestamp: iso(at - 1000), turnId, responseId: `demo-${turnId}`, model, usage, costUsd: usd, savedUsd, tier }
      const turn = {
        turnId, model, reasoningEffort: effort, updatedAt: iso(at), startedAt: iso(at - durMs),
        completedAt: iso(at), durationMs: durMs, ttftMs, toolCalls: tools,
        usage, costUsd: usd, savedUsd, tps, speedStatus: tps ? 'ok' : 'short', toolCallCount: tools.length
      }
      return { turn, step }
    }

    function buildSession({ id, name, cwd, project, source, accountTag, plan, contextWindow, turnSpecs, isActive = false }) {
      const turns = [], steps = [], models = new Map()
      const total = { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0 }
      let totalCostUsd = 0, totalSavedUsd = 0, toolCallCount = 0
      for (const spec of turnSpecs) {
        const { turn, step } = makeTurn(...spec)
        turns.push(turn)
        steps.push(step)
        for (const k of Object.keys(total)) total[k] += turn.usage[k]
        totalCostUsd += turn.costUsd
        totalSavedUsd += turn.savedUsd
        toolCallCount += turn.toolCallCount
        if (!models.has(turn.model)) models.set(turn.model, { model: turn.model, usage: { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0 }, calls: 0, costUsd: 0, savedUsd: 0 })
        const m = models.get(turn.model)
        m.calls++
        for (const k of Object.keys(m.usage)) m.usage[k] += turn.usage[k]
        m.costUsd += turn.costUsd
        m.savedUsd += turn.savedUsd
      }
      const speeds = turns.filter(t => t.tps != null)
      const latencies = turns.filter(t => t.ttftMs != null)
      const avg = (arr, k) => arr.length ? arr.reduce((a, b) => a + b[k], 0) / arr.length : null
      const last = turns.at(-1)
      const lastIn = last.usage.inputTokens
      const segTool = Math.round(lastIn * 0.24), segReason = Math.round(lastIn * 0.14),
        segUser = Math.round(lastIn * 0.08), segAsst = Math.round(lastIn * 0.12),
        segSys = Math.max(0, lastIn - segTool - segReason - segUser - segAsst)
      const pct = n => lastIn ? Math.round(n * 1000 / lastIn) / 10 : 0
      return {
        id, name, unnamed: false, fallbackKind: source === 'exec' ? 'cli' : 'session',
        cwd, project, source, accountTag, originator: source === 'vscode' ? 'codex_desktop' : 'codex_cli',
        cliVersion: '0.28.0', model: last.model, reasoningEffort: last.reasoningEffort,
        updatedAt: last.updatedAt, contextWindow, lastInputTokens: lastIn,
        contextBreakdown: {
          total: lastIn, capacity: contextWindow,
          usedPercent: Math.round(lastIn * 1000 / contextWindow) / 10,
          freeTokens: Math.max(0, contextWindow - lastIn),
          segments: [
            { key: 'userInput', label: '用户输入', tokens: segUser, percent: pct(segUser) },
            { key: 'assistant', label: '助手回复', tokens: segAsst, percent: pct(segAsst) },
            { key: 'reasoning', label: '推理', tokens: segReason, percent: pct(segReason) },
            { key: 'toolResults', label: '工具调用与结果', tokens: segTool, percent: pct(segTool) },
            { key: 'systemAndOther', label: '系统及其他', tokens: segSys, percent: pct(segSys) }
          ]
        },
        usage: { ...total, cacheHitPercent: total.inputTokens ? Math.round(total.cachedInputTokens * 1000 / total.inputTokens) / 10 : 0 },
        turns, steps, models: [...models.values()],
        totalCostUsd, totalSavedUsd, costUsd: totalCostUsd, savedUsd: totalSavedUsd,
        toolCallCount, avgTtftMs: avg(latencies, 'ttftMs'), avgTps: avg(speeds, 'tps'), validSpeedTurns: speeds.length,
        isActive, quotaAt: iso(now - 15000), plan, limits: null
      }
    }

    const sessions = [
      buildSession({
        id: 'demo-main', name: 'Implement byte-offset log parser & activity heatmap',
        cwd: '/workspace/codex-usage-monitor', project: 'codex-usage-monitor',
        source: 'vscode', accountTag: 'pro-a1b2', plan: 'pro', contextWindow: 400000, isActive: true,
        turnSpecs: [
          ['m1', now - 2600_000, 'gpt-5.4', 'high', 48000, 36000, 2400, 820, 18500, 780, ['read_file', 'grep_search']],
          ['m2', now - 2000_000, 'gpt-5.4', 'high', 76000, 62000, 3150, 1080, 23200, 740, ['edit_file', 'run_command']],
          ['m3', now - 1400_000, 'gpt-5.4', 'high', 108000, 91000, 2980, 950, 21100, 690, ['read_file', 'edit_file']],
          ['m4', now - 820_000, 'gpt-5.4', 'high', 138000, 121000, 3720, 1240, 25900, 730, ['edit_file', 'run_command']],
          ['m5', now - 240_000, 'gpt-5.4', 'high', 168500, 151200, 4050, 1380, 27400, 680, ['edit_file', 'run_command', 'read_file']]
        ]
      }),
      buildSession({
        id: 'demo-hocus', name: 'Fix read-only sync status handling in Yjs provider',
        cwd: '/workspace/hocuspocus', project: 'hocuspocus',
        source: 'cli', accountTag: 'pro-a1b2', plan: 'pro', contextWindow: 272000,
        turnSpecs: [
          ['h1', now - 6 * 3600_000, 'gpt-5.4-mini', 'medium', 52000, 40000, 2100, 620, 13200, 610, ['read_file', 'edit_file']],
          ['h2', now - 5 * 3600_000, 'gpt-5.4-mini', 'medium', 84000, 71000, 2850, 880, 16800, 580, ['edit_file', 'run_command']]
        ]
      }),
      buildSession({
        id: 'demo-orbit', name: 'Optimize virtualized log table & dark theme tokens',
        cwd: '/workspace/lec-orbit', project: 'lec-orbit',
        source: 'vscode', accountTag: 'pro-a1b2', plan: 'pro', contextWindow: 400000,
        turnSpecs: [
          ['o1', now - 1 * day - 4 * 3600_000, 'gpt-5.4', 'high', 96000, 78000, 3400, 1100, 24500, 810, ['read_file', 'edit_file']],
          ['o2', now - 1 * day - 3 * 3600_000, 'gpt-5.4', 'high', 142000, 124000, 4120, 1450, 28600, 770, ['edit_file', 'run_command']]
        ]
      }),
      buildSession({
        id: 'demo-mcp', name: 'Audit MCP tool call prototype lookup edge cases',
        cwd: '/workspace/typescript-sdk', project: 'typescript-sdk',
        source: 'exec', accountTag: 'plus-9f0e', plan: 'plus', contextWindow: 272000,
        turnSpecs: [
          ['t1', now - 2 * day - 2 * 3600_000, 'gpt-5.3-codex', 'medium', 68000, 54000, 2600, 790, 17400, 650, ['grep_search', 'edit_file']],
          ['t2', now - 2 * day - 1 * 3600_000, 'gpt-5.3-codex', 'medium', 112000, 96000, 3250, 990, 21200, 640, ['run_command']]
        ]
      })
    ]

    // Deterministic historical sessions across the past 65 days for rich Usage Trend & 52-week Heatmap visuals.
    const projects = [
      ['/workspace/codex-usage-monitor', 'codex-usage-monitor', 'gpt-5.4', 'vscode'],
      ['/workspace/lec-orbit', 'lec-orbit', 'gpt-5.4', 'vscode'],
      ['/workspace/hocuspocus', 'hocuspocus', 'gpt-5.4-mini', 'cli'],
      ['/workspace/typescript-sdk', 'typescript-sdk', 'gpt-5.3-codex', 'exec']
    ]
    for (let d = 3; d <= 65; d++) {
      if ((d * 7 + 3) % 5 === 0) continue // natural rest days
      const [cwd, project, model, source] = projects[d % projects.length]
      const scale = 1 + ((d * 13) % 4) * 0.55
      const inT = Math.round(54000 * scale), cacheT = Math.round(inT * 0.81), outT = Math.round(2400 * scale)
      const at = now - d * day - (d % 8) * 3600_000
      sessions.push(buildSession({
        id: `demo-hist-${d}`, name: `Maintenance & tests (${project})`,
        cwd, project, source, accountTag: d % 4 === 0 ? 'plus-9f0e' : 'pro-a1b2',
        plan: d % 4 === 0 ? 'plus' : 'pro', contextWindow: 272000,
        turnSpecs: [[`hist-${d}`, at, model, 'medium', inT, cacheT, outT, Math.round(outT * 0.3), 18000, 720, ['edit_file', 'run_command']]]
      }))
    }

    const proAccount = {
      accountTag: 'pro-a1b2', plan: 'pro', quotaAt: iso(now - 15000),
      credits: { hasCredits: true, unlimited: false, balance: null },
      primary: computeQuotaPace({ label: '5 小时', usedPercent: 31.4, windowMinutes: 300, resetsAt: Math.floor((now + 112 * 60000) / 1000) }, now),
      secondary: computeQuotaPace({ label: '每周', usedPercent: 42.8, windowMinutes: 10080, resetsAt: Math.floor((now + 4.2 * day) / 1000) }, now)
    }
    const plusAccount = {
      accountTag: 'plus-9f0e', plan: 'plus', quotaAt: iso(now - 1800_000),
      credits: { hasCredits: false, unlimited: false, balance: null },
      primary: computeQuotaPace({ label: '5 小时', usedPercent: 84.5, windowMinutes: 300, resetsAt: Math.floor((now + 48 * 60000) / 1000) }, now),
      secondary: computeQuotaPace({ label: '每周', usedPercent: 61.2, windowMinutes: 10080, resetsAt: Math.floor((now + 2.8 * day) / 1000) }, now)
    }

    const guardianEvents = [0, 1, 2, 4, 6].map(d => {
      const gUsage = { inputTokens: 18400, cachedInputTokens: 14200, outputTokens: 620, totalTokens: 19020 }
      return { at: iso(now - d * day - 120_000), model: 'codex-auto-review', tokens: gUsage.totalTokens,
        costUsd: calculateCost('codex-auto-review', gUsage, pricingSnapshot).usd, sessionId: 'demo-main' }
    })
    const safety = {
      totalCalls: guardianEvents.length,
      inputTokens: guardianEvents.length * 18400,
      cachedInputTokens: guardianEvents.length * 14200,
      cacheWriteInputTokens: 0,
      outputTokens: guardianEvents.length * 620,
      reasoningOutputTokens: 0,
      totalTokens: guardianEvents.length * 19020,
      estCostUsd: guardianEvents.reduce((n, e) => n + e.costUsd, 0),
      events: guardianEvents
    }

    return {
      now, codexHome: '[Demo Mode · Synthetic Fixtures]', pricingFingerprint: pricingSnapshot.fingerprint, scanMs: 2.4, skipped: 0,
      totalFiles: sessions.length, parsedFiles: 0, incrementalFiles: 0,
      unexpectedResets: [{ id: 'demo-weekly-reset', accountTag: proAccount.accountTag, pool: '7d',
        detectedAt: iso(now - 3 * 3600000), fromUsedPercent: 91.6, toUsedPercent: 2.1, dropPercent: 89.5,
        scheduledResetsAt: Math.floor((now + 1.8 * day) / 1000) }],
      sessions, safety, account: proAccount, accounts: [proAccount, plusAccount]
    }
  }

  return { scan, clearCache() {} }
}

module.exports = { createDemoScanner }
