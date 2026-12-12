import { Group } from '@lec-space/ui/layout'
import { Tag } from '@lec-space/ui/tag'
import { Empty } from '@lec-space/ui/empty'
import { BarChart } from '@lec-space/ui/charts/bar'
import { Sparkline } from '@lec-space/ui/charts/sparkline'
import { Clock3, Cpu, Terminal, ListOrdered, CircleDot, ChevronRight } from '@lec-space/icons/ui'
import { Panel, Choices, Hint } from '../components/Common'
import { fmtTokens, fmtPercent, fmtCurrency, fmtCountdown, fmtDateTime, fmtTime, fmtSec, fmtTps,
  speedStatusLabel, sourceLabel, exact } from '../utils/format'

const pace = {
  safe: ['节奏健康', 'success'], tight: ['偏紧', 'warning'], overpace: ['偏快预警', 'danger'],
  depleted: ['已耗尽', 'danger'], early: ['样本积累中', 'brand'], expired: ['待更新', 'neutral']
}

function Pool({ label, pool, mode }) {
  const [status, tone] = pace[pool?.status] || pace.expired
  const isRem = mode === 'remaining'
  const value = isRem ? pool?.remainingPercent : pool?.usedPercent
  const markerPos = pool?.elapsedPercent == null ? null : (isRem ? Math.max(0, Math.round((100 - pool.elapsedPercent) * 10) / 10) : pool.elapsedPercent)
  const markerTip = markerPos == null ? '' : (isRem ? `周期余时 ${fmtPercent(markerPos)}` : `周期已过 ${fmtPercent(markerPos)}`)
  const summary = pool?.paceSummary || '等待 Codex 记录额度快照'
  const tip = [summary, markerTip, pool?.resetsAtMs && `重置 ${fmtDateTime(pool.resetsAtMs)}`].filter(Boolean).join(' · ')
  return <Hint className={'pool ' + tone} text={tip}>
    <span className="inline pool-line">
      <b>{label}</b><Tag tone={tone} size="sm">{status}</Tag>
      <span className="truncate countdown">{fmtCountdown(pool?.remainingMs)} ·</span>
      <strong>{isRem ? '剩余' : '已用'} {fmtPercent(value)}</strong>
    </span>
    <span className="track">
      <span className="fill" style={{ width: `${Math.min(value || 0, 100)}%` }} />
      {markerPos != null && <i className="marker" style={{ left: `${markerPos}%` }} />}
    </span>
    <small className="truncate">{summary.split('· ').at(-1)}</small>
  </Hint>
}

function QuotaPoolsCard({ account, settings, updateSettings }) {
  const credits = account?.credits
  const plan = account?.plan && <Tag size="sm" tone="brand">{account.plan.toUpperCase()}</Tag>
  return <Panel title={<>可用额度{plan}</>} icon={Clock3} action={<Choices label="额度展示" items={{ remaining: '剩余', used: '已用' }}
    value={settings.quotaDisplayMode} onChange={quotaDisplayMode => updateSettings({ quotaDisplayMode })} />}>
    <Pool label="5h" pool={account?.primary} mode={settings.quotaDisplayMode} />
    <Pool label="每周" pool={account?.secondary} mode={settings.quotaDisplayMode} />
    <Group justify="between" className="foot"><small>{settings.quotaDisplayMode === 'remaining' ? '│ 周期余时刻度' : '│ 周期已过刻度'}</small>
      <Hint text={[fmtDateTime(account?.quotaAt), account?.accountTag, credits && `Credits: ${credits.unlimited ? '不限' : credits.balance ?? (credits.hasCredits ? '可用' : '无')}`].filter(Boolean).join(' · ')}>
        <small>快照 {fmtTime(account?.quotaAt)}</small>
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
  const { turns, usage } = s
  const speed = turns.findLast(t => t.tps != null)?.tps
  const latest = turns.at(-1)
  const completed = turns.findLast(t => t.completedAt)
  const money = n => fmtCurrency(n, settings)
  return <Panel title="实时指标" icon={CircleDot} className="full" action={<small>{turns.length} 轮 · {fmtDateTime(s.updatedAt)}</small>}>
    <div className="live">
      <LiveMetric label="输出速度" value={fmtTps(speed)} unit="tok/s" detail={`均值 ${fmtTps(s.avgTps)} TPS · 有效 ${s.validSpeedTurns}/${turns.length} 轮`}>
        {speed == null ? speedStatusLabel(latest.speedStatus) : `均 ${fmtTps(s.avgTps)}`}</LiveMetric>
      <LiveMetric label="首字延迟" value={fmtSec(completed?.ttftMs)} detail={`均值 TTFT ${fmtSec(s.avgTtftMs)}`}>均 {fmtSec(s.avgTtftMs)}</LiveMetric>
      <LiveMetric label="缓存命中" value={fmtPercent(usage.cacheHitPercent)} detail={`入 ${exact(usage.inputTokens)} · 出 ${exact(usage.outputTokens)} · 节省 ${money(s.savedUsd)}`}>
        省 {money(s.savedUsd)}</LiveMetric>
      <LiveMetric label="本轮费用" value={money(latest.costUsd)} detail={`会话累计费用 ${money(s.costUsd)}`}>累 {money(s.costUsd)}</LiveMetric>
    </div>
  </Panel>
}

