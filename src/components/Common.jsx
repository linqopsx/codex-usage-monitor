import { Card } from '@lec-space/ui/plain-card'
import { Group } from '@lec-space/ui/layout'
import { SegmentedControl } from '@lec-space/ui/segmented-control'
import { Tooltip, TooltipTrigger, TooltipContent } from '@lec-space/ui/tooltip'
import { Empty } from '@lec-space/ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@lec-space/ui/table'
import { exact, fmtCurrency, fmtPercent, hitRate } from '../utils/format'

export function Panel({ title, action, icon: Icon, children, className = '' }) {
  return <Card padding="none" className={'panel ' + className}>
    {title && <Group gap={6} justify="between" className="panel-heading">
      <h2>{Icon && <Icon size={15} />}{title}</h2>{action}
    </Group>}
    {children}
  </Card>
}

export function Choices({ label, items, value, onChange, size = 'sm' }) {
  return <div className="choices"><SegmentedControl aria-label={label} size={size} value={value} onValueChange={onChange}
    options={Object.entries(items).map(([value, label]) => ({ value, label }))} /></div>
}

export function Hint({ text, children, className = '', style }) {
  return <Tooltip><TooltipTrigger className={'hint ' + className} style={style}>{children}</TooltipTrigger>
    <TooltipContent className="hint-text">{text}</TooltipContent></Tooltip>
}

export function Metric({ label, value, children }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong><small>{children}</small></div>
}

export function ModelsTable({ models, settings, details = false }) {
  if (!models.length) return <Empty title="暂无模型记录" size="sm" />
  const headings = ['模型', details ? 'API 调用' : '调用轮次', details ? '输入' : '新输入', '缓存读', '输出',
    ...(details ? ['推理'] : []), '缓存率', '预估费用', '缓存节省']
  return <Table compact stickyHeader maxHeight={440} aria-label="模型汇总">
    <TableHeader><TableRow>{headings.map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{models.map(({ model, calls, usage: u, costUsd, savedUsd }) => <TableRow key={model}>
      <TableCell>{model}</TableCell><TableCell>{calls}</TableCell>
      <TableCell>{exact(details ? u.inputTokens : Math.max(0, u.inputTokens - u.cachedInputTokens))}</TableCell>
      <TableCell>{exact(u.cachedInputTokens)}</TableCell><TableCell>{exact(u.outputTokens)}</TableCell>
      {details && <TableCell>{exact(u.reasoningOutputTokens)}</TableCell>}
      <TableCell>{fmtPercent(hitRate(u))}</TableCell><TableCell>{fmtCurrency(costUsd, settings)}</TableCell>
      <TableCell>{fmtCurrency(savedUsd, settings)}</TableCell>
    </TableRow>)}</TableBody>
  </Table>
}
