import { fmtCurrency, fmtDate, fmtPercent, fmtTokens, hitRate } from './format.js'

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const clip = (s, max = 26) => {
  const chars = Array.from(String(s ?? ''))
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('')
}

export function buildShareCardSvg({ data, range, rangeLabel, sourceLabel, bounds, settings, dark, isEn }) {
  const accent = /^#[\da-f]{6}$/i.test(settings.accentColor) ? settings.accentColor : '#3b96ff'
  const bg0 = dark ? '#0b0f17' : '#ffffff'
  const bg1 = dark ? '#121826' : '#f6f8fc'
  const card = dark ? '#161d2b' : '#ffffff'
  const border = dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.10)'
  const track = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'
  const fg = dark ? '#f8fafc' : '#0f172a'
  const muted = dark ? '#94a3b8' : '#64748b'
  const ok = dark ? '#34d399' : '#059669'

  const u = data.total.usage
  const money = n => fmtCurrency(n, settings)
  const hit = fmtPercent(hitRate(u))
  const firstTrend = data.trend.find(item => item.usage.totalTokens > 0)
  const period = range === 'all'
    ? (firstTrend ? `${fmtDate(firstTrend.time)} → ${fmtDate(bounds.to)}` : (isEn ? 'All Time' : '全部时段'))
    : `${fmtDate(bounds.from)} → ${fmtDate(bounds.to)}`

  const topModels = [...data.models].sort((a, b) => b.usage.totalTokens - a.usage.totalTokens).slice(0, 3)
  const totalModelTokens = data.total.usage.totalTokens || topModels.reduce((n, m) => n + m.usage.totalTokens, 0) || 1

  const trend = data.trend.slice(-14)
  const maxBar = Math.max(...trend.map(t => t.usage.totalTokens), 1)
  const chartWidth = 408
  const gap = 6
  const barW = trend.length ? Math.min(28, Math.max(8, Math.floor((chartWidth - (trend.length - 1) * gap) / trend.length))) : 16
  const totalBarsW = trend.length ? trend.length * barW + (trend.length - 1) * gap : 0
  const startX = 54 + Math.max(0, Math.floor((chartWidth - totalBarsW) / 2))
  const barsSvg = trend.length
    ? trend.map((item, i) => {
      const h = Math.max(4, Math.round((item.usage.totalTokens / maxBar) * 96))
      const x = startX + i * (barW + gap)
      const y = 400 - h
      return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" fill="${accent}" fill-opacity="${item.usage.totalTokens > 0 ? '0.88' : '0.18'}" />`
    }).join('')
    : `<text x="258" y="352" text-anchor="middle" fill="${muted}" font-size="12.5">${esc(isEn ? 'No activity in range' : '当前区间暂无记录')}</text>`

  const modelsSvg = topModels.length
    ? topModels.map((m, i) => {
      const y = 324 + i * 34
      const share = Math.min(1, m.usage.totalTokens / totalModelTokens)
      const w = Math.max(8, Math.round(share * 384))
      return `
      <text x="516" y="${y}" fill="${fg}" font-size="12.5" font-weight="600">${esc(clip(m.model, 24))}</text>
      <text x="900" y="${y}" text-anchor="end" fill="${muted}" font-size="11.5">${esc(fmtTokens(m.usage.totalTokens))} · ${esc(fmtPercent(share * 100))} · ${esc(money(m.costUsd))}</text>
      <rect x="516" y="${y + 8}" width="384" height="6" rx="3" fill="${track}" />
      <rect x="516" y="${y + 8}" width="${w}" height="6" rx="3" fill="${i === 0 ? accent : i === 1 ? ok : '#a78bfa'}" />`
    }).join('')
    : `<text x="708" y="352" text-anchor="middle" fill="${muted}" font-size="12.5">${esc(isEn ? 'No model usage' : '暂无模型数据')}</text>`

  const kpis = [
    [isEn ? 'TOTAL TOKENS' : '总 TOKEN', fmtTokens(u.totalTokens), isEn ? `Out ${fmtTokens(u.outputTokens)}` : `输出 ${fmtTokens(u.outputTokens)}`],
    [isEn ? 'EST. COST' : '预估费用', money(data.total.costUsd), isEn ? `Saved ${money(data.total.savedUsd)}` : `缓存省 ${money(data.total.savedUsd)}`],
    [isEn ? 'CACHE HIT' : '缓存命中', hit, isEn ? `${fmtTokens(u.cachedInputTokens)} cached` : `命中 ${fmtTokens(u.cachedInputTokens)}`],
    [isEn ? 'SESSIONS / TURNS' : '会话 / 轮次', `${data.sessions.length} / ${data.total.calls}`, isEn ? `${data.projects.length} workspaces` : `${data.projects.length} 个项目`]
  ]

  const kpiSvg = kpis.map(([label, val, sub], idx) => {
    const x = 36 + idx * 226
    return `
      <rect x="${x}" y="114" width="212" height="114" rx="14" fill="${card}" stroke="${border}" />
      <text x="${x + 18}" y="142" fill="${muted}" font-size="10.5" font-weight="600" letter-spacing="0.8">${esc(label)}</text>
      <text x="${x + 18}" y="182" fill="${idx === 2 ? ok : fg}" font-size="27" font-weight="700">${esc(val)}</text>
      <text x="${x + 18}" y="208" fill="${muted}" font-size="12">${esc(sub)}</text>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="480" viewBox="0 0 960 480" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="960" y2="480" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${bg0}" />
      <stop offset="100%" stop-color="${bg1}" />
    </linearGradient>
    <radialGradient id="glow" cx="88%" cy="10%" r="50%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <style>text { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }</style>
  <rect width="960" height="480" rx="22" fill="url(#bg)" />
  <rect width="960" height="480" rx="22" fill="url(#glow)" />
  <rect x="0.75" y="0.75" width="958.5" height="478.5" rx="21.25" stroke="${border}" stroke-width="1.5" />

  <circle cx="52" cy="54" r="7" fill="${accent}" />
  <text x="70" y="61" fill="${fg}" font-size="22" font-weight="700" letter-spacing="-0.4">Codex Usage Monitor</text>
  <text x="70" y="84" fill="${muted}" font-size="13">${esc(rangeLabel)} · ${esc(sourceLabel)} · ${esc(period)}</text>
  <rect x="744" y="38" width="180" height="32" rx="16" fill="${card}" stroke="${border}" />
  <text x="834" y="59" text-anchor="middle" fill="${accent}" font-size="12" font-weight="600">LOCAL-FIRST TELEMETRY</text>

  ${kpiSvg}

  <rect x="36" y="250" width="444" height="174" rx="14" fill="${card}" stroke="${border}" />
  <text x="54" y="278" fill="${muted}" font-size="11" font-weight="600" letter-spacing="0.7">${esc(isEn ? 'USAGE TREND (RECENT BUCKETS)' : '近期用量趋势')}</text>
  ${barsSvg}

  <rect x="498" y="250" width="426" height="174" rx="14" fill="${card}" stroke="${border}" />
  <text x="516" y="278" fill="${muted}" font-size="11" font-weight="600" letter-spacing="0.7">${esc(isEn ? 'TOP MODELS (SHARE OF TOTAL)' : '主力模型占比')}</text>
  ${modelsSvg}

  <text x="36" y="454" fill="${muted}" font-size="11.5">github.com/linqopsx/codex-usage-monitor</text>
  <text x="924" y="454" text-anchor="end" fill="${muted}" font-size="11.5">${esc(isEn ? 'Zero telemetry · 100% local' : '零遥测 · 100% 本地优先')}</text>
</svg>`
}

export async function renderShareCardPng(svgMarkup, scale = 2) {
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(svgBlob)
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = 960 * scale
    canvas.height = 480 * scale
    const ctx = canvas.getContext('2d')
    ctx.scale(scale, scale)
    ctx.drawImage(img, 0, 0, 960, 480)
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Canvas export failed'))), 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