const colors = { userInput: 'user', assistant: 'assistant', reasoning: 'reasoning', toolResults: 'tools', systemAndOther: 'system' }
function Composition({ parts }) {
  const color = p => `var(--ctx-${colors[p.key]})`
  const hint = p => `${p.label} · ${exact(p.tokens)} Token · ${fmtPercent(p.percent)}`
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
  const ctx = s.contextBreakdown
  const title = <>上下文窗口<Tag size="sm" className="model-tag" title={s.model}><span className="truncate">{s.model}</span></Tag>
    {s.reasoningEffort && <Tag tone="purple" size="sm" className="effort-tag">{s.reasoningEffort}</Tag>}</>
  return <Panel className="context" title={title} icon={Cpu} action={
    <Hint className="context-count" text={`${exact(ctx.total)} / ${exact(ctx.capacity)} Token · 可用余量 ${exact(ctx.freeTokens)}`}>
      {contextTokens(ctx.total)} / {contextTokens(ctx.capacity)} <b>({fmtPercent(ctx.usedPercent)})</b>
    </Hint>}>
    <Composition parts={[...ctx.segments].sort((a, b) => b.tokens - a.tokens)} />
    <Group className="foot" justify="between" gap={4}>
      {s.project && <Hint text={s.cwd}><Tag size="sm"><span className="truncate project">{s.project}</span></Tag></Hint>}
      <small>可用余量 {contextTokens(ctx.freeTokens)}</small>
    </Group>
  </Panel>
}

function SessionBreakdownCard({ s }) {
  const u = s.usage
  const parts = [['userInput', '未缓存输入', Math.max(0, u.inputTokens - u.cachedInputTokens)],
    ['assistant', '缓存输入', u.cachedInputTokens], ['toolResults', '正文输出', Math.max(0, u.outputTokens - u.reasoningOutputTokens)],
    ['reasoning', '推理输出', u.reasoningOutputTokens]].map(([key, label, tokens]) =>
    ({ key, label, tokens, percent: u.totalTokens ? tokens * 100 / u.totalTokens : 0 }))
  const recent = s.turns.slice(-16)
  const data = recent.map((t, i) => ({ name: `#${s.turns.length - recent.length + i + 1}`, tokens: t.usage.totalTokens }))
  const speeds = s.turns.filter(t => t.tps != null).slice(-32).map(t => t.tps)
  return <Panel title="会话累计与趋势" icon={Terminal} action={<small>{fmtTokens(u.totalTokens)} Token · {s.toolCallCount} 次工具调用</small>}>
    <Composition parts={parts} />
    <div className="mini-chart"><small>最近 {data.length} 轮 · Token</small>
      <BarChart data={data} ariaLabel="近期每轮 Token 用量" xKey="name" series={[{ key: 'tokens', label: '总 Token', color: 'var(--lg-brand)' }]}
        height={110} showDataTableToggle={false} tickFormatter={fmtTokens} valueFormatter={exact} /></div>
    {speeds.length > 1 && <div className="speed-trend"><small>近期输出速度 · TPS</small>
      <Sparkline ariaLabel="最近有效轮次输出速度" data={speeds} width="100%" height={36} color="var(--lg-brand)" /></div>}
  </Panel>
}

function RecentSessionsCard({ sessions, settings, inspect, current }) {
  const rows = [...sessions.filter(s => s.isActive), ...sessions.filter(s => !s.isActive).slice(0, 8)]
  return <Panel title="活跃与最近会话" icon={ListOrdered} className="recent" action={<small>{sessions.length} 个会话</small>}>
    {rows.map(s => <button className="session-row" key={s.id} aria-current={s.id === current} onClick={() => inspect(s.id)}>
      <div className="grow">
        <div className="inline">{s.isActive && <i className="dot" title="运行中" />}
          <b className="truncate" title={s.name}>{s.name}</b><Tag size="sm">{sourceLabel(s.source)}</Tag></div>
        <small className="truncate">{[s.project, s.model, fmtDateTime(s.updatedAt)].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="amount">{fmtTokens(s.usage.totalTokens)}<small>{fmtCurrency(s.costUsd, settings)}</small></div><ChevronRight size={15} />
    </button>)}
  </Panel>
}

export function OverviewView({ overview, settings, updateSettings, session, inspect }) {
  const account = overview.accounts.find(a => a.accountTag === session?.accountTag) || overview.account
  return <div className="dashboard">
    {session && <LiveMetricsCard s={session} settings={settings} />}
    {session && <ContextWindowCard s={session} />}
    <QuotaPoolsCard {...{ account, settings, updateSettings }} />
    {session ? <>
      <SessionBreakdownCard s={session} />
      <RecentSessionsCard sessions={overview.sessions} current={session.id} {...{ settings, inspect }} />
    </> : <Panel><Empty title="暂无 Codex 会话" description="发起一次 Codex 对话，或在控制中心检查日志目录。" /></Panel>}
  </div>
}
