import { Group } from '@lec-space/ui/layout'
import { Tag } from '@lec-space/ui/tag'
import { Empty } from '@lec-space/ui/empty'
import { BarChart } from '@lec-space/ui/charts/bar'
import { Sparkline } from '@lec-space/ui/charts/sparkline'
import { Clock3, Cpu, Terminal, ListOrdered, CircleDot, ChevronRight } from '@lec-space/icons/ui'
import { Panel, Choices, Hint } from '../components/Common'
import { ResetRadarCard } from '../components/ResetRadarCard'
import { fmtTokens, fmtPercent, fmtCurrency, fmtDateTime, fmtTime, fmtSec, fmtTps } from '../utils/format'
import { useI18n } from '../utils/i18n'
import { isLowQuota } from '../../backend/consumption.mjs'

function displaySessionName(s, t) {
  if (!s?.unnamed) return s?.name || ''
  const kind = s.fallbackKind === 'cli' ? t('CLI', '命令行') : s.fallbackKind === 'subagent' ? t('Subagent', '子代理') : t('Session', '会话')
  return `${kind} ${s.id.slice(-8)}`
}

function Pool({ label, pool, mode, alertPercent }) {
  const { t, countdown, paceSummary } = useI18n()
  const pace = {
    safe: [t('Healthy', '节奏健康'), 'success'],
    tight: [t('Tight', '偏紧'), 'warning'],
    overpace: [t('Overpace', '偏快预警'), 'danger'],
    depleted: [t('Depleted', '已耗尽'), 'danger'],
    early: [t('Warming up', '样本积累中'), 'brand'],
    expired: [t('Pending', '待更新'), 'neutral']
  }
  const [status, baseTone] = pace[pool?.status] || pace.expired
  const isLow = isLowQuota(pool, alertPercent)
  const tone = isLow && baseTone === 'success' ? 'warning' : baseTone
  const isRem = mode === 'remaining'
  const value = isRem ? pool?.remainingPercent : pool?.usedPercent
  const markerPos = pool?.elapsedPercent == null ? null : (isRem ? Math.max(0, Math.round((100 - pool.elapsedPercent) * 10) / 10) : pool.elapsedPercent)
  const markerTip = markerPos == null ? '' : (isRem ? t(`Time left ${fmtPercent(markerPos)}`, `周期余时 ${fmtPercent(markerPos)}`) : t(`Elapsed ${fmtPercent(markerPos)}`, `周期已过 ${fmtPercent(markerPos)}`))
  const summary = paceSummary(pool)
  const tip = [summary, markerTip, pool?.resetsAtMs && t(`Resets ${fmtDateTime(pool.resetsAtMs)}`, `重置 ${fmtDateTime(pool.resetsAtMs)}`)].filter(Boolean).join(' · ')
  return <Hint className={'pool ' + tone} text={tip}>
    <span className="inline pool-line">
      <b>{label}</b><Tag tone={tone} size="sm">{isLow ? t('Low', '偏低') : status}</Tag>
      <span className="truncate countdown">{countdown(pool?.remainingMs)} ·</span>
      <strong>{isRem ? t('Left', '剩余') : t('Used', '已用')} {fmtPercent(value)}</strong>
    </span>
    <span className="track">
      <span className="fill" style={{ width: `${Math.min(value || 0, 100)}%` }} />
      {markerPos != null && <i className="marker" style={{ left: `${markerPos}%` }} />}
    </span>
    <small className="truncate">{summary.split('· ').at(-1)}</small>
  </Hint>
}

