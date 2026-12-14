import { Fragment, useState } from 'react'
import { Stack, Group } from '@lec-space/ui/layout'
import { Button } from '@lec-space/ui/plain-button'
import { Select } from '@lec-space/ui/plain-select'
import { Empty } from '@lec-space/ui/empty'
import { Callout } from '@lec-space/ui/callout'
import { Tag } from '@lec-space/ui/tag'
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@lec-space/ui/table'
import { LineChart } from '@lec-space/ui/charts/line'
import { Choices, ModelsTable, Panel } from '../components/Common'
import { fmtTokens, fmtTps, fmtSec, fmtPercent, fmtCurrency, fmtDateTime, hitRate } from '../utils/format'
import { useI18n } from '../utils/i18n'

function tokenParts(u, exact) {
  return [u.inputTokens, u.cachedInputTokens, u.outputTokens, u.reasoningOutputTokens].map(exact).join(' / ')
}

function Requests({ turn, steps, money, colCount }) {
  const { t, exact } = useI18n()
  const counts = new Map()
  for (const name of turn.toolCalls) counts.set(name, (counts.get(name) || 0) + 1)
  const requests = steps.filter(step => step.turnId === turn.turnId)
  return <TableRow><TableCell colSpan={colCount} className="expanded">
    <Stack gap="sm">
      <Group><b>{t('Tool Calls', '工具调用')}</b>{counts.size ? [...counts].map(([name, count]) =>
        <Tag key={name} size="sm">{name} ×{count}</Tag>) : t('None', '无')}</Group>
      <b>{t('API Requests', 'API 请求')} · {requests.length}</b>
      {requests.length ? <Table compact aria-label={t(`Turn #${turn.number} API requests`, `第 ${turn.number} 轮 API 请求`)}>
        <TableHeader><TableRow>{[t('Time', '请求时间'), t('Model', '模型'), t('In / Cache / Out / Reason', '输入 / 缓存 / 输出 / 推理'), t('Tier', '计费档位'), t('Cost', '费用')].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{requests.map((step, i) => <TableRow key={step.responseId || i}>
          <TableCell>{fmtDateTime(step.timestamp)}</TableCell><TableCell>{step.model}</TableCell>
          <TableCell>{tokenParts(step.usage, exact)}</TableCell><TableCell>{step.tier}</TableCell><TableCell>{money(step.costUsd)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <small>{t('No per-step request records found for this turn.', '此轮日志没有逐次请求记录。')}</small>}
    </Stack>
  </TableCell></TableRow>
}

function TurnsTable({ turns, steps, money }) {
  const { t, exact, duration, speedStatus } = useI18n()
  const columns = [
    ['#', 'number'], [t('Time', '时间')], [t('Model / Effort', '模型 / Effort')],
    [t('TPS', '速度 TPS'), 'tps'], [t('TTFT', '首字 TTFT'), 'ttftMs'],
    [t('Duration', '耗时'), 'durationMs'], [t('Total', '总 Token'), 'total'],
    [t('In / Cache / Out / Reason', '输入 / 缓存 / 输出 / 推理')], [t('Tools', '工具')], [t('Cost', '费用'), 'costUsd']
  ]
  const [sort, setSort] = useState({ key: 'number', direction: 'desc' })
  const [expanded, setExpanded] = useState(null)
  const rows = [...turns].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return sort.direction === 'asc' ? x - y : y - x
  })
  return <Table compact stickyHeader maxHeight="64vh" aria-label={t('Per-turn details', '每轮调用明细')}>
    <TableHeader><TableRow>{columns.map(([label, key]) => <TableHead key={label} sortable={!!key}
      sortDirection={sort.key === key && sort.direction}
      onSort={() => setSort({ key, direction: sort.key === key && sort.direction === 'desc' ? 'asc' : 'desc' })}>{label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.map(turn => {
      const open = expanded === turn.turnId
      return <Fragment key={turn.turnId}>
        <TableRow interactive selected={open} onClick={() => setExpanded(open ? null : turn.turnId)}>
          <TableCell><button className="disclosure" aria-expanded={open}>{open ? '▾' : '▸'} #{turn.number}</button></TableCell>
          <TableCell>{fmtDateTime(turn.updatedAt)}</TableCell>
          <TableCell>{turn.model} {turn.reasoningEffort && <Tag size="sm">{turn.reasoningEffort}</Tag>}</TableCell>
          <TableCell title={turn.tps == null ? speedStatus(turn.speedStatus) : undefined}>{fmtTps(turn.tps)}</TableCell>
          <TableCell>{fmtSec(turn.ttftMs)}</TableCell><TableCell>{duration(turn.durationMs)}</TableCell>
          <TableCell>{exact(turn.total)}</TableCell><TableCell>{tokenParts(turn.usage, exact)}</TableCell>
          <TableCell>{turn.toolCallCount}</TableCell><TableCell>{money(turn.costUsd)}</TableCell>
        </TableRow>
        {open && <Requests turn={turn} steps={steps} money={money} colCount={columns.length} />}
      </Fragment>
    })}</TableBody>
  </Table>
}

export function DetailsView({ detail, session, settings, refresh }) {
  const { t } = useI18n()
  const metrics = { total: t('Total', '总 Token'), input: t('Input', '输入'), tps: 'TPS', ttftMs: 'TTFT', cache: t('Cache %', '缓存率'), costUsd: t('Cost', '费用') }
  const [mode, setMode] = useState('turns')
  const [model, setModel] = useState('all')
  const [metric, setMetric] = useState('total')
  if (!session) return <Empty title={t('No active session', '暂无会话')} />
  if (detail?.error) return <Callout tone="danger" action={<Button onClick={refresh}>{t('Retry', '重试')}</Button>}>{detail.error}</Callout>
  if (!detail) return <Empty title={t('Loading turn details…', '正在获取调用明细…')} />
  const { models, steps, turns } = detail.data
  const matches = turn => model === 'all' || turn.model === model
  const rows = turns.map((turn, i) => ({ ...turn, number: i + 1, input: turn.usage.inputTokens,
    total: turn.usage.totalTokens, cache: hitRate(turn.usage) })).filter(matches)
  const chart = rows.map(turn => ({ name: `#${turn.number}`, value: turn[metric] })).filter(d => d.value != null)
  const money = n => fmtCurrency(n, settings)
  const format = ({ cache: fmtPercent, ttftMs: fmtSec, tps: fmtTps, costUsd: money })[metric] || fmtTokens
  return <Stack gap="sm">
    <Group justify="between" gap={6}>
      <Choices label={t('Detail view', '明细视图')} value={mode} onChange={setMode}
        items={{ turns: t(`By Turn (${rows.length})`, `按轮查看 (${rows.length})`), models: t('By Model', '模型汇总') }} />
      <Select size="sm" aria-label={t('Filter model', '筛选模型')} value={model} onValueChange={v => setModel(v || 'all')}
        options={[{ value: 'all', label: t('All Models', '全部模型') }, ...models.map(m => ({ value: m.model, label: m.model }))]} />
    </Group>
    {mode === 'models' ? <Panel title={t('Model Summary', '模型总汇总')}><ModelsTable details models={models.filter(matches)} settings={settings} /></Panel> : <>
      <Panel title={t('Session Trend', '会话走势')} action={<Choices label={t('Trend metric', '走势指标')} value={metric} items={metrics} onChange={setMetric} />}>
        {chart.length ? <LineChart xKey="name" data={chart} height={170} ariaLabel={t(`${metrics[metric]} trend`, `${metrics[metric]}走势`)}
          series={[{ key: 'value', label: metrics[metric], color: 'var(--lg-brand)' }]} showDataTableToggle={false} tickFormatter={format} valueFormatter={format} /> :
          <Empty title={t('No valid records', '暂无有效记录')} size="sm" />}
      </Panel>
      <Panel title={t('Turn Details', '调用明细')} action={<small>{t('Click any row to inspect tools & API steps', '点击一行查看工具和 API 请求')}</small>}>
        <TurnsTable turns={rows} steps={steps} money={money} />
      </Panel>
    </>}
  </Stack>
}
