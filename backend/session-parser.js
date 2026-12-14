'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { createInterface } = require('node:readline')
const { calculateCost, createPricingSnapshot } = require('./pricing')
const { computeQuotaPace } = require('./quota-pace')

const defaultCodexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
const text = value => typeof value === 'string' && value ? value : null
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0
const metric = n => Number.isFinite(n) && n >= 0 ? n : null
const round = n => Math.round(n * 10) / 10
const newest = (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)

function timestamp(value) {
  const ms = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : Date.parse(text(value))
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null
}

async function readRecords(file, visit) {
  const input = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 256 * 1024 })
  const lines = createInterface({ input, crlfDelay: Infinity })
  for await (const line of lines) {
    let record
    try { record = JSON.parse(line) } catch { continue } // may be mid-append
    if (record && typeof record === 'object') visit(record)
  }
}

// True streaming byte-offset reader: processes chunk-by-chunk using only a bounded
// partial-line carry buffer (no full-file Buffer.concat) and holds back incomplete
// trailing JSON lines so the next scan resumes right before them.
async function readAppendedRecords(file, startOffset, visit) {
  let carry = Buffer.alloc(0)
  let consumed = startOffset
  const stream = fs.createReadStream(file, { start: startOffset, highWaterMark: 256 * 1024 })
  for await (const chunk of stream) {
    const buf = carry.length ? Buffer.concat([carry, chunk], carry.length + chunk.length) : chunk
    let pos = 0
    while (pos < buf.length) {
      const nl = buf.indexOf(0x0a, pos)
      if (nl === -1) break
      const sliceEnd = nl > pos && buf[nl - 1] === 0x0d ? nl - 1 : nl
      const raw = buf.toString('utf8', pos, sliceEnd)
      if (raw.trim()) {
        try {
          const record = JSON.parse(raw)
          if (record && typeof record === 'object') visit(record)
        } catch { /* skip corrupt complete line */ }
      }
      consumed += nl - pos + 1
      pos = nl + 1
    }
    carry = pos < buf.length ? Buffer.from(buf.subarray(pos)) : Buffer.alloc(0)
  }
  if (carry.length) {
    const sliceEnd = carry[carry.length - 1] === 0x0d ? carry.length - 1 : carry.length
    const raw = carry.toString('utf8', 0, sliceEnd)
    if (!raw.trim()) {
      consumed += carry.length
    } else {
      try {
        const record = JSON.parse(raw)
        if (record && typeof record === 'object') visit(record)
        consumed += carry.length
      } catch {
        // Hold consumed offset at previous newline boundary until append finishes.
      }
    }
  }
  return consumed
}

// Sample up to 64 bytes right before `offset` to verify append-only continuity
// (detects truncate-then-grow or in-place rewrite before reusing cached parser state).
function tailSignature(file, offset) {
  if (offset <= 0) return ''
  const len = Math.min(64, offset)
  const buf = Buffer.allocUnsafe(len)
  const fd = fs.openSync(file, 'r')
  try {
    const n = fs.readSync(fd, buf, 0, len, offset - len)
    return buf.subarray(0, n).toString('base64')
  } finally {
    fs.closeSync(fd)
  }
}

function usage(raw = {}) {
  const inputTokens = count(raw.input_tokens ?? raw.inputTokens)
  const outputTokens = count(raw.output_tokens ?? raw.outputTokens)
  return {
    inputTokens, cachedInputTokens: count(raw.cached_input_tokens ?? raw.cachedInputTokens),
    cacheWriteInputTokens: count(raw.cache_write_input_tokens ?? raw.cacheWriteInputTokens),
    outputTokens, reasoningOutputTokens: count(raw.reasoning_output_tokens ?? raw.reasoningOutputTokens),
    totalTokens: count(raw.total_tokens ?? raw.totalTokens) || inputTokens + outputTokens
  }
}
const fields = Object.keys(usage())
function addUsage(target, delta) {
  for (const key of fields) target[key] += delta[key]
}
function withHitRate(u) {
  return { ...u, cacheHitPercent: u.inputTokens ? round(u.cachedInputTokens * 100 / u.inputTokens) : 0 }
}