function QuotaPoolsCard({ account, accounts, selectedAccount, setSelectedAccount, settings, updateSettings }) {
  const { t } = useI18n()
  const credits = account?.credits
  const plan = account?.plan && <Tag size="sm" tone="brand">{account.plan.toUpperCase()}</Tag>
  const multi = accounts?.length > 1
  return <Panel title={<>{t('Quota Pools', '可用额度')}{plan}</>} icon={Clock3} action={<Choices label={t('Quota display', '额度展示')}
    items={{ remaining: t('Left', '剩余'), used: t('Used', '已用') }}
    value={settings.quotaDisplayMode} onChange={quotaDisplayMode => updateSettings({ quotaDisplayMode })} />}>
    {multi && <div className="inline account-pills" role="group" aria-label={t('Switch account', '切换账号')}>
      {accounts.map(acc => {
        const active = acc.accountTag === account?.accountTag
        const tag = `${(acc.plan || 'acc').toUpperCase()} · ${acc.accountTag.slice(0, 6)}`
        return <Tag key={acc.accountTag} size="sm" selected={active} tone={active ? 'brand' : 'neutral'}
          onPress={() => setSelectedAccount(selectedAccount === acc.accountTag ? '' : acc.accountTag)}>{tag}</Tag>
      })}
    </div>}
    <Pool label="5h" pool={account?.primary} mode={settings.quotaDisplayMode} alertPercent={settings.lowQuotaAlertPercent} />
    <Pool label={t('Weekly', '每周')} pool={account?.secondary} mode={settings.quotaDisplayMode} alertPercent={settings.lowQuotaAlertPercent} />
    <Group justify="between" className="foot"><small>{settings.quotaDisplayMode === 'remaining' ? t('│ Time-left marker', '│ 周期余时刻度') : t('│ Elapsed-time marker', '│ 周期已过刻度')}</small>
      <Hint text={[fmtDateTime(account?.quotaAt), account?.accountTag, credits && `Credits: ${credits.unlimited ? t('Unlimited', '不限') : credits.balance ?? (credits.hasCredits ? t('Available', '可用') : t('None', '无'))}`].filter(Boolean).join(' · ')}>
        <small>{t('Snapshot', '快照')} {fmtTime(account?.quotaAt)}</small>
      </Hint>
    </Group>
  </Panel>
}

function LiveMetric({ label, value, unit, detail, children }) {
  return <Hint className="live-metric" text={`${label} ${value}${unit || ''} · ${detail}`}>
    <span>{label}</span>
    <strong className="truncate">{value}{unit && <em> {unit}</em>}</strong>
    <small className="truncate">{children}</small>
  </Hint>
}

function LiveMetricsCard({ s, settings }) {
  const { t, exact, speedStatus } = useI18n()
  const { turns, usage } = s
  const speed = turns.findLast(turn => turn.tps != null)?.tps
  const latest = turns.at(-1)
  const completed = turns.findLast(turn => turn.completedAt)
  const money = n => fmtCurrency(n, settings)
  return <Panel title={t('Live Telemetry', '实时指标')} icon={CircleDot} className="full"
    action={<small>{t(`${turns.length} turns`, `${turns.length} 轮`)} · {fmtDateTime(s.updatedAt)}</small>}>
    <div className="live">
      <LiveMetric label={t('Throughput', '输出速度')} value={fmtTps(speed)} unit="tok/s"
        detail={t(`Avg ${fmtTps(s.avgTps)} TPS · Valid ${s.validSpeedTurns}/${turns.length} turns`, `均值 ${fmtTps(s.avgTps)} TPS · 有效 ${s.validSpeedTurns}/${turns.length} 轮`)}>
        {speed == null ? speedStatus(latest?.speedStatus) : t(`Avg ${fmtTps(s.avgTps)}`, `均 ${fmtTps(s.avgTps)}`)}</LiveMetric>
      <LiveMetric label={t('TTFT', '首字延迟')} value={fmtSec(completed?.ttftMs)}
        detail={t(`Avg TTFT ${fmtSec(s.avgTtftMs)}`, `均值 TTFT ${fmtSec(s.avgTtftMs)}`)}>{t(`Avg ${fmtSec(s.avgTtftMs)}`, `均 ${fmtSec(s.avgTtftMs)}`)}</LiveMetric>
      <LiveMetric label={t('Cache Hit', '缓存命中')} value={fmtPercent(usage.cacheHitPercent)}
        detail={t(`In ${exact(usage.inputTokens)} · Out ${exact(usage.outputTokens)} · Saved ${money(s.savedUsd)}`, `入 ${exact(usage.inputTokens)} · 出 ${exact(usage.outputTokens)} · 节省 ${money(s.savedUsd)}`)}>
        {t(`Saved ${money(s.savedUsd)}`, `省 ${money(s.savedUsd)}`)}</LiveMetric>
      <LiveMetric label={t('Turn Cost', '本轮费用')} value={money(latest?.costUsd)}
        detail={t(`Session total ${money(s.costUsd)}`, `会话累计费用 ${money(s.costUsd)}`)}>{t(`Total ${money(s.costUsd)}`, `累 ${money(s.costUsd)}`)}</LiveMetric>
    </div>
  </Panel>
}

