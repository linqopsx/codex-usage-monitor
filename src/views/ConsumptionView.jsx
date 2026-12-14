import { useMemo, useState } from 'react'
import { Group, Stack } from '@lec-space/ui/layout'
import { Button } from '@lec-space/ui/plain-button'
import { Input } from '@lec-space/ui/input'
import { Callout } from '@lec-space/ui/callout'
import { Empty } from '@lec-space/ui/empty'
import { useColorScheme } from '@lec-space/ui/provider'
import { toast } from '@lec-space/ui/toast'
import { AreaChart } from '@lec-space/ui/charts/area'
import { DonutChart } from '@lec-space/ui/charts/donut'
import { Download, Folder, ListOrdered, ShieldCheck } from '@lec-space/icons/ui'
import { Choices, Metric, ModelsTable, Panel } from '../components/Common'
import { ActivityHeatmap } from '../components/ActivityHeatmap'
import { fmtCurrency, fmtDate, fmtPercent, fmtTokens, getRangeBounds, hitRate } from '../utils/format'
import { useI18n } from '../utils/i18n'
import { buildShareCardSvg, renderShareCardPng } from '../utils/shareCard'
import { buildHeatmap, summarize, summarizeGuardian } from '../../backend/consumption.mjs'

async function download(format, source, range, bounds, t) {
  try {
    const params = new URLSearchParams({ format, source, range: 'custom', ...bounds })
    const response = await fetch('/api/export?' + params)
    if (!response.ok) throw new Error(String(response.status))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await response.blob())
    link.download = range === 'all' ? `codex-all-${fmtDate(bounds.to)}.${format}` : `codex-${fmtDate(bounds.from)}-${fmtDate(bounds.to)}.${format}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    toast.success(t(`Exported ${format.toUpperCase()}`, `${format.toUpperCase()} 已导出`))
  } catch (err) { toast.error(t(`Export failed: ${err.message}`, `导出失败：${err.message}`)) }
}

async function downloadShareCard(opts, t) {
  try {
    const svg = buildShareCardSvg(opts)
    let blob, ext = 'png'
    try {
      blob = await renderShareCardPng(svg, 2)
    } catch {
      blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
      ext = 'svg'
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `codex-usage-card-${fmtDate(opts.bounds.to)}.${ext}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    toast.success(t(`Share card exported (${ext.toUpperCase()})`, `分享卡片已导出 (${ext.toUpperCase()})`))
  } catch (err) { toast.error(t(`Card export failed: ${err.message}`, `卡片导出失败：${err.message}`)) }
}

function Ranking({ items, inspect, money, amount }) {
  const { t } = useI18n()
  const sorted = [...items].sort((a, b) => amount(b) - amount(a))
  const Row = inspect ? 'button' : 'div'
  return <Panel title={inspect ? t('Top Sessions', '会话用量排行') : t('Top Workspaces', '项目工作区排行')} icon={inspect ? ListOrdered : Folder}>
    {!items.length && <Empty title={t('No usage data', '暂无用量')} size="sm" />}
    <div className="ranking">{sorted.map((r, i) => {
      const title = r.unknownProject ? t('Unknown workspace', '未知项目') : r.name
      const sub = inspect
        ? t(`${r.calls} turns · ${r.project || 'Unknown workspace'}`, `${r.calls} 轮 · ${r.project || '未知项目'}`)
        : t(`${r.count} sessions · ${r.unknownProject ? 'No workspace path' : r.id}`, `${r.count} 个会话 · ${r.unknownProject ? '无目录路径' : r.id}`)
      return <Row className="session-row" key={r.id}
        onClick={inspect ? () => inspect(r.id) : undefined} title={inspect ? title : (r.unknownProject ? title : r.id)}>
        <small>{i + 1}</small><div className="grow"><b className="truncate">{title}</b>
          <small className="truncate">{sub}</small></div>
        <div className="amount">{fmtTokens(r.usage.totalTokens)}<small>{money(r.costUsd)}</small></div>
      </Row>
    })}</div>
  </Panel>
}