const labels = { userInput: '用户输入', assistant: '助手回复', reasoning: '推理', toolResults: '工具调用与结果', systemAndOther: '系统及其他' }
function breakdown(chars, total, capacity) {
  const sum = Object.values(chars).reduce((n, x) => n + x, 0)
  const scale = total / Math.max(total * 4, sum, 1)
  // Round cumulative boundaries so the integer segments add up exactly.
  let seen = 0, allocated = 0
  const segments = Object.entries(labels).map(([key, label]) => {
    seen += chars[key] || 0
    const end = key === 'systemAndOther' ? total : Math.round(seen * scale)
    const tokens = end - allocated
    allocated = end
    return { key, label, tokens, percent: total ? round(tokens * 100 / total) : 0 }
  })
  return { total, capacity, usedPercent: capacity ? round(total * 100 / capacity) : null,
    freeTokens: capacity ? Math.max(0, capacity - total) : null, segments }
}

function length(value) {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce((n, item) => n + (text(item?.text ?? item)?.length || 0), 0)
  return text(value?.text)?.length || 0
}

function sourceOf(source, originator) {
  if (source?.subagent || source === 'subagent') return 'subagent'
  if (['vscode', 'exec', 'cli'].includes(source)) return source
  if (/exec/i.test(originator)) return 'exec'
  return /vscode|desktop/i.test(originator) ? 'vscode' : 'cli'
}

function quotaSnapshot(raw, at) {
  function pool(value, label) {
    const usedPercent = metric(value?.used_percent ?? value?.usedPercent)
    if (usedPercent == null) return null
    return { label, usedPercent, windowMinutes: metric(value.window_minutes ?? value.windowMinutes),
      resetsAt: metric(value.resets_at ?? value.resetsAt) }
  }
  const primary = pool(raw?.primary, '5 小时'), secondary = pool(raw?.secondary, '每周')
  if (!primary && !secondary) return null
  const c = raw.credits
  const credits = c ? { hasCredits: Boolean(c.has_credits ?? c.hasCredits), unlimited: Boolean(c.unlimited),
    balance: text(c.balance) ?? metric(c.balance) } : null
  return { primary, secondary, plan: text(raw.plan_type), credits, quotaAt: at }
}

