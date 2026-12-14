import { useEffect, useState } from 'react'
import { IconButton } from '@lec-space/ui/plain-button'
import { Tag } from '@lec-space/ui/tag'
import { Callout } from '@lec-space/ui/callout'
import { Bell, ExternalLink, RefreshCw } from '@lec-space/icons/ui'
import { Choices, Panel } from './Common'
import { fmtPercent, fmtTime } from '../utils/format'
import { useI18n } from '../utils/i18n'
import { validRadarUrl } from '../../backend/reset-radar-url'

const signalTones = { confirmed_reset: 'success', announcement: 'brand', incident: 'warning', hint: 'neutral' }
const RING_R = 35
const RING_C = 2 * Math.PI * RING_R

function signalType(signal) {
  if (signal.event_type === 'confirmed_reset') return 'confirmed_reset'
  if (['announcement', 'announced_reset', 'announced_upcoming', 'upcoming_reset'].includes(signal.event_type)) return 'announcement'
  if (['incident', 'outage', 'service_incident'].includes(signal.event_type)) return 'incident'
  return 'hint'
}

function timestamp(value, lang) {
  return new Date(value).toLocaleString(lang, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  })
}

function relativeTime(value, now, t) {
  const diffSec = Math.max(0, Math.floor((now - Date.parse(value)) / 1000))
  if (!Number.isFinite(diffSec)) return ''
  if (diffSec < 60) return t('just now', '刚刚')
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return t(`${mins}m ago`, `${mins} 分钟前`)
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t(`${hours}h ago`, `${hours} 小时前`)
  const days = Math.floor(hours / 24)
  return t(`${days}d ago`, `${days} 天前`)
}

function formatElapsed(ms, isEn) {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const pad = n => String(n).padStart(2, '0')
  const clock = `${pad(hours)}:${pad(mins)}:${pad(secs)}`
  return days > 0 ? (isEn ? `${days}d ${clock}` : `${days} 天 ${clock}`) : clock
}

function useLiveNow(active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const tick = () => { if (!document.hidden) setNow(Date.now()) }
    const id = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [active])
  return now
}

function SignalRow({ signal, upcoming, now }) {
  const { t, lang, radarLabel } = useI18n()
  const type = upcoming ? 'announcement' : signalType(signal)
  const summary = t(signal.summary_en, signal.summary_zh) || signal.summary_en || signal.summary_zh || signal.excerpt
  const source = signal.source_name || t('Source', '来源')
  const at = signal.published_at ?? signal.effective_at
  const link = validRadarUrl(signal.source_url)
  const Row = link ? 'a' : 'div'
  return <Row className="session-row radar-row" {...(link && { href: signal.source_url, target: '_blank', rel: 'noopener noreferrer' })}>
    <span className="grow">
      <span className="inline">
        <Tag size="sm" tone={signalTones[type]}>{radarLabel(type)}</Tag>
        <b className="truncate" title={summary || source}>{summary || source}</b>
      </span>
      <small className="truncate">
        {[summary && source, at && timestamp(at, lang), at && relativeTime(at, now, t)].filter(Boolean).join(' · ')}
      </small>
    </span>
    {link && <ExternalLink size={14} aria-hidden="true" />}
  </Row>
}

function ProbabilityRing({ percent, label, tone }) {
  const hasPercent = percent != null && Number.isFinite(percent)
  const clamped = hasPercent ? Math.max(0, Math.min(100, percent)) : 0
  const offset = RING_C * (1 - clamped / 100)
  return <div className={`radar-ring ${tone}`} role="img" aria-label={hasPercent ? `${label} ${clamped}%` : `${label} —`}>
    <svg viewBox="0 0 88 88" width="88" height="88" aria-hidden="true">
      <circle className="radar-ring-track" cx="44" cy="44" r={RING_R} />
      {hasPercent && <circle className="radar-ring-arc" cx="44" cy="44" r={RING_R}
        strokeDasharray={RING_C} strokeDashoffset={offset} />}
    </svg>
    <div className="radar-ring-label">
      <strong>{hasPercent ? `${clamped}%` : '—'}</strong>
      <span>{label}</span>
    </div>
  </div>
}