function GuardianSafetyCard({ events, bounds, normal, money }) {
  const { t } = useI18n()
  const { calls, tokens, costUsd } = summarizeGuardian(events, bounds)
  return <Panel title={t('Background Safety Reviews', '后台安全审查')} icon={ShieldCheck} className="full">
    <div className="metrics summary">
      <Metric label={t('Review Calls', '审查调用')} value={calls} />
      <Metric label={t('Total Tokens', '总 Token')} value={fmtTokens(tokens)} />
      <Metric label={t('Est. Cost', '预估费用')} value={money(costUsd)} />
      <Metric label={t('vs. Normal Tokens', '相对常规 Token')} value={fmtPercent(normal ? 100 * tokens / normal : null)} />
    </div>
    <small>{t('codex-auto-review / Guardian background reviews are tracked separately and excluded from normal ledgers and exports. Ratio is computed against all-source normal tokens in the same window.', 'codex-auto-review / Guardian 后台审查单独统计，不计入常规对话或导出。占比按同一时段全部来源的常规 Token 计算。')}</small>
  </Panel>
}

export function ConsumptionView({ overview, effectiveAccount, settings, inspect }) {
  const { t, isEn } = useI18n()
  const dark = useColorScheme().resolvedColorScheme === 'dark'
  const ranges = {
    cycle5h: t('5h Cycle', '当前5h'), cycle7d: t('Weekly', '当前周'), today: t('Today', '今天'),
    '7d': t('7d', '7天'), '14d': t('14d', '14天'), '30d': t('30d', '30天'), all: t('All', '全部'), custom: t('Custom', '自定义')
  }
  const sources = { all: t('All', '全部'), vscode: 'Desktop', terminal: 'CLI', subagent: t('Subagent', '子代理') }
  const [range, setRange] = useState('7d')
  const [source, setSource] = useState('all')
  const [metric, setMetric] = useState('tokens')
  const [start, setStart] = useState(() => fmtDate(overview.now - 6 * 86400000))
  const [end, setEnd] = useState(() => fmtDate(overview.now))
  const bounds = useMemo(() => getRangeBounds(range, effectiveAccount || overview.account, start, end, overview.now), [range, effectiveAccount, overview, start, end])
  const hourly = range === 'today' || range === 'cycle5h'
  const data = useMemo(() => bounds && summarize(overview.sessions, bounds, source, hourly), [overview, bounds, source, hourly])
  const heatmap = useMemo(() => buildHeatmap(overview.sessions, overview.now, 52, source), [overview.sessions, overview.now, source])
  const selectDate = date => {
    setStart(date)
    setEnd(date)
    setRange('custom')
  }
  const normal = useMemo(() => {
    if (!bounds) return 0
    if (source === 'all') return data.total.usage.totalTokens
    return overview.sessions.reduce((sum, s) => sum + s.turns.reduce((n, turn) => {
      const at = Date.parse(turn.updatedAt)
      return n + (at >= bounds.from && at <= bounds.to ? turn.usage.totalTokens : 0)
    }, 0), 0)
  }, [overview, bounds, source, data])
  const money = n => fmtCurrency(n, settings)
  const amount = item => metric === 'tokens' ? item.usage.totalTokens : item.costUsd
  const format = metric === 'tokens' ? fmtTokens : money
  const u = data?.total.usage
  const label = metric === 'tokens' ? 'Tokens' : t('Cost', '费用')
  const slices = data?.models.map(m => ({ key: m.model, label: m.model, value: amount(m) }))
  const shape = slices?.map(s => `${s.key}:${s.value > amount(data.total) / 2}`).join('|')
  return <div className="dashboard">
    <Panel className="full"><Stack gap="sm">
      <Choices label={t('Time range', '时间区间')} items={ranges} value={range} onChange={setRange} />
      {range === 'custom' && <Group>
        <Input type="date" aria-label={t('Start date', '开始日期')} value={start} onValueChange={setStart} />{t('to', '至')}
        <Input type="date" aria-label={t('End date', '结束日期')} value={end} onValueChange={setEnd} />
      </Group>}
      <Group justify="between" gap={6}>
        <Group gap={6}><Choices label={t('Source', '来源')} items={sources} value={source} onChange={setSource} />
          <Choices label={t('Chart metric', '图表指标')} items={{ tokens: 'Tokens', cost: t('Cost', '费用') }} value={metric} onChange={setMetric} /></Group>
        <Group gap={4}>
          <Button size="sm" variant="secondary" disabled={!bounds || !data} icon={<Download size={14} />}
            onClick={() => downloadShareCard({ data, range, rangeLabel: ranges[range], sourceLabel: sources[source], bounds, settings, dark, isEn }, t)}>
            {t('Share Card', '分享卡片')}
          </Button>
          {['csv', 'json'].map(f => <Button key={f} size="sm" disabled={!bounds} icon={<Download size={14} />}
            onClick={() => download(f, source, range, bounds, t)}>{f.toUpperCase()}</Button>)}
        </Group>
      </Group>
    </Stack></Panel>
    {!bounds ? <Callout className="full" tone="warning">{range === 'custom' ? t('Please choose a valid date range.', '请选择有效的起止日期。') : t('No active quota window snapshot available. Choose another range.', '暂无有效周期快照，请选择其他时段。')}</Callout> : <>
      <Panel title={t('Usage Summary', '用量总览')} className="full" action={<small>{ranges[range]} · {sources[source]}</small>}>
        <div className="metrics summary">
          <Metric label={t('Total Tokens', '总 Token')} value={fmtTokens(u.totalTokens)}>
            {t(`Uncached ${fmtTokens(Math.max(0, u.inputTokens - u.cachedInputTokens))} · Cached ${fmtTokens(u.cachedInputTokens)} · Out ${fmtTokens(u.outputTokens)}`,
              `新输入 ${fmtTokens(Math.max(0, u.inputTokens - u.cachedInputTokens))} · 缓存 ${fmtTokens(u.cachedInputTokens)} · 输出 ${fmtTokens(u.outputTokens)}`)}
          </Metric>
          <Metric label={t('Est. Cost', '预估费用')} value={money(data.total.costUsd)}>{t(`Cache saved ${money(data.total.savedUsd)}`, `缓存已省 ${money(data.total.savedUsd)}`)}</Metric>
          <Metric label={t('Cache Hit Rate', '缓存命中率')} value={fmtPercent(hitRate(u))}>{t(`${fmtTokens(u.cachedInputTokens)} cached tokens`, `命中 ${fmtTokens(u.cachedInputTokens)} tokens`)}</Metric>
          <Metric label={t('Sessions / Turns', '活跃会话 / 轮次')} value={`${data.sessions.length} / ${data.total.calls}`}>
            {t(`${data.projects.length} workspaces · ${data.total.toolCalls} tool calls`, `${data.projects.length} 个项目 · ${data.total.toolCalls} 次工具调用`)}
          </Metric>
        </div>
      </Panel>
      <ActivityHeatmap heatmap={heatmap} settings={settings} onSelectDate={selectDate}
        selectedDate={range === 'custom' && start === end ? start : null} />
      <Panel title={t('Usage Trend', '消耗趋势')} action={<small>{hourly ? t('Hourly', '按小时') : t('Daily', '按天')} · {label}</small>}>
        {data.trend.length ? <AreaChart ariaLabel={t(`${label} trend`, `${label}消耗趋势`)} height={180} xKey="label" series={[{ key: 'value', label, color: 'var(--lg-brand)' }]}
          data={data.trend.map(item => ({ label: item.label, value: amount(item) }))} showDataTableToggle={false} valueFormatter={format} tickFormatter={format} /> : <Empty title={t('No usage data', '暂无用量')} />}
      </Panel>
      <Panel title={t('Model Share', '模型占比')}>{amount(data.total) > 0 ? <DonutChart key={shape} ariaLabel={t(`${label} by model`, `各模型${label}占比`)} height={180} centerLabel={label}
        data={slices} showLegend showDataTableToggle={false}
        centerValueFormatter={format} valueFormatter={format} /> : <Empty title={t('No usage data', '暂无用量')} />}</Panel>
      <Panel title={t('Model Summary', '模型汇总')} className="full"><ModelsTable models={data.models} settings={settings} /></Panel>
      <Ranking items={data.projects} {...{ money, amount }} /><Ranking items={data.sessions} {...{ money, amount, inspect }} />
      <GuardianSafetyCard events={overview.safety.events} {...{ normal, bounds, money }} />
    </>}
  </div>
}
