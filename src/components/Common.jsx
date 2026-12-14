import { Card } from '@lec-space/ui/plain-card'
import { Group } from '@lec-space/ui/layout'
import { SegmentedControl } from '@lec-space/ui/segmented-control'
import { Tooltip, TooltipTrigger, TooltipContent } from '@lec-space/ui/tooltip'
import { Empty } from '@lec-space/ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@lec-space/ui/table'
import { fmtCurrency, fmtPercent, hitRate } from '../utils/format'
import { useI18n } from '../utils/i18n'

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
  const { t, exact } = useI18n()
  if (!models.length) return <Empty title={t('No model records', '暂无模型记录')} size="sm" />
  const headings = [
    t('Model', '模型'),
    details ? t('API Calls', 'API 调用') : t('Turns', '调用轮次'),
    details ? t('Input', '输入') : t('Uncached', '新输入'),
    t('Cached', '缓存读'),
    t('Output', '输出'),
    ...(details ? [t('Reasoning', '推理')] : []),
    t('Cache Hit', '缓存率'),
    t('Est. Cost', '预估费用'),
    t('Saved', '缓存节省')
  ]
  return <Table compact stickyHeader maxHeight={440} aria-label={t('Model summary', '模型汇总')}>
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
