import { Fragment, useState } from 'react'
import { Group, Stack, SimpleGrid } from '@lec-space/ui/layout'
import { GroupBox, FormRow } from '@lec-space/ui/group-box'
import { Button } from '@lec-space/ui/plain-button'
import { Switch } from '@lec-space/ui/plain-switch'
import { ColorPicker } from '@lec-space/ui/color-picker'
import { NumberInput } from '@lec-space/ui/number-input'
import { Tag } from '@lec-space/ui/tag'
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@lec-space/ui/table'
import { Choices, Panel } from '../components/Common'
import { fmtDuration } from '../utils/format'

const swatches = ['#3b96ff', '#6565ed', '#a764ef', '#eb527a', '#ed8826', '#15a96e', '#05a4ac']
const fields = { input: '输入', cachedInput: '缓存读', output: '输出' }
const numberFormat = { maximumFractionDigits: 6, useGrouping: false }

function Appearance({ settings, updateSettings, paused, setPaused }) {
  const [color, setColor] = useState(settings.accentColor)
  const row = (label, key, items) => <FormRow className="setting" label={label}>
    <Choices label={label} items={items} value={String(settings[key])}
      onChange={v => updateSettings({ [key]: key === 'refreshInterval' ? Number(v) : v })} />
  </FormRow>
  return <div className="dashboard">
    <GroupBox title="显示与刷新">
      {row('外观主题', 'theme', { dark: '深色', light: '浅色', system: '跟随系统' })}
      {row('界面字号', 'fontScale', { sm: '紧凑', md: '标准', lg: '大' })}
      {row('额度展示偏好', 'quotaDisplayMode', { remaining: '优先显示剩余', used: '优先显示已用' })}
      <FormRow className="setting" label="自动刷新">
        <Switch size="sm" aria-label="自动刷新" checked={!paused} onCheckedChange={on => setPaused(!on)} />
      </FormRow>
      {row('刷新间隔', 'refreshInterval', { 3: '3秒', 5: '5秒', 10: '10秒', 30: '30秒', 60: '60秒' })}
      <FormRow className="setting" label="首次保活自动弹侧栏窗"
        description="Codex 首次拉起监控服务时，自动在屏幕右侧打开 420px 独立贴边小窗（已打开时不重复弹）">
        <Switch size="sm" aria-label="首次保活自动弹侧栏窗" checked={settings.autoOpenDocked}
          onCheckedChange={autoOpenDocked => updateSettings({ autoOpenDocked })} />
      </FormRow>
    </GroupBox>
    <GroupBox title="品牌强调色">
      <FormRow className="setting" label="当前颜色" description={settings.accentColor}>
        <Group gap="sm">{swatches.map(hex => <button key={hex} className="swatch" style={{ background: hex }}
          aria-label={hex} aria-pressed={settings.accentColor === hex} onClick={() => {
            setColor(hex)
            updateSettings({ accentColor: hex })
          }} />)}</Group>
      </FormRow>
      <FormRow className="setting" label="自定义">
        <Stack><ColorPicker aria-label="自定义颜色" value={color} onValueChange={setColor} swatches={[]} bordered={false} />
          <Button disabled={!/^#[a-f\d]{6}$/i.test(color) || color === settings.accentColor}
            onClick={() => updateSettings({ accentColor: color })}>应用颜色</Button></Stack>
      </FormRow>
    </GroupBox>
  </div>
}

function rates(r) {
  return r ? Object.keys(fields).map(k => r[k]).join(' / ') : '—'
}

function Pricing({ settings, overview, updateSettings }) {
  const [rate, setRate] = useState(settings.exchangeRate)
  const [draft, setDraft] = useState(null)
  async function save(id, values) {
    const pricingOverrides = { ...settings.pricingOverrides }
    if (values) pricingOverrides[id] = { ...pricingOverrides[id], ...values }
    else delete pricingOverrides[id]
    if (await updateSettings({ pricingOverrides })) setDraft(null)
  }
  return <Stack gap="sm">
    <GroupBox title="费用换算">
      <FormRow className="setting" label="结算币种"><Choices label="结算币种" items={{ CNY: '人民币 CNY ¥', USD: '美元 USD $' }}
        value={settings.currency} onChange={currency => updateSettings({ currency })} /></FormRow>
      <FormRow className="setting" label="USD → CNY 汇率"><Group>
        <NumberInput aria-label="美元兑人民币汇率" min={.01} max={10000} step={.01} format={numberFormat} value={rate} onValueChange={setRate} />
        <Button disabled={rate == null || rate === settings.exchangeRate} onClick={() => updateSettings({ exchangeRate: rate })}>保存</Button>
      </Group></FormRow>
    </GroupBox>
    <Panel title="模型单价" action={<small>输入 / 缓存读 / 输出 · USD $ / 1M Token</small>}>
      <small>自定义单价同时应用于短、长上下文。恢复默认会移除面板覆盖，重新使用本地配置或内置价格。</small>
      <Table compact stickyHeader maxHeight="62vh" aria-label="模型单价表">
        <TableHeader><TableRow>{['模型', '短上下文', '长上下文', '操作'].map(k => <TableHead key={k}>{k}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{overview.pricingCatalog.map(m => <Fragment key={m.id}>
          <TableRow>
            <TableCell>{m.id} {m.estimated && <Tag size="sm" tone="warning">估算</Tag>}
              {m.source === 'override' && <Tag size="sm" tone="brand">自定义</Tag>}</TableCell>
            <TableCell>{rates(m.short)}</TableCell><TableCell>{rates(m.long)}</TableCell>
            <TableCell><Group wrap="nowrap">
              <Button size="sm" onClick={() => setDraft({ id: m.id, values: Object.fromEntries(Object.keys(fields).map(k => [k, m.short[k]])) })}>编辑</Button>
              {settings.pricingOverrides[m.id] && <Button size="sm" onClick={() => save(m.id, null)}>恢复默认</Button>}
            </Group></TableCell>
          </TableRow>
          {draft?.id === m.id && <TableRow><TableCell className="expanded" colSpan={4}>
            <Stack className="editor"><SimpleGrid cols={{ base: 1, sm: 3 }}>
              {Object.entries(fields).map(([k, label]) => <Stack key={k} gap="xs">{label}
                <NumberInput fullWidth aria-label={label} min={0} max={1e6} step={.01} format={numberFormat} value={draft.values[k]}
                  onValueChange={v => setDraft(old => ({ ...old, values: { ...old.values, [k]: v } }))} />
              </Stack>)}
            </SimpleGrid>
              <Group><Button variant="primary" disabled={Object.values(draft.values).some(v => v == null)} onClick={() => save(m.id, draft.values)}>保存单价</Button>
                <Button onClick={() => setDraft(null)}>取消</Button></Group>
            </Stack>
          </TableCell></TableRow>}
        </Fragment>)}</TableBody>
      </Table>
    </Panel>
  </Stack>
}

function Service({ overview: o, rescan, shutdown }) {
  const [confirm, setConfirm] = useState(false)
  const diagnostics = { 'Codex 日志目录': o.codexHome, 已扫描文件数: o.totalFiles, 有效会话数: o.sessions.length,
    安全审查记录数: o.safety.totalCalls, 上次扫描耗时: `${o.scanMs} ms`, 跳过文件数: o.skipped, 服务运行时长: fmtDuration(o.uptimeSec * 1000) }
  return <div className="dashboard">
    <GroupBox title="日志诊断">{Object.entries(diagnostics).map(([label, value]) =>
      <FormRow key={label} label={label} className="setting"><span className="path">{value}</span></FormRow>)}</GroupBox>
    <GroupBox title="本地服务">
      <FormRow label="重建索引" className="setting"><Button onClick={rescan}>强制全量重扫</Button></FormRow>
      <FormRow label="停止服务" description="所有监控窗口将断开连接。" className="setting">
        {confirm ? <Group><Button onClick={() => setConfirm(false)}>取消</Button><Button variant="destructive" onClick={shutdown}>确认停止</Button></Group> :
          <Button variant="destructive" onClick={() => setConfirm(true)}>停止本地监控服务</Button>}
      </FormRow>
    </GroupBox>
  </div>
}

export function SettingsView(props) {
  const [tab, setTab] = useState('general')
  const Tab = { general: Appearance, prices: Pricing, logs: Service }[tab]
  return <Stack gap="sm">
    <Choices label="控制中心" items={{ general: '常规与外观', prices: '费用与单价', logs: '日志与服务' }} value={tab} onChange={setTab} />
    <Tab {...props} />
  </Stack>
}
