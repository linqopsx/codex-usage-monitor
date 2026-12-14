import { fmtDate, fmtTime } from './format.mjs'

export function isLowQuota(pool, threshold) {
  return threshold > 0 && pool?.status !== 'expired' && pool?.remainingPercent != null && pool.remainingPercent <= threshold
}

// Guardian reviews are deduplicated by the scanner and independent of the conversation source.
export function summarizeGuardian(events, { from, to }) {
  const total = { calls: 0, tokens: 0, costUsd: 0 }
  for (const event of events) {
    const at = Date.parse(event.at)
    if (!(from <= at && at <= to)) continue
    total.calls++
    total.tokens += event.tokens
    total.costUsd += event.costUsd
  }
  return total
}

function totals() {
  return { calls: 0, toolCalls: 0, costUsd: 0, savedUsd: 0,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, totalTokens: 0 } }
}

function add(group, turn) {
  group.calls++
  group.toolCalls += turn.toolCallCount || 0
  group.costUsd += turn.costUsd
  group.savedUsd += turn.savedUsd
  for (const key of Object.keys(group.usage)) group.usage[key] += turn.usage[key]
}

function bucket(map, key, props) {
  if (!map.has(key)) map.set(key, { ...totals(), ...props })
  return map.get(key)
}

export function summarize(sessions, { from, to }, source, hourly) {
  const total = totals(), models = new Map(), projects = new Map(), series = new Map(), rows = []
  for (const s of sessions) {
    if (source === 'terminal' ? !['exec', 'cli'].includes(s.source) : source !== 'all' && source !== s.source) continue
    const row = { ...totals(), id: s.id, name: s.name, project: s.project }
    const unknownProject = !s.cwd && !s.project
    const key = s.cwd || s.project || '__unknown__'
    for (const t of s.turns) {
      const at = Date.parse(t.updatedAt)
      if (!(from <= at && at <= to)) continue
      add(total, t)
      add(row, t)
      if (Array.isArray(t.modelBreakdown) && t.modelBreakdown.length) {
        for (const slice of t.modelBreakdown) {
          // One slice per model per turn, even when that model handled several API requests.
          add(bucket(models, slice.model, { model: slice.model }), slice)
        }
      } else {
        add(bucket(models, t.model, { model: t.model }), t)
      }
      add(bucket(projects, key, { id: key, name: s.project || s.cwd || '', unknownProject, count: 0 }), t)
      const date = new Date(at)
      const time = hourly ? date.setMinutes(0, 0, 0) : date.setHours(0, 0, 0, 0)
      add(bucket(series, time, { time }), t)
    }
    if (row.calls) {
      projects.get(key).count++
      rows.push(row)
    }
  }
  // Include idle periods on short timelines without materializing years of empty dates.
  if (series.size && to - from <= 366 * 86400000) {
    const cursor = new Date(from)
    if (hourly) cursor.setMinutes(0, 0, 0)
    else cursor.setHours(0, 0, 0, 0)
    while (+cursor <= to) {
      bucket(series, +cursor, { time: +cursor })
      if (hourly) cursor.setTime(+cursor + 3600000)
      else cursor.setDate(cursor.getDate() + 1)
    }
  }
  const trend = [...series.values()].sort((a, b) => a.time - b.time).map(item => ({ ...item,
    label: hourly ? fmtTime(item.time).slice(0, 5) : fmtDate(item.time).slice(to - from > 365 * 86400000 ? 0 : 5) }))
  return { total, models: [...models.values()], projects: [...projects.values()], sessions: rows, trend }
}

// Local calendar weeks start on Monday. Keep dow in Date.getDay() convention.
export function buildHeatmap(sessions, now = Date.now(), weeks = 13, source = 'all') {
  const end = new Date(now)
  end.setHours(0, 0, 0, 0)
  const endDow = (end.getDay() + 6) % 7
  const totalDays = (weeks - 1) * 7 + endDow + 1
  const start = new Date(end)
  start.setDate(end.getDate() - (totalDays - 1))

  const byDate = new Map()
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const key = fmtDate(d)
    byDate.set(key, { date: key, dow: d.getDay(), tokens: 0, costUsd: 0, calls: 0, sessions: new Set() })
  }

  for (const s of sessions) {
    if (source === 'terminal' ? !['exec', 'cli'].includes(s.source) : source !== 'all' && source !== s.source) continue
    for (const t of s.turns) {
      const key = fmtDate(t.updatedAt)
      const cell = byDate.get(key)
      if (!cell) continue
      cell.tokens += t.usage.totalTokens
      cell.costUsd += t.costUsd
      cell.calls++
      cell.sessions.add(s.id)
    }
  }

  const days = [...byDate.values()].map(c => ({
    date: c.date, dow: c.dow, tokens: c.tokens, costUsd: c.costUsd, calls: c.calls, sessionCount: c.sessions.size
  }))
  const active = days.filter(d => d.tokens > 0).map(d => d.tokens).sort((a, b) => a - b)
  const q = p => active.length ? active[Math.min(active.length - 1, Math.floor(active.length * p))] : 0
  const t1 = q(0.25), t2 = q(0.55), t3 = q(0.82)
  let streak = 0, activeDays = 0, peak = null
  for (const d of days) {
    if (d.tokens > 0) {
      activeDays++
      if (!peak || d.tokens > peak.tokens) peak = d
    }
    d.level = d.tokens <= 0 ? 0 : d.tokens <= t1 ? 1 : d.tokens <= t2 ? 2 : d.tokens <= t3 ? 3 : 4
  }
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].tokens > 0) streak++
    else if (i < days.length - 1) break
  }
  return { days, weeks, activeDays, streak, peak }
}
