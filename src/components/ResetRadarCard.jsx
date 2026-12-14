import { IconButton } from '@lec-space/ui/plain-button'
import { Tag } from '@lec-space/ui/tag'
import { Callout } from '@lec-space/ui/callout'
import { Bell, ExternalLink, RefreshCw } from '@lec-space/icons/ui'
import { Panel } from './Common'
import { fmtPercent } from '../utils/format'
import { useI18n } from '../utils/i18n'
import { validRadarUrl } from '../../backend/reset-radar-url'

export function ResetRadarCard({ radar, refreshRadar }) {
  const { t, lang, radarLabel } = useI18n()
  const { verdict, localReset, remote, error, stale, loading, demo } = radar
  const prediction = remote?.prediction
  const announcement = verdict === 'announced_upcoming' ? remote.active_announcement : null
  const start = announcement ? announcement.expected_window_start ?? announcement.effective_at : prediction?.window_start
  const end = announcement ? announcement.expected_window_end : prediction?.window_end
  const date = value => new Date(value).toLocaleString(lang, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  })
  const days = value => t(`${+value.toFixed(1)} days`, `${+value.toFixed(1)} 天`)
  const reasons = t(prediction?.reasons_en, prediction?.reasons_zh) ?? prediction?.reasons_en ?? prediction?.reasons_zh
  const signals = [announcement, ...(remote?.recent_signals?.slice(0, 3) ?? []), remote?.last_confirmed_reset]
    .filter(Boolean).filter((s, i, all) => all.findIndex(other =>
      other.source_url === s.source_url && other.published_at === s.published_at) === i).slice(0, 3)
  const heat = ['high', 'elevated', 'low', 'quiet'].includes(remote?.status) ? remote.status : 'monitoring'
  const status = verdict === 'monitoring' ? heat : verdict
  const tone = ({ verified_active: 'success', announced_upcoming: 'brand', announced_unconfirmed: 'warning',
    silent_local_reset: 'success', high: 'warning', elevated: 'brand' })[status] || 'neutral'
  const refresh = t('Refresh radar', '刷新雷达')
  const message = {
    verified_active: t('The announcement matches a local increase in available quota.', '公告与本地额度回升记录一致。'),
    announced_upcoming: t('A reset has been announced. Check your next quota snapshot.', '已公布重置计划，请留意下一次额度快照。'),
    announced_unconfirmed: t('Reset announced. Start a new Codex session to refresh your quota.', '已发布重置公告。开启新 Codex 会话，刷新额度以确认是否到账。'),
    silent_local_reset: radar.enabled
      ? t('Quota recovered early. No matching confirmation is available.', '本地检测到额度提前恢复，暂无对应的确认公告。')
      : t('Quota recovered early. Online checks are off.', '本地检测到额度提前恢复。联网验证已关闭。'),
    monitoring: remote && t('No confirmed reset in the last 24 hours. Forecasts are estimates.', '过去 24 小时没有确认重置的公告。预测仅供参考。')
  }[verdict]
  return <Panel className="radar full" icon={Bell}
    title={<>{t('Tibo Reset Radar', 'Tibo 重置雷达')}
      {status && <Tag size="sm" tone={tone}>{radarLabel(status)}</Tag>}</>}
    action={<div className="inline">
      {demo && <small>{t('Simulated', '模拟数据')}</small>}
      <IconButton aria-label={refresh} title={refresh} disabled={loading} onClick={refreshRadar}><RefreshCw size={15} /></IconButton>
    </div>}>
    <div className="radar-status" role="status">
      {error && <Callout tone="warning">{stale
        ? t(`Refresh failed. Showing data from ${date(radar.fetchedAt)}. Try again.`, `刷新失败，当前显示 ${date(radar.fetchedAt)} 的缓存。请重试。`)
        : error.code === 'local' ? t('Cannot reach the local monitor. Retry the refresh.', '无法连接本地监控服务，请重试。')
          : t('Feed unavailable. Check the feed URL in Settings and retry.', '暂时无法读取数据源。请检查设置中的地址后重试。')}</Callout>}
      {!verdict && !error && <span>{t('Checking reset signals…', '正在核对重置信号…')}</span>}
      {(message || localReset) && <div className="radar-result" data-tone={tone}>
        <span>{message}</span>
        {localReset && <span>{date(localReset.detectedAt)} · {localReset.accountTag} · {localReset.pool} {t('used', '已用')}{' '}
          <strong>{fmtPercent(localReset.fromUsedPercent)} → {fmtPercent(localReset.toUsedPercent)}</strong></span>}
      </div>}
    </div>
    {remote && <div className="radar-body">
      <div>
        <dl className="radar-metrics">
          {(start || end) && <div><dt>{announcement ? t('Announced Window', '公告时间') : t('Forecast Window', '预测窗口')}</dt>
            <dd>{[start, end].filter(Boolean).map(date).join(' – ')}</dd></div>}
          {prediction?.days_since_last_reset != null && <div><dt>{t('Since Last Reset', '距上次重置')}</dt>
            <dd>{days(prediction.days_since_last_reset)}</dd></div>}
          {prediction?.median_interval_days != null && <div><dt>{t('Median Interval', '历史中位间隔')}</dt>
            <dd>{days(prediction.median_interval_days)}</dd></div>}
        </dl>
        {!!reasons?.length && <ul>{reasons.slice(0, 3).map((reason, i) => <li key={i}>{reason}</li>)}</ul>}
      </div>
      <div>
        <b>{t('Recent Signals', '近期信号')}</b>
        {!signals.length && <small>{t('No recent signals', '暂无近期信号')}</small>}
        {signals.map((signal, i) => {
          const summary = t(signal.summary_en, signal.summary_zh) || signal.summary_en || signal.summary_zh || signal.excerpt
          const label = signal.source_name || t('Source', '来源')
          return <div className="radar-signal" key={i}>
            <div>{validRadarUrl(signal.source_url)
              ? <a href={signal.source_url} target="_blank" rel="noopener noreferrer">{label} <ExternalLink size={12} aria-hidden="true" /></a>
              : label} {signal.published_at && <small>{date(signal.published_at)}</small>}</div>
            {summary}
          </div>
        })}
      </div>
    </div>}
  </Panel>
}
