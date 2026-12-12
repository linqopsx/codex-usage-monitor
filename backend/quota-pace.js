'use strict'
const round = n => Math.round(n * 10) / 10
const remaining = used => Math.max(0, round(100 - used))

function duration(ms) {
  const minutes = Math.ceil(ms / 60000)
  if (minutes < 1) return '不到 1 分钟'
  return [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    .map((n, i) => n ? n + ['天', '小时', '分钟'][i] : '').join('')
}

function computeQuotaPace(pool, nowMs = Date.now()) {
  if (!pool) return null
  const { usedPercent, windowMinutes, resetsAt } = pool
  const resetsAtMs = Number.isFinite(resetsAt) ? resetsAt * 1000 : null
  const remainingMs = resetsAtMs == null ? null : resetsAtMs - nowMs
  const durationMs = windowMinutes * 60000
  const elapsedMs = remainingMs != null && Number.isFinite(durationMs) && durationMs > 0
    ? Math.max(0, Math.min(durationMs, durationMs - remainingMs)) : null
  const elapsedPercent = elapsedMs == null ? null : round(100 * elapsedMs / durationMs)
  const valid = Number.isFinite(usedPercent) && usedPercent >= 0
  const result = { ...pool, remainingPercent: valid ? remaining(usedPercent) : null, resetsAtMs,
    remainingMs, elapsedPercent, projectedEndUsed: null, projectedEndRemaining: null,
    depleteInMs: null, earlyByMs: null, status: 'unknown', paceSummary: '暂无有效的额度周期数据' }
  const summary = (status, paceSummary) => ({ ...result, status, paceSummary })
  if (remainingMs != null && remainingMs <= 0) return summary('expired', '已到重置时间，等待新用量快照')
  if (!valid) return result
  if (usedPercent >= 99.5) return summary('depleted', '额度已耗尽，等待重置')
  if (elapsedMs == null) return result
  const prefix = `周期已过 ${elapsedPercent}%`
  if (elapsedPercent < 3 && usedPercent < 3) {
    return summary('early', `${prefix}（当前已用 ${round(usedPercent)}%）· 样本积累中`)
  }
  if (!elapsedMs) return result
  const rate = usedPercent / elapsedMs
  const projected = round(rate * durationMs)
  result.projectedEndUsed = projected
  result.projectedEndRemaining = remaining(projected)
  const burn = `${prefix}（已用 ${round(usedPercent)}%）· 按当前速率`
  if (projected > 100) {
    result.depleteInMs = Math.max(0, (100 - usedPercent) / rate)
    result.earlyByMs = Math.max(0, remainingMs - result.depleteInMs)
    return summary('overpace', `${burn}约 ${duration(result.depleteInMs)} 后耗尽（早于重置 ${duration(result.earlyByMs)}）`)
  }
  return summary(projected >= 82 || usedPercent >= 85 ? 'tight' : 'safe', `${burn}预计周期末消耗 ~${projected}%`)
}

module.exports = { computeQuotaPace }