const colors = { userInput: 'user', assistant: 'assistant', reasoning: 'reasoning', toolResults: 'tools', systemAndOther: 'system' }
function Composition({ parts }) {
  const { exact } = useI18n()
  const color = p => `var(--ctx-${colors[p.key]})`
  const hint = p => `${p.label} · ${exact(p.tokens)} tok · ${fmtPercent(p.percent)}`
  return <>
    <div className="composition">{parts.filter(p => p.tokens > 0).map(p =>
      <Hint key={p.key} text={hint(p)} style={{ flex: p.tokens, background: color(p) }}><span aria-label={hint(p)} /></Hint>)}</div>
    <div className="legend">{parts.map(p => <Hint key={p.key} text={hint(p)} className="legend-item">
      <i style={{ background: color(p) }} /><span className="truncate">{p.label}</span><b>{fmtTokens(p.tokens)}</b>
    </Hint>)}</div>
  </>
}

const contextTokens = n => Number.isFinite(n) && n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : fmtTokens(n)

function ContextWindowCard({ s }) {
  const { t, exact, segment } = useI18n()
  const ctx = s.contextBreakdown
  const title = <>{t('Context Window', '上下文窗口')}<Tag size="sm" className="model-tag" title={s.model}><span className="truncate">{s.model}</span></Tag>
    {s.reasoningEffort && <Tag tone="purple" size="sm" className="effort-tag">{s.reasoningEffort}</Tag>}</>
  const localizedSegments = [...ctx.segments].sort((a, b) => b.tokens - a.tokens)
    .map(p => ({ ...p, label: segment(p.key, p.label) }))
  return <Panel className="context" title={title} icon={Cpu} action={
    <Hint className="context-count" text={t(`${exact(ctx.total)} / ${exact(ctx.capacity)} tokens · Free ${exact(ctx.freeTokens)}`, `${exact(ctx.total)} / ${exact(ctx.capacity)} Token · 可用余量 ${exact(ctx.freeTokens)}`)}>
      {contextTokens(ctx.total)} / {contextTokens(ctx.capacity)} <b>({fmtPercent(ctx.usedPercent)})</b>
    </Hint>}>
    <Composition parts={localizedSegments} />
    <Group className="foot" justify="between" gap={4}>
      {s.project && <Hint text={s.cwd}><Tag size="sm"><span className="truncate project">{s.project}</span></Tag></Hint>}
      <small>{t('Free headroom', '可用余量')} {contextTokens(ctx.freeTokens)}</small>
    </Group>
  </Panel>
}