function weibullHorizon(elapsedDays, medianDays, horizonDays) {
  if (!(medianDays > 0) || !(horizonDays > 0)) return 0
  const t = Math.max(0, elapsedDays)
  const scaleSq = (medianDays * medianDays) / Math.LN2
  const delta = ((t + horizonDays) ** 2 - t ** 2) / scaleSq
  return 1 - Math.exp(-Math.max(0, delta))
}

function noisyOr(base, boost) {
  return 1 - (1 - base) * (1 - boost)
}

function RadarHero({ radar, announcement, tone, now }) {
  const { t, lang, isEn } = useI18n()
  const { verdict, remote, localReset } = radar
  const prediction = remote?.prediction
  const verified = verdict === 'verified_active'
  const recovered = verified || verdict === 'silent_local_reset'
  const reported = verdict === 'announced_unconfirmed'
  const validScore = typeof remote?.likelihood_score === 'number' && Number.isFinite(remote.likelihood_score) &&
    remote.likelihood_score >= 0 && remote.likelihood_score <= 1 ? remote.likelihood_score : null
  const score = validScore ?? 0

  const day = value => new Date(value).toLocaleDateString(lang, { month: 'short', day: 'numeric' })
  const median = prediction?.median_interval_days
  const elapsed = prediction?.days_since_last_reset
  const hasIncident = remote?.recent_signals?.some(signal => {
    if (signalType(signal) !== 'incident') return false
    const age = now - Date.parse(signal.published_at ?? signal.effective_at)
    return age >= 0 && age <= 48 * 3600000
  })
  const hasHint = remote?.recent_signals?.some(signal => {
    if (signalType(signal) !== 'hint') return false
    const age = now - Date.parse(signal.published_at ?? signal.effective_at)
    return age >= 0 && age <= 48 * 3600000
  })

  const last = remote?.last_confirmed_reset
  const globalLastAt = last?.effective_at ?? last?.published_at ?? null
  const globalLastMs = globalLastAt ? Date.parse(globalLastAt) : NaN
  const freshRecentReset = remote?.status === 'recently_reset' && (
    verified || reported || (Number.isFinite(globalLastMs) && now - globalLastMs >= 0 && now - globalLastMs <= 86400000)
  )

  let fallback24 = 0, fallback48 = 0, hasInference = false
  if (freshRecentReset) {
    fallback24 = 0.05
    fallback48 = 0.1
    hasInference = true
  } else if (remote?.status === 'quiet') {
    fallback24 = 0
    fallback48 = 0
    hasInference = true
  } else if (remote) {
    let c24 = median > 0 && elapsed != null ? weibullHorizon(elapsed, median, 1) : 0
    let c48 = median > 0 && elapsed != null ? weibullHorizon(elapsed, median, 2) : 0
    if (hasHint) { c24 = noisyOr(c24, 0.18); c48 = noisyOr(c48, 0.28) }
    if (hasIncident) { c24 = noisyOr(c24, 0.10); c48 = noisyOr(c48, 0.15) }
    hasInference = c24 > 0 || validScore != null
    fallback24 = c24 > 0 ? Math.min(0.95, c24) : score
    fallback48 = c48 > 0 ? Math.min(0.98, Math.max(fallback24, c48)) : Math.min(0.98, Math.max(fallback24, noisyOr(fallback24, fallback24)))
  }
  const hasExplicit24 = typeof prediction?.prob_24h === 'number' && Number.isFinite(prediction.prob_24h) &&
    prediction.prob_24h >= 0 && prediction.prob_24h <= 1
  const hasExplicit48 = typeof prediction?.prob_48h === 'number' && Number.isFinite(prediction.prob_48h) &&
    prediction.prob_48h >= 0 && prediction.prob_48h <= 1
  const annStartRaw = announcement?.expected_window_start ?? announcement?.effective_at
  const annStartMs = annStartRaw ? Date.parse(annStartRaw) : NaN
  const annImminent24 = Boolean(announcement) && (!Number.isFinite(annStartMs) || annStartMs <= now + 86400000)
  const annImminent48 = Boolean(announcement) && (!Number.isFinite(annStartMs) || annStartMs <= now + 2 * 86400000)
  const hasForecast = Boolean(remote && (hasExplicit24 || hasExplicit48 || hasInference || annImminent24 || annImminent48))
  // Preserve explicit remote probabilities and constrain inferred fallbacks so 24h never exceeds 48h.
  const raw48 = hasExplicit48
    ? prediction.prob_48h
    : Math.max(hasExplicit24 ? prediction.prob_24h : fallback24, fallback48)
  const raw24 = Math.min(hasExplicit24 ? prediction.prob_24h : fallback24, raw48)

  const next24 = Math.round(raw24 * 100)
  const next48 = Math.round(raw48 * 100)
  const annBoost = Math.max(85, Math.round(score * 100))
  const p24 = annImminent24 && !hasExplicit24 ? Math.min(annBoost, hasExplicit48 ? next48 : 100) : next24
  const p48 = annImminent48 && !hasExplicit48 ? Math.max(p24, annBoost, next48) : (hasExplicit48 ? next48 : Math.max(p24, next48))
  const ringPercent = recovered ? 100
    : reported ? 90
    : hasForecast ? p24 : null

  const ringLabel = verified ? t('Verified', '已确认')
    : recovered ? t('Restored', '已回血')
    : announcement ? t('Scheduled', '已预告')
    : reported ? t('Announced', '已公告')
    : t('Reset Odds', '重置概率')

  const credit = remote?.attribution
  const basis = verified
    ? t(`Matches local ${localReset.pool} drop (${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)})`,
      `本机实测同步重置（${localReset.pool} ${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)}）`)
    : recovered
    ? t(`Local ${localReset.pool} reset early (${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)})`,
      `检测到本机 ${localReset.pool} 提前重置（${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)}）`)
    : announcement
    ? t('Tibo announced an upcoming quota reset.', 'Tibo 已发布新一轮重置预告。')
    : reported
    ? t('Reset announced — start a Codex session to refresh.', '重置公告已发布，开启新会话即可刷新本机额度。')
    : freshRecentReset
    ? t('Global reset landed recently; next window is days away.', '近期刚完成全局重置，短期内再次重置概率较低。')
    : credit
    ? t(`Historical baseline via ${credit.label}.`, `历史基准概率 · 数据来自 ${credit.label}。`)
    : t('Estimated from historical reset cadence & service signals.', '按历史重置周期与服务状态综合估算。')

  const showingLocalClock = !globalLastAt && recovered && Boolean(localReset?.detectedAt)
  const lastAt = globalLastAt ?? (showingLocalClock ? localReset.detectedAt : null)
  const lastMs = lastAt ? Date.parse(lastAt) : NaN
  const elapsedMs = Number.isFinite(lastMs) ? Math.max(0, now - lastMs) : null

  const forecast = [...new Set([prediction?.window_start, prediction?.window_end].filter(Boolean).map(day))].join(' – ')
  const scheduled = announcement && [announcement.expected_window_start ?? announcement.effective_at, announcement.expected_window_end]
    .filter(Boolean).map(value => timestamp(value, lang)).join(' – ')
  const peakLabel = prediction?.peak_window?.label
  const degraded = Boolean(prediction?.degraded)
  const degradedSurfaces = Array.isArray(prediction?.degraded_surfaces) ? prediction.degraded_surfaces : []
  const samples = prediction?.sample_size

  return <div className="radar-hero">
    <div className="radar-card radar-gauge-card">
      <ProbabilityRing percent={ringPercent} label={ringLabel} tone={tone} />
      <div className="radar-gauge-info">
        <div className="radar-basis">{basis}</div>
        {hasForecast ? <div className="radar-horizons">
          <div className={`radar-horizon ${recovered ? 'neutral' : tone}`}>
            <div className="inline"><span>{recovered ? t('Next reset · 24h', '下次重置 · 24h') : t('Within 24h', '24 小时内')}</span><strong>{p24}%</strong></div>
            <div className="track" aria-hidden="true"><span className="fill" style={{ width: `${p24}%` }} /></div>
          </div>
          <div className={`radar-horizon ${recovered ? 'neutral' : tone}`}>
            <div className="inline"><span>{recovered ? t('Next reset · 48h', '下次重置 · 48h') : t('Within 48h', '48 小时内')}</span><strong>{p48}%</strong></div>
            <div className="track" aria-hidden="true"><span className="fill" style={{ width: `${p48}%` }} /></div>
          </div>
        </div> : <small>{remote
          ? t('Probability estimate unavailable from this feed.', '当前信号源未提供概率估算数据。')
          : t('Online forecast is off — showing local detection only.', '联网预测未开启，当前仅展示本机检测结果。')}</small>}
      </div>
    </div>

    <div className="radar-card radar-elapsed-card">
      <span className="radar-sub">{showingLocalClock ? t('Since Local Recovery', '距本机回血') : t('Since Last Global Reset', '距上次全局重置')}</span>
      <div className={`radar-clock ${tone}`}>
        {elapsedMs != null ? formatElapsed(elapsedMs, isEn) : t('No record yet', '暂无记录')}
      </div>
      {lastAt && <small className="radar-exact">{timestamp(lastAt, lang)}</small>}
      <div className="inline factor-pills">
        {Number.isInteger(samples) && samples > 0 && <Tag size="sm">{t(`${samples} resets`, `累计 ${samples} 次`)}</Tag>}
        {median > 0 && <Tag size="sm">{credit ? t(`Pace ~${+median.toFixed(1)}d`, `节奏约 ${+median.toFixed(1)} 天`) : t(`Median ${+median.toFixed(1)}d`, `中位周期 ${+median.toFixed(1)} 天`)}</Tag>}
        {peakLabel && <Tag size="sm" title={prediction?.peak_window?.timezone || undefined}>{t(`Peak ${peakLabel}`, `高发时段 ${peakLabel}`)}</Tag>}
        {(scheduled || forecast) && <Tag size="sm" tone={announcement ? 'brand' : 'neutral'}>
          {announcement ? t(`Target ${scheduled}`, `预计 ${scheduled}`) : t(`Est. ${forecast}`, `预测 ${forecast}`)}
        </Tag>}
        {degraded ? <Tag size="sm" tone="warning" title={degradedSurfaces.length ? degradedSurfaces.join(', ') : undefined}>
          {t('Codex degraded', 'Codex 服务降级')}
        </Tag> : hasIncident && <Tag size="sm" tone="warning">{t('Codex incident (48h)', '48h 服务异常')}</Tag>}
        {localReset && <Tag size="sm" tone={recovered ? 'success' : 'neutral'}
          title={localReset.accountTag ? `${t('Account', '账号')} ${localReset.accountTag}` : undefined}>
          {recovered
            ? t(`Local ${localReset.pool} reset verified (${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)})`,
              `本机已实测重置（${localReset.pool} ${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)}）`)
            : t(`${day(localReset.detectedAt)} · Local ${localReset.pool} reset (${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)})`,
              `${day(localReset.detectedAt)} 本机已同步重置（${localReset.pool} ${fmtPercent(localReset.fromUsedPercent)} → ${fmtPercent(localReset.toUsedPercent)}）`)}
        </Tag>}
      </div>
    </div>
  </div>
}

