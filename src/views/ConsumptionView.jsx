import { useMemo, useState } from 'react'
import { Group, Stack } from '@lec-space/ui/layout'
import { Button } from '@lec-space/ui/plain-button'
import { Input } from '@lec-space/ui/input'
import { Callout } from '@lec-space/ui/callout'
import { Empty } from '@lec-space/ui/empty'
import { toast } from '@lec-space/ui/toast'
import { AreaChart } from '@lec-space/ui/charts/area'
import { DonutChart } from '@lec-space/ui/charts/donut'
import { Download, Folder, ListOrdered, ShieldCheck } from '@lec-space/icons/ui'
import { Choices, Metric, ModelsTable, Panel } from '../components/Common'
import { fmtCurrency, fmtDate, fmtPercent, fmtTokens, getRangeBounds, hitRate } from '../utils/format'
import { summarize } from '../utils/consumption'

const ranges = { cycle5h: '当前5h', cycle7d: '当前周', today: '今天', '7d': '7天', '14d': '14天', '30d': '30天', all: '全部', custom: '自定义' }
const sources = { all: '全部', vscode: 'Desktop', terminal: 'CLI', subagent: '子代理' }

async function download(format, source, bounds) {
  try {
    const params = new URLSearchParams({ format, source, range: 'custom', ...bounds })
    const response = await fetch('/api/export?' + params)
    if (!response.ok) throw new Error(String(response.status))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await response.blob())
    link.download = `codex-${fmtDate(bounds.from)}-${fmtDate(bounds.to)}.${format}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    toast.success(`${format.toUpperCase()} 已导出`)
  } catch (err) { toast.error('导出失败：' + err.message) }
}

function Ranking({ items, inspect, money, amount }) {
  const sorted = [...items].sort((a, b) => amount(b) - amount(a))
  const Row = inspect ? 'button' : 'div'
  return <Panel title={inspect ? '会话用量排行' : '项目工作区排行'} icon={inspect ? ListOrdered : Folder}>
    {!items.length && <Empty title="暂无用量" size="sm" />}
    <div className="ranking">{sorted.map((r, i) => <Row className="session-row" key={r.id}
      onClick={inspect ? () => inspect(r.id) : undefined} title={inspect ? r.name : r.id}>
      <small>{i + 1}</small><div className="grow"><b className="truncate">{r.name}</b>
        <small className="truncate">{inspect ? `${r.calls} 轮 · ${r.project || '未知项目'}` : `${r.count} 个会话 · ${r.id}`}</small></div>
      <div className="amount">{fmtTokens(r.usage.totalTokens)}<small>{money(r.costUsd)}</small></div>
    </Row>)}</div>
  </Panel>
}

function GuardianSafetyCard({ events, bounds, normal, money }) {
  const reviews = events.filter(e => {
    const at = Date.parse(e.at)
    return at >= bounds.from && at <= bounds.to
  })
  const tokens = reviews.reduce((sum, e) => sum + e.tokens, 0)
  const cost = reviews.reduce((sum, e) => sum + e.costUsd, 0)
  return <Panel title="后台安全审查" icon={ShieldCheck} className="full">
    <div className="metrics summary">
      <Metric label="审查调用" value={reviews.length} /><Metric label="总 Token" value={fmtTokens(tokens)} />
      <Metric label="预估费用" value={money(cost)} /><Metric label="相对常规 Token" value={fmtPercent(normal ? 100 * tokens / normal : null)} />
    </div>
    <small>codex-auto-review / Guardian 后台审查单独统计，不计入常规对话或导出。占比按同一时段全部来源的常规 Token 计算。</small>
  </Panel>
}

export function ConsumptionView({ overview, settings, inspect }) {
  const [range, setRange] = useState('7d')
  const [source, setSource] = useState('all')
  const [metric, setMetric] = useState('tokens')
  const [start, setStart] = useState(() => fmtDate(overview.now - 6 * 86400000))
  const [end, setEnd] = useState(() => fmtDate(overview.now))
  const bounds = useMemo(() => getRangeBounds(range, overview.account, start, end, overview.now), [range, overview, start, end])
  const hourly = range === 'today' || range === 'cycle5h'
  const data = useMemo(() => bounds && summarize(overview.sessions, bounds, source, hourly), [overview, bounds, source, hourly])
  const normal = useMemo(() => {
    if (!bounds) return 0
    if (source === 'all') return data.total.usage.totalTokens
    return overview.sessions.reduce((sum, s) => sum + s.turns.reduce((n, t) => {
      const at = Date.parse(t.updatedAt)
      return n + (at >= bounds.from && at <= bounds.to ? t.usage.totalTokens : 0)
    }, 0), 0)
  }, [overview, bounds, source, data])
  const money = n => fmtCurrency(n, settings)
  const amount = item => metric === 'tokens' ? item.usage.totalTokens : item.costUsd
  const format = metric === 'tokens' ? fmtTokens : money
  const u = data?.total.usage
  const label = metric === 'tokens' ? 'Token' : '费用'
  // Remount when the SVG arc topology changes: interpolating large-arc flags creates invalid paths.
  const slices = data?.models.map(m => ({ key: m.model, label: m.model, value: amount(m) }))
  const shape = slices?.map(s => `${s.key}:${s.value > amount(data.total) / 2}`).join('|')
  return <div className="dashboard">
    <Panel className="full"><Stack gap="sm">
      <Choices label="时间区间" items={ranges} value={range} onChange={setRange} />
      {range === 'custom' && <Group>
        <Input type="date" aria-label="开始日期" value={start} onValueChange={setStart} />至
        <Input type="date" aria-label="结束日期" value={end} onValueChange={setEnd} />
      </Group>}
      <Group justify="between" gap={6}>
        <Group gap={6}><Choices label="来源" items={sources} value={source} onChange={setSource} />
          <Choices label="图表指标" items={{ tokens: 'Token', cost: '费用' }} value={metric} onChange={setMetric} /></Group>
        <Group>{['csv', 'json'].map(f => <Button key={f} size="sm" disabled={!bounds} icon={<Download size={14} />}
          onClick={() => download(f, source, bounds)}>导出 {f.toUpperCase()}</Button>)}</Group>
      </Group>
    </Stack></Panel>
    {!bounds ? <Callout className="full" tone="warning">{range === 'custom' ? '请选择有效的起止日期。' : '暂无有效周期快照，请选择其他时段。'}</Callout> : <>
      <Panel title="用量总览" className="full" action={<small>{ranges[range]} · {sources[source]}</small>}>
        <div className="metrics summary">
          <Metric label="总 Token" value={fmtTokens(u.totalTokens)}>新输入 {fmtTokens(u.inputTokens - u.cachedInputTokens)} · 缓存 {fmtTokens(u.cachedInputTokens)} · 输出 {fmtTokens(u.outputTokens)}</Metric>
          <Metric label="预估费用" value={money(data.total.costUsd)}>缓存已省 {money(data.total.savedUsd)}</Metric>
          <Metric label="缓存命中率" value={fmtPercent(hitRate(u))}>命中 {fmtTokens(u.cachedInputTokens)} tokens</Metric>
          <Metric label="活跃会话 / 轮次" value={`${data.sessions.length} / ${data.total.calls}`}>{data.projects.length} 个项目 · {data.total.toolCalls} 次工具调用</Metric>
        </div>
      </Panel>
      <Panel title="消耗趋势" action={<small>{hourly ? '按小时' : '按天'} · {label}</small>}>
        {data.trend.length ? <AreaChart ariaLabel={`${label}消耗趋势`} height={180} xKey="label" series={[{ key: 'value', label, color: 'var(--lg-brand)' }]}
          data={data.trend.map(t => ({ label: t.label, value: amount(t) }))} valueFormatter={format} tickFormatter={format} /> : <Empty title="暂无用量" />}
      </Panel>
      <Panel title="模型占比">{amount(data.total) > 0 ? <DonutChart key={shape} ariaLabel={`各模型${label}占比`} height={180} centerLabel={label}
        data={slices} showLegend
        centerValueFormatter={format} valueFormatter={format} /> : <Empty title="暂无用量" />}</Panel>
      <Panel title="模型汇总" className="full"><ModelsTable models={data.models} settings={settings} /></Panel>
      <Ranking items={data.projects} {...{ money, amount }} /><Ranking items={data.sessions} {...{ money, amount, inspect }} />
      <GuardianSafetyCard events={overview.safety.events} {...{ normal, bounds, money }} />
    </>}
  </div>
}