function titleFromPrompt(content) {
  const raw = Array.isArray(content) ? content.map(part => text(part?.text ?? part)).join(' ') : text(content)
  const prompt = raw?.trim()
  if (!prompt || /^(?:<environment_context>|# AGENTS\.md|<permissions|<INSTRUCTIONS>|<user_instructions>|<system|<turn_aborted>|AGENTS\.md instructions)/i.test(prompt)) return null
  const cleaned = prompt.replace(/\*\*|__|`/g, '').replace(/^[ \t]*(?:#{1,6}|[->])\s+/gm, '')
    .replace(/\s+/g, ' ').trim()
  const chars = Array.from(cleaned)
  return chars.length > 36 ? chars.slice(0, 36).join('') + '…' : cleaned || null
}

function createFileParser(initialMtimeMs) {
  const meta = { id: null, source: 'cli', accountTag: null, cwd: null, originator: null, cliVersion: null }
  const turns = new Map(), guardianEvents = [], responseIds = new Set(), active = new Set()
  let current, quota, promptTitle, capacity = null, chars = {}, latest = new Date(initialMtimeMs).toISOString()
  let previous = usage(), model = 'unknown', effort = null, compacted = false

  function turn(id, at) {
    const turnId = text(id) || current?.turnId || `legacy-${turns.size + 1}`
    if (!turns.has(turnId)) turns.set(turnId, { turnId, model, reasoningEffort: effort, updatedAt: at,
      startedAt: null, completedAt: null, durationMs: null, ttftMs: null, toolCalls: [], exact: [], legacy: [] })
    return turns.get(turnId)
  }

  function response(p, at) {
    let key, size
    if (p.type === 'message' && ['assistant', 'user'].includes(p.role)) {
      if (p.role === 'user') promptTitle ??= titleFromPrompt(p.content ?? p.message)
      key = p.role === 'user' ? 'userInput' : 'assistant'
      size = length(p.content)
    } else if (p.type === 'reasoning') {
      key = 'reasoning'
      size = length(p.content) || length(p.summary) || length(p.encrypted_content) * .75
    } else if (['function_call', 'custom_tool_call', 'function_call_output', 'custom_tool_call_output'].includes(p.type)) {
      key = 'toolResults'
      size = length(p.arguments ?? p.input ?? p.output) + length(p.name)
      if (p.type.endsWith('_call') && text(p.name)) {
        const target = turn(p.turn_id, at)
        current ??= target
        target.toolCalls.push(p.name)
      }
    } else return
    chars[key] = (chars[key] || 0) + size
  }

  function tokenCount(p, at) {
    const snapshot = quotaSnapshot(p.rate_limits, at)
    if (snapshot && (!quota || at >= quota.quotaAt)) quota = snapshot
    const info = p.info
    if (!info) return
    capacity = count(info.model_context_window) || capacity
    const total = info.total_token_usage && usage(info.total_token_usage)
    const last = info.last_token_usage && usage(info.last_token_usage)
    let delta = last
    if (total) {
      if (total.totalTokens >= previous.totalTokens) {
        delta = usage()
        for (const key of fields) delta[key] = Math.max(0, total[key] - previous[key])
      } else delta = last || total
      previous = total
    }
    if (!delta?.totalTokens) return // quota-only repeats of the last request
    if (compacted && !current?.startedAt && !current?.exact.length && total && last && total.totalTokens > last.totalTokens) return
    const target = turn(p.turn_id, at)
    current ??= target
    target.legacy.push({ timestamp: at, model: target.model, usage: delta, input: last?.inputTokens ?? delta.inputTokens })
    target.updatedAt = at
  }

  function visit(record) {
    const p = record.payload
    if (record.type === 'compacted') { chars = {}; compacted = true; return }
    if (!p || typeof p !== 'object') return
    const at = timestamp(record.timestamp) || timestamp(p.timestamp) || latest
    latest = at
    if (record.type === 'session_meta') {
      meta.id = text(p.id) || text(p.session_id)
      meta.cwd = text(p.cwd)
      meta.originator = text(p.originator)
      meta.cliVersion = text(p.cli_version)
      meta.source = sourceOf(p.source, meta.originator)
      if (text(p.creator_account_id)) meta.accountTag = createHash('sha256').update(p.creator_account_id).digest('hex').slice(0, 8)
      capacity = count(p.context_window) || count(p.context_window?.model_context_window) || capacity
      model = text(p.model) || model
    } else if (record.type === 'turn_context') {
      model = text(p.model) || model
      effort = text(p.effort) || effort
      meta.cwd = text(p.cwd) || meta.cwd
      capacity = count(p.model_context_window) || capacity
      current = turn(p.turn_id, at)
      current.model = model
      current.reasoningEffort = effort
    } else if (record.type === 'response_item') response(p, at)
    else if (record.type === 'token_usage_record' && p.usage) {
      const responseId = text(p.response_id)
      if (responseId && responseIds.has(responseId)) return
      if (responseId) responseIds.add(responseId)
      const target = turn(p.turn_id, at)
      current ??= target
      const stepModel = text(p.model) || target.model
      target.model = stepModel
      target.updatedAt = at
      const threadUsage = p.thread_token_usage ?? p.thread_usage
      const turnUsage = p.turn_token_usage ?? p.turn_usage
      const step = { timestamp: at, turnId: target.turnId, responseId, model: stepModel, usage: usage(p.usage),
        turnUsage: turnUsage ? usage(turnUsage) : null, threadUsage: threadUsage ? usage(threadUsage) : null }
      target.exact.push(step)
      if (step.threadUsage) previous = step.threadUsage
    } else if (record.type === 'event_msg') {
      switch (p.type) {
        case 'user_message':
          promptTitle ??= titleFromPrompt(p.message ?? p.content)
          break
        case 'task_started':
          compacted = false
          current = turn(text(p.turn_id) || `legacy-${turns.size + 1}`, at)
          current.startedAt = timestamp(p.started_at) || at
          capacity = count(p.model_context_window) || capacity
          active.add(current.turnId)
          break
        case 'task_complete':
        case 'turn_aborted': {
          const target = turn(p.turn_id, at)
          active.delete(target.turnId)
          target.startedAt ??= timestamp(p.started_at)
          target.updatedAt = at
          if (p.type === 'task_complete') {
            target.completedAt = timestamp(p.completed_at) || at
            target.durationMs = metric(p.duration_ms)
            target.ttftMs = metric(p.time_to_first_token_ms)
          }
          break
        }
        case 'token_count': tokenCount(p, at); break
        case 'raw_response_completed':
          if (p.guardian) guardianEvents.push({ timestamp: at, responseId: text(p.response_id),
            model: text(p.guardian.model) || 'codex-auto-review',
            usage: usage(p.token_usage ?? p.guardian.usage ?? p.guardian.token_usage ?? p.usage ?? {}) })
          break
      }
    }
  }

  function snapshot(mtimeMs) {
    const records = []
    for (const { exact, legacy, ...details } of turns.values()) {
      const requests = exact.length ? exact : legacy
      if (requests.length) records.push({ details: { ...details, toolCalls: [...details.toolCalls] }, requests: [...requests], exact: !!exact.length })
    }
    const last = records.at(-1)?.requests.at(-1)
    const lastInputTokens = last?.input ?? last?.usage.inputTokens ?? 0
    const base = meta.cwd ? path.win32.basename(meta.cwd) : null
    const project = base || meta.cwd || null
    const updatedAt = records.at(-1)?.details.updatedAt ?? (latest || new Date(mtimeMs).toISOString())
    return {
      meta: { ...meta, project, model: last?.model ?? model, reasoningEffort: effort,
        updatedAt, contextWindow: capacity, lastInputTokens,
        contextBreakdown: breakdown(chars, lastInputTokens, capacity) },
      promptTitle, unfinished: active.size > 0, records, quota, guardianEvents: [...guardianEvents]
    }
  }

  return { visit, snapshot }
}

function summarize(parsed, pricingSnapshot) {
  const models = new Map(), turns = [], steps = [], requests = []
  const total = usage()
  let totalCostUsd = 0, totalSavedUsd = 0, toolCallCount = 0
  for (const { details, requests: items, exact } of parsed.records) {
    const u = usage()
    const turnModels = new Map()
    let costUsd = 0, savedUsd = 0
    for (const item of items) {
      const { usd, savedUsd: saved, tier } = calculateCost(item.model, item.usage, pricingSnapshot)
      const entry = { ...item, costUsd: usd, savedUsd: saved, tier }
      if (exact) steps.push(entry)
      requests.push(entry)
      if (!models.has(item.model)) models.set(item.model, { model: item.model, usage: usage(), calls: 0, costUsd: 0, savedUsd: 0 })
      const m = models.get(item.model)
      m.calls++
      addUsage(m.usage, item.usage)
      m.costUsd += usd
      m.savedUsd += saved
      if (!turnModels.has(item.model)) turnModels.set(item.model, { model: item.model, calls: 0, usage: usage(), costUsd: 0, savedUsd: 0 })
      const tm = turnModels.get(item.model)
      tm.calls++
      addUsage(tm.usage, item.usage)
      tm.costUsd += usd
      tm.savedUsd += saved
      addUsage(u, item.usage)
      costUsd += usd
      savedUsd += saved
    }
    addUsage(total, u)
    totalCostUsd += costUsd
    totalSavedUsd += savedUsd
    toolCallCount += details.toolCalls.length
    const { durationMs } = details
    const speedStatus = durationMs == null ? 'incomplete' : !u.outputTokens ? 'no_output' : durationMs < 500 ? 'short' : 'ok'
    const tps = speedStatus === 'ok' ? u.outputTokens * 1000 / durationMs : null
    const modelBreakdown = turnModels.size > 1 ? [...turnModels.values()] : undefined
    turns.push({ ...details, usage: u, costUsd, savedUsd, tps, speedStatus, toolCallCount: details.toolCalls.length,
      ...(modelBreakdown ? { modelBreakdown } : {}) })
  }
  const speeds = turns.filter(t => t.tps != null), latencies = turns.filter(t => t.ttftMs != null)
  const average = (items, key) => items.length ? items.reduce((n, t) => n + t[key], 0) / items.length : null
  const guardianEvents = parsed.guardianEvents.map(event => ({ ...event,
    costUsd: calculateCost(event.model, event.usage, pricingSnapshot).usd }))
  const session = { ...parsed.meta, usage: withHitRate(total), turns, steps, models: [...models.values()],
    totalCostUsd, totalSavedUsd, costUsd: totalCostUsd, savedUsd: totalSavedUsd, toolCallCount,
    avgTtftMs: average(latencies, 'ttftMs'), avgTps: average(speeds, 'tps'), validSpeedTurns: speeds.length }
  return { session, requests, guardianEvents }
}

function aggregateSafety(reviews) {
  const events = [], seen = new Set(), totals = usage()
  let estCostUsd = 0
  for (const { sessionId, event } of reviews) {
    if (event.responseId && seen.has(event.responseId)) continue
    if (event.responseId) seen.add(event.responseId)
    addUsage(totals, event.usage)
    estCostUsd += event.costUsd
    events.push({ at: event.timestamp, model: event.model, tokens: event.usage.totalTokens, costUsd: event.costUsd, sessionId })
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { totalCalls: events.length, ...totals, estCostUsd, events }
}

const COLD_FILE_AGE_MS = 10 * 60 * 1000

function createScanner(explicitHome) {
  const cache = new Map()
  let index, pending, cachedHome
  function resolveHome() {
    const current = explicitHome || defaultCodexHome()
    if (cachedHome && cachedHome !== current) clearCache()
    cachedHome = current
    return current
  }
  function clearCache() { cache.clear(); index = null }

  async function readIndex(home) {
    const file = path.join(home, 'session_index.jsonl')
    const stat = fs.statSync(file, { throwIfNoEntry: false })
    if (!stat) return new Map()
    if (index?.mtimeMs === stat.mtimeMs && index.size === stat.size) return index.names
    const names = new Map()
    await readRecords(file, row => {
      const id = text(row.id) || text(row.session_id)
      if (id && text(row.thread_name)) names.set(id, row.thread_name)
    })
    index = { mtimeMs: stat.mtimeMs, size: stat.size, names }
    return names
  }

  async function scanFiles(overrides) {
    const start = performance.now()
    const home = resolveHome()
    const pricingSnapshot = createPricingSnapshot(overrides)
    const priceKey = pricingSnapshot.fingerprint
    const names = await readIndex(home).catch(() => new Map())
    const files = new Set(), byId = new Map()
    const nowWall = Date.now()
    let skipped = 0, parsedFiles = 0, incrementalFiles = 0
    for (const root of ['sessions', 'archived_sessions']) {
      const cwd = path.join(home, root)
      if (!fs.existsSync(cwd)) continue
      for (const name of fs.globSync('**/*.jsonl', { cwd })) files.add(path.join(cwd, name))
    }
    for (const file of cache.keys()) if (!files.has(file)) cache.delete(file)
    for (const file of files) {
      let entry = cache.get(file)
      try {
        // Use bigint stat so 64-bit Windows NTFS File Reference Numbers never lose precision.
        const stat = fs.statSync(file, { bigint: true })
        const size = Number(stat.size)
        const mtimeMs = Number(stat.mtimeMs)
        const ino = stat.ino
        const unchanged = entry && mtimeMs === entry.mtimeMs && size === entry.size && ino === entry.ino
        if (!unchanged) {
          const canAppend = Boolean(
            entry && entry.parser && ino === entry.ino && size > entry.size &&
            tailSignature(file, entry.offset) === entry.sig
          )
          if (canAppend) {
            const nextOffset = await readAppendedRecords(file, entry.offset, entry.parser.visit)
            entry.offset = nextOffset
            entry.sig = tailSignature(file, nextOffset)
            entry.mtimeMs = mtimeMs
            entry.size = size
            entry.parsed = entry.parser.snapshot(mtimeMs)
            entry.priceKey = null
            parsedFiles++
            incrementalFiles++
          } else {
            const parser = createFileParser(mtimeMs)
            const offset = await readAppendedRecords(file, 0, parser.visit)
            const cold = nowWall - mtimeMs > COLD_FILE_AGE_MS
            entry = {
              mtimeMs, size, ino, offset,
              sig: cold ? '' : tailSignature(file, offset),
              parser: cold ? null : parser,
              parsed: parser.snapshot(mtimeMs),
              priceKey: null, summary: null
            }
            cache.set(file, entry)
            parsedFiles++
          }
        } else if (entry.parser && nowWall - mtimeMs > COLD_FILE_AGE_MS) {
          // Release parser memory once a session goes cold.
          entry.parser = null
          entry.sig = ''
        }
      } catch (error) {
        if (!error.code) throw error
        skipped++
        continue
      }
      const { id } = entry.parsed.meta
      if (!id) { skipped++; continue }
      if (entry.priceKey !== priceKey) {
        entry.summary = summarize(entry.parsed, pricingSnapshot)
        entry.priceKey = priceKey
      }
      if (!byId.has(id) || byId.get(id).mtimeMs < entry.mtimeMs) byId.set(id, entry)
    }
    const now = Date.now(), sessions = [], reviews = [], accounts = new Map()
    for (const [id, { parsed, summary, mtimeMs }] of byId) {
      const { session, guardianEvents, requests } = summary
      const { accountTag, model, source } = session
      const { quota } = parsed
      const prior = accounts.get(accountTag)
      if (!prior || (quota && (!prior.quotaAt || prior.quotaAt < quota.quotaAt))) {
        accounts.set(accountTag, { accountTag, ...quota, primary: computeQuotaPace(quota?.primary, now),
          secondary: computeQuotaPace(quota?.secondary, now) })
      }
      for (const event of guardianEvents) reviews.push({ sessionId: id, event })
      const name = names.get(id)
      if (model === 'codex-auto-review' || name === 'Guardian review') {
        for (const event of requests) reviews.push({ sessionId: id, event })
      } else if (session.turns.length) {
        const fallbackKind = source === 'exec' ? 'cli' : source === 'subagent' ? 'subagent' : 'session'
        const unnamed = !name && !parsed.promptTitle
        const fallbackLabel = fallbackKind === 'cli' ? '命令行' : fallbackKind === 'subagent' ? '子代理' : '会话'
        sessions.push({ ...session, name: name || parsed.promptTitle || `${fallbackLabel} ${id.slice(-8)}`,
          unnamed, fallbackKind,
          isActive: now - mtimeMs < (parsed.unfinished ? 180000 : 45000),
          quotaAt: quota?.quotaAt ?? null, plan: quota?.plan ?? null,
          limits: quota ? { primary: quota.primary, secondary: quota.secondary, credits: quota.credits } : null })
      }
    }
    sessions.sort(newest)
    const list = [...accounts.values()].sort((a, b) => (Date.parse(b.quotaAt) || 0) - (Date.parse(a.quotaAt) || 0))
    const safety = aggregateSafety(reviews)
    return { now, codexHome: home, pricingFingerprint: priceKey, scanMs: round(performance.now() - start), skipped, totalFiles: files.size,
      parsedFiles, incrementalFiles, sessions, safety, account: list[0]?.quotaAt ? list[0] : null,
      accounts: list.filter(a => a.accountTag && a.quotaAt) }
  }

  // Share concurrent refreshes; serialize rescans and price changes behind a running scan.
  function scan(overrides = {}, force = false) {
    const key = createPricingSnapshot(overrides).fingerprint
    if (pending) {
      if (!force && pending.key === key) return pending.promise
      return pending.promise.then(() => scan(overrides, force))
    }
    if (force) clearCache()
    const promise = scanFiles(overrides).finally(() => { pending = null })
    pending = { key, promise }
    return promise
  }
  return { scan, clearCache }
}

module.exports = { createScanner, ...createScanner() }
