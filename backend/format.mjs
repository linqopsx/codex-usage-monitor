// Shared by the dashboard and the standalone plugin CLI.
const dash = '—'
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const pad = n => String(n).padStart(2, '0')

export const fmtTokens = n => Number.isFinite(n) ? compact.format(n) : dash
export const exact = n => Number.isFinite(n) ? n.toLocaleString('zh-CN') : dash
export const fmtPercent = n => Number.isFinite(n) ? `${Math.round(n * 10) / 10}%` : dash
export const fmtSec = ms => Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)} s` : dash
export const fmtTps = n => Number.isFinite(n) ? n.toFixed(1) : dash
export const hitRate = u => u.inputTokens ? u.cachedInputTokens * 100 / u.inputTokens : 0
export const sourceLabel = key => ({ vscode: 'Desktop', exec: 'CLI', cli: 'CLI', subagent: '子代理' })[key] || key
export const speedStatusLabel = key => ({ incomplete: '尚未完成', short: '耗时不足 0.5 秒', no_output: '无输出' })[key] || '暂无测速数据'

export function fmtCurrency(usd, settings) {
  if (!Number.isFinite(usd)) return dash
  const yuan = settings.currency === 'CNY'
  const value = yuan ? usd * settings.exchangeRate : usd
  const digits = value > 0 && value < 0.01 ? 4 : 2
  return (yuan ? '¥' : '$') + (value > 0 && value < 0.00005 ? '<0.0001' : value.toFixed(digits))
}

export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 60000) return fmtSec(ms)
  const minutes = Math.floor(ms / 60000)
  return `${minutes >= 60 ? Math.floor(minutes / 60) + '小时' : ''}${minutes % 60}分${Math.floor(ms / 1000) % 60}秒`
}

export function fmtCountdown(ms) {
  if (!Number.isFinite(ms)) return '重置时间未知'
  if (ms <= 0) return '等待重置快照'
  const minutes = Math.ceil(ms / 60000)
  return [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    .map((v, i) => v ? v + ['天', '小时', '分'][i] : '').filter(Boolean).join(' ') + '后重置'
}

export function fmtDate(value) {
  const d = new Date(value)
  return value == null || isNaN(+d) ? dash : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export const fmtTime = value => value == null ? dash : new Date(value).toTimeString().slice(0, 8)
export const fmtDateTime = value => value == null ? dash : `${fmtDate(value)} ${fmtTime(value)}`

// The API compares turn.updatedAt inclusively. Local midnight boundaries also handle DST.
export function getRangeBounds(rangeKey, account, customFrom, customTo, now = Date.now()) {
  let from = 0, to = now
  if (rangeKey === 'custom') {
    from = +new Date(`${customFrom}T00:00:00`)
    to = +new Date(`${customTo}T23:59:59.999`)
  } else if (rangeKey === 'today') {
    from = new Date(now).setHours(0, 0, 0, 0)
  } else if (rangeKey === 'cycle5h' || rangeKey === 'cycle7d') {
    const pool = rangeKey === 'cycle5h' ? account?.primary : account?.secondary
    if (!(pool?.resetsAtMs > now && pool.windowMinutes > 0)) return null
    from = pool.resetsAtMs - pool.windowMinutes * 60000
  } else if (rangeKey !== 'all') {
    from = now - parseInt(rangeKey, 10) * 86400000
  }
  return from >= 0 && from <= to ? { from, to } : null
}
