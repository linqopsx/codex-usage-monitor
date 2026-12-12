import { fmtDate, fmtTime } from './format.mjs'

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
  group.toolCalls += turn.toolCallCount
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
    const path = s.cwd || s.project || '未知项目'
    for (const t of s.turns) {
      const at = Date.parse(t.updatedAt)
      if (!(from <= at && at <= to)) continue
      add(total, t)
      add(row, t)
      add(bucket(models, t.model, { model: t.model }), t)
      add(bucket(projects, path, { id: path, name: s.project || path, count: 0 }), t)
      const date = new Date(at)
      const time = hourly ? date.setMinutes(0, 0, 0) : date.setHours(0, 0, 0, 0)
      add(bucket(series, time, { time }), t)
    }
    if (row.calls) {
      projects.get(path).count++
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