function SessionBreakdownCard({ s }) {
  const { t, exact } = useI18n()
  const u = s.usage
  const parts = [
    ['userInput', t('Uncached Input', '未缓存输入'), Math.max(0, u.inputTokens - u.cachedInputTokens)],
    ['assistant', t('Cached Input', '缓存输入'), u.cachedInputTokens],
    ['toolResults', t('Text Output', '正文输出'), Math.max(0, u.outputTokens - u.reasoningOutputTokens)],
    ['reasoning', t('Reasoning', '推理输出'), u.reasoningOutputTokens]
  ].map(([key, label, tokens]) => ({ key, label, tokens, percent: u.totalTokens ? tokens * 100 / u.totalTokens : 0 }))
  const recent = s.turns.slice(-16)
  const data = recent.map((turn, i) => ({ name: `#${s.turns.length - recent.length + i + 1}`, tokens: turn.usage.totalTokens }))
  const speeds = s.turns.filter(turn => turn.tps != null).slice(-32).map(turn => turn.tps)
  return <Panel title={t('Session Totals & Trends', '会话累计与趋势')} icon={Terminal}
    action={<small>{fmtTokens(u.totalTokens)} tok · {t(`${s.toolCallCount} tool calls`, `${s.toolCallCount} 次工具调用`)}</small>}>
    <Composition parts={parts} />
    <div className="mini-chart"><small>{t(`Last ${data.length} turns · Tokens`, `最近 ${data.length} 轮 · Token`)}</small>
      <BarChart data={data} ariaLabel={t('Recent turn token usage', '近期每轮 Token 用量')} xKey="name"
        series={[{ key: 'tokens', label: t('Total Tokens', '总 Token'), color: 'var(--lg-brand)' }]}
        height={110} showDataTableToggle={false} tickFormatter={fmtTokens} valueFormatter={exact} /></div>
    {speeds.length > 1 && <div className="speed-trend"><small>{t('Recent Throughput · TPS', '近期输出速度 · TPS')}</small>
      <Sparkline ariaLabel={t('Recent valid turn throughput', '最近有效轮次输出速度')} data={speeds} width="100%" height={36} color="var(--lg-brand)" /></div>}
  </Panel>
}

function RecentSessionsCard({ sessions, settings, inspect, current }) {
  const { t, source } = useI18n()
  const rows = [...sessions.filter(s => s.isActive), ...sessions.filter(s => !s.isActive).slice(0, 8)]
  return <Panel title={t('Active & Recent Sessions', '活跃与最近会话')} icon={ListOrdered} className="recent"
    action={<small>{t(`${sessions.length} sessions`, `${sessions.length} 个会话`)}</small>}>
    {rows.map(s => {
      const title = displaySessionName(s, t)
      return <button className="session-row" key={s.id} aria-current={s.id === current} onClick={() => inspect(s.id)}>
        <div className="grow">
          <div className="inline">{s.isActive && <i className="dot" title={t('Active', '运行中')} />}
            <b className="truncate" title={title}>{title}</b><Tag size="sm">{source(s.source)}</Tag></div>
          <small className="truncate">{[s.project, s.model, fmtDateTime(s.updatedAt)].filter(Boolean).join(' · ')}</small>
        </div>
        <div className="amount">{fmtTokens(s.usage.totalTokens)}<small>{fmtCurrency(s.costUsd, settings)}</small></div><ChevronRight size={15} />
      </button>
    })}
  </Panel>
}

export function OverviewView({ overview, settings, updateSettings, session, inspect, accounts, effectiveAccount, selectedAccount, setSelectedAccount, radar, refreshRadar }) {
  const { t } = useI18n()
  return <div className="dashboard">
    {session && <LiveMetricsCard s={session} settings={settings} />}
    {session && <ContextWindowCard s={session} />}
    <QuotaPoolsCard {...{ account: effectiveAccount, accounts, selectedAccount, setSelectedAccount, settings, updateSettings }} />
    {radar && <ResetRadarCard {...{ radar, refreshRadar }} />}
    {session ? <>
      <SessionBreakdownCard s={session} />
      <RecentSessionsCard sessions={overview.sessions} current={session.id} {...{ settings, inspect }} />
    </> : <Panel><Empty title={t('No Codex sessions found', '暂无 Codex 会话')}
      description={t('Start a Codex session, check the log path in Settings, or launch with --demo.', '发起一次 Codex 对话、在控制中心检查日志目录，或使用 --demo 启动演示模式。')} /></Panel>}
  </div>
}
