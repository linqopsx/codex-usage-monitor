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
import { exact, fmtTokens, fmtTps, fmtSec, fmtDuration, fmtPercent, fmtCurrency, fmtDateTime,
  hitRate, speedStatusLabel } from '../utils/format'

const metrics = { total: '总 Token', input: '输入', tps: 'TPS', ttftMs: 'TTFT', cache: '缓存率', costUsd: '费用' }
const columns = [['#', 'number'], ['时间'], ['模型 / Effort'], ['速度 TPS', 'tps'], ['首字 TTFT', 'ttftMs'],
  ['耗时', 'durationMs'], ['总 Token', 'total'], ['输入 / 缓存 / 输出 / 推理'], ['工具'], ['费用', 'costUsd']]

function tokenParts(u) {
  return [u.inputTokens, u.cachedInputTokens, u.outputTokens, u.reasoningOutputTokens].map(exact).join(' / ')
}

function Requests({ turn, steps, money }) {
  const counts = new Map()
  for (const name of turn.toolCalls) counts.set(name, (counts.get(name) || 0) + 1)
  const requests = steps.filter(step => step.turnId === turn.turnId)
  return <TableRow><TableCell colSpan={columns.length} className="expanded">
    <Stack gap="sm">
      <Group><b>工具调用</b>{counts.size ? [...counts].map(([name, count]) =>
        <Tag key={name} size="sm">{name} ×{count}</Tag>) : '无'}</Group>
      <b>API 请求 · {requests.length}</b>
      {requests.length ? <Table compact aria-label={`第 ${turn.number} 轮 API 请求`}>
        <TableHeader><TableRow>{['请求时间', '模型', '输入 / 缓存 / 输出 / 推理', '计费档位', '费用'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{requests.map((step, i) => <TableRow key={step.responseId || i}>
          <TableCell>{fmtDateTime(step.timestamp)}</TableCell><TableCell>{step.model}</TableCell>
          <TableCell>{tokenParts(step.usage)}</TableCell><TableCell>{step.tier}</TableCell><TableCell>{money(step.costUsd)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <small>此轮日志没有逐次请求记录。</small>}
    </Stack>
  </TableCell></TableRow>
}

function TurnsTable({ turns, steps, money }) {
  const [sort, setSort] = useState({ key: 'number', direction: 'desc' })
  const [expanded, setExpanded] = useState(null)
  const rows = [...turns].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return sort.direction === 'asc' ? x - y : y - x
  })
  return <Table compact stickyHeader maxHeight="64vh" aria-label="每轮调用明细">
    <TableHeader><TableRow>{columns.map(([label, key]) => <TableHead key={label} sortable={!!key}
      sortDirection={sort.key === key && sort.direction}
      onSort={() => setSort({ key, direction: sort.key === key && sort.direction === 'desc' ? 'asc' : 'desc' })}>{label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.map(t => {
      const open = expanded === t.turnId
      return <Fragment key={t.turnId}>
        <TableRow interactive selected={open} onClick={() => setExpanded(open ? null : t.turnId)}>
          <TableCell><button className="disclosure" aria-expanded={open}>{open ? '▾' : '▸'} #{t.number}</button></TableCell>
          <TableCell>{fmtDateTime(t.updatedAt)}</TableCell>
          <TableCell>{t.model} {t.reasoningEffort && <Tag size="sm">{t.reasoningEffort}</Tag>}</TableCell>
          <TableCell title={t.tps == null ? speedStatusLabel(t.speedStatus) : undefined}>{fmtTps(t.tps)}</TableCell>
          <TableCell>{fmtSec(t.ttftMs)}</TableCell><TableCell>{fmtDuration(t.durationMs)}</TableCell>
          <TableCell>{exact(t.total)}</TableCell><TableCell>{tokenParts(t.usage)}</TableCell>
          <TableCell>{t.toolCallCount}</TableCell><TableCell>{money(t.costUsd)}</TableCell>
        </TableRow>
        {open && <Requests turn={t} steps={steps} money={money} />}
      </Fragment>
    })}</TableBody>
  </Table>
}

export function DetailsView({ detail, session, settings, refresh }) {
  const [mode, setMode] = useState('turns')
  const [model, setModel] = useState('all')
  const [metric, setMetric] = useState('total')
  if (!session) return <Empty title="暂无会话" />
  if (detail?.error) return <Callout tone="danger" action={<Button onClick={refresh}>重试</Button>}>{detail.error}</Callout>
  if (!detail) return <Empty title="正在获取调用明细…" />
  const { models, steps, turns } = detail.data
  const matches = t => model === 'all' || t.model === model
  const rows = turns.map((t, i) => ({ ...t, number: i + 1, input: t.usage.inputTokens,
    total: t.usage.totalTokens, cache: hitRate(t.usage) })).filter(matches)
  const chart = rows.map(t => ({ name: `#${t.number}`, value: t[metric] })).filter(d => d.value != null)
  const money = n => fmtCurrency(n, settings)
  const format = ({ cache: fmtPercent, ttftMs: fmtSec, tps: fmtTps, costUsd: money })[metric] || fmtTokens
  return <Stack gap="sm">
    <Group justify="between" gap={6}>
      <Choices label="明细视图" value={mode} onChange={setMode} items={{ turns: `按轮查看 (${rows.length})`, models: '模型汇总' }} />
      <Select size="sm" aria-label="筛选模型" value={model} onValueChange={v => setModel(v || 'all')}
        options={[{ value: 'all', label: '全部模型' }, ...models.map(m => ({ value: m.model, label: m.model }))]} />
    </Group>
    {mode === 'models' ? <Panel title="模型总汇总"><ModelsTable details models={models.filter(matches)} settings={settings} /></Panel> : <>
      <Panel title="会话走势" action={<Choices label="走势指标" value={metric} items={metrics} onChange={setMetric} />}>
        {chart.length ? <LineChart xKey="name" data={chart} height={170} ariaLabel={`${metrics[metric]}走势`}
          series={[{ key: 'value', label: metrics[metric], color: 'var(--lg-brand)' }]} tickFormatter={format} valueFormatter={format} /> :
          <Empty title="暂无有效记录" size="sm" />}
      </Panel>
      <Panel title="调用明细" action={<small>点击一行查看工具和 API 请求</small>}>
        <TurnsTable turns={rows} steps={steps} money={money} />
      </Panel>
    </>}
  </Stack>
}