export function ResetRadarCard({ radar, refreshRadar }) {
  const { t, lang, radarLabel } = useI18n()
  const [filter, setFilter] = useState('all')
  const { verdict, remote, error, stale, loading, demo, fetchedAt, localReset } = radar
  const hasTimer = Boolean(remote?.last_confirmed_reset || localReset || remote?.recent_signals?.length)
  const now = useLiveNow(hasTimer)
  const announcement = verdict === 'announced_upcoming' ? remote.active_announcement : null
  const hot = ['high', 'elevated'].includes(remote?.status)
  const status = verdict === 'monitoring' && hot ? remote.status : verdict
  const tone = ({ verified_active: 'success', announced_upcoming: 'brand', announced_unconfirmed: 'warning',
    silent_local_reset: 'success', high: 'warning', elevated: 'brand' })[status] || 'neutral'
  const refresh = t('Refresh radar', '刷新雷达')

  const allSignals = [announcement, ...(remote?.recent_signals ?? []), remote?.last_confirmed_reset]
    .filter(Boolean).filter((signal, i, all) => !signal.source_url || all.findIndex(other =>
      other.source_url === signal.source_url && other.published_at === signal.published_at) === i)
  const confirmedSignals = allSignals.filter(s => signalType(s) === 'confirmed_reset')
  const hasFilterSplit = confirmedSignals.length > 0 && confirmedSignals.length < allSignals.length
  const visibleSignals = (filter === 'confirmed' && hasFilterSplit ? confirmedSignals : allSignals).slice(0, 4)

  return <Panel className="radar full" icon={Bell}
    title={<>{t('Tibo Reset Radar', 'Tibo 重置雷达')}
      {status && <Tag size="sm" tone={tone}>{radarLabel(status)}</Tag>}</>}
    action={<div className="inline radar-actions">
      <small role="status">{loading ? t('Checking…', '核对中…') : demo ? t('Demo', '模拟数据')
        : fetchedAt ? fmtTime(fetchedAt) : radar.enabled === false && t('Local only', '仅本机')}</small>
      <IconButton aria-label={refresh} title={refresh} disabled={loading} onClick={refreshRadar}><RefreshCw size={15} /></IconButton>
    </div>}>
    {error && <Callout tone="warning">{stale
      ? t(`Refresh failed — showing cached data from ${timestamp(fetchedAt, lang)}.`, `刷新失败，当前显示 ${timestamp(fetchedAt, lang)} 的缓存数据。`)
      : error.code === 'local' ? t('Cannot reach the local monitor. Retry the refresh.', '无法连接本地监控服务，请重试。')
        : t('Feed temporarily unavailable. Try refreshing shortly.', '信号源暂时不可用，请稍后重试。')}</Callout>}
    {(remote || localReset) && <RadarHero radar={radar} announcement={announcement} tone={tone} now={now} />}
    {remote && <div className="radar-signals">
      <div className="inline radar-signals-head">
        <h3>{t('Recent Signals', '近期信号')}</h3>
        {hasFilterSplit && <Choices label={t('Filter signals', '筛选信号')} value={filter} onChange={setFilter}
          items={{ all: t('All', '全部动态'), confirmed: t('Confirmed', '已确认重置') }} />}
      </div>
      {!visibleSignals.length && <small>{t('No recent signals', '暂无近期信号')}</small>}
      {visibleSignals.map((signal, i) => <SignalRow key={i} signal={signal} upcoming={signal === announcement} now={now} />)}
    </div>}
    {remote?.attribution?.url && validRadarUrl(remote.attribution.url) && <div className="radar-credit">
      <a href={remote.attribution.url} target="_blank" rel="noopener noreferrer">
        <span>Data: {remote.attribution.label}</span>
        <ExternalLink size={12} aria-hidden="true" />
      </a>
      {remote.attribution.license && (remote.attribution.licenseUrl && validRadarUrl(remote.attribution.licenseUrl)
        ? <a href={remote.attribution.licenseUrl} target="_blank" rel="noopener noreferrer">· {remote.attribution.license}</a>
        : <small>· {remote.attribution.license}</small>)}
      <small>· {t('Adapted for local cross-check', '已做本机交叉验证适配')}</small>
    </div>}
  </Panel>
}
