import { Fragment, useState } from 'react'
import { Group, Stack, SimpleGrid } from '@lec-space/ui/layout'
import { GroupBox, FormRow } from '@lec-space/ui/group-box'
import { Button } from '@lec-space/ui/plain-button'
import { Input } from '@lec-space/ui/input'
import { Switch } from '@lec-space/ui/plain-switch'
import { ColorPicker } from '@lec-space/ui/color-picker'
import { NumberInput } from '@lec-space/ui/number-input'
import { Tag } from '@lec-space/ui/tag'
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@lec-space/ui/table'
import { Choices, Panel } from '../components/Common'
import { useI18n } from '../utils/i18n'
import { defaultRadarUrl, validRadarUrl } from '../../backend/reset-radar-url'

const swatches = ['#3b96ff', '#6565ed', '#a764ef', '#eb527a', '#ed8826', '#15a96e', '#05a4ac']
const numberFormat = { maximumFractionDigits: 6, useGrouping: false }

function RadarSettings({ settings, updateSettings, demo }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(null)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const url = draft ?? settings.resetRadarUrl
  const invalid = !validRadarUrl(url)
  const label = t('Enable online checks', '开启联网验证')
  async function save(patch) {
    if (saving) return
    setSaving(true)
    try {
      if (await updateSettings(patch) && 'resetRadarUrl' in patch) {
        setDraft(null)
        setTouched(false)
      }
    } finally { setSaving(false) }
  }
  return <div className="full">
    <GroupBox title={t('Tibo Reset Radar (Opt-in)', 'Tibo 重置雷达（可选联网）')}>
      <FormRow className="setting" label={label} description={t(
        'Off by default. When enabled, the local server only sends a GET request for public JSON. No account, session or usage data is sent.',
        '默认不联网。开启后，本地服务仅通过 GET 读取公开 JSON，不发送账号、会话或用量数据。')}>
        <Switch size="sm" aria-label={label} checked={settings.resetRadarEnabled}
          disabled={saving || (!settings.resetRadarEnabled && (invalid || url !== settings.resetRadarUrl))}
          onCheckedChange={resetRadarEnabled => save({ resetRadarEnabled })} />
      </FormRow>
      <form className="radar-form" noValidate onSubmit={event => {
        event.preventDefault()
        setTouched(true)
        if (!invalid && url !== settings.resetRadarUrl) save({ resetRadarUrl: url })
      }}>
        <label htmlFor="radar-url">{t('Feed URL', '数据源地址')}</label>
        <Input id="radar-url" type="url" autoComplete="off" spellCheck={false} value={url} disabled={saving}
          invalid={touched && invalid} aria-describedby={touched && invalid ? 'radar-error' : undefined}
          onChange={event => setDraft(event.target.value)} onBlur={() => setTouched(true)} />
        <Group gap={6}>
          <Button type="submit" disabled={saving || url === settings.resetRadarUrl}>{t('Save', '保存')}</Button>
          <Button type="button" disabled={saving || (url === defaultRadarUrl && settings.resetRadarUrl === defaultRadarUrl)}
            onClick={() => save({ resetRadarUrl: defaultRadarUrl })}>{t('Reset to default', '恢复默认')}</Button>
        </Group>
        {touched && invalid && <span id="radar-error" role="alert">{t(
          'Enter an HTTP or HTTPS URL without credentials, up to 512 characters.',
          '请填写不含账号密码的 HTTP 或 HTTPS 地址，最多 512 个字符。')}</span>}
        {demo && <small>{t('Demo always uses simulated signals and stays offline.', '演示模式始终使用模拟信号，不联网。')}</small>}
      </form>
    </GroupBox>
  </div>
}

function Appearance({ settings, updateSettings, paused, setPaused, overview }) {
  const { t } = useI18n()
  const [color, setColor] = useState(settings.accentColor)
  const numericKeys = new Set(['refreshInterval', 'lowQuotaAlertPercent'])
  const row = (label, key, items) => <FormRow className="setting" label={label}>
    <Choices label={label} items={items} value={String(settings[key] ?? 0)}
      onChange={v => updateSettings({ [key]: numericKeys.has(key) ? Number(v) : v })} />
  </FormRow>
  return <div className="dashboard">
    <GroupBox title={t('Display & Refresh', '显示与刷新')}>
      {row(t('Language', '界面语言'), 'locale', { auto: t('Auto', '自动'), en: 'English', 'zh-CN': '中文' })}
      {row(t('Theme', '外观主题'), 'theme', { dark: t('Dark', '深色'), light: t('Light', '浅色'), system: t('System', '跟随系统') })}
      {row(t('Font Size', '界面字号'), 'fontScale', { sm: t('Compact', '紧凑'), md: t('Default', '标准'), lg: t('Large', '大') })}
      {row(t('Quota Display', '额度展示偏好'), 'quotaDisplayMode', { remaining: t('Remaining', '优先显示剩余'), used: t('Used', '优先显示已用') })}
      {row(t('Low-Quota Alert', '低配额预警阈值'), 'lowQuotaAlertPercent', { 0: t('Off', '关闭'), 10: '10%', 20: '20%', 30: '30%' })}
      <FormRow className="setting" label={t('Auto Refresh', '自动刷新')}>
        <Switch size="sm" aria-label={t('Auto Refresh', '自动刷新')} checked={!paused} onCheckedChange={on => setPaused(!on)} />
      </FormRow>
      {row(t('Refresh Interval', '刷新间隔'), 'refreshInterval', { 3: t('3s', '3秒'), 5: t('5s', '5秒'), 10: t('10s', '10秒'), 30: t('30s', '30秒'), 60: t('60s', '60秒') })}
      <FormRow className="setting" label={t('Auto-open side dock on startup', '首次保活自动弹侧栏窗')}
        description={t('Open a 420px docked companion window on the right edge when Codex starts the monitor service.', 'Codex 首次拉起监控服务时，自动在屏幕右侧打开 420px 独立贴边小窗（已打开时不重复弹）')}>
        <Switch size="sm" aria-label={t('Auto-open side dock on startup', '首次保活自动弹侧栏窗')} checked={settings.autoOpenDocked}
          onCheckedChange={autoOpenDocked => updateSettings({ autoOpenDocked })} />
      </FormRow>
    </GroupBox>
    <GroupBox title={t('Accent Color', '品牌强调色')}>
      <FormRow className="setting" label={t('Current Color', '当前颜色')} description={settings.accentColor}>
        <Group gap="sm">{swatches.map(hex => <button key={hex} className="swatch" style={{ background: hex }}
          aria-label={hex} aria-pressed={settings.accentColor === hex} onClick={() => {
            setColor(hex)
            updateSettings({ accentColor: hex })
          }} />)}</Group>
      </FormRow>
      <FormRow className="setting" label={t('Custom', '自定义')}>
        <Stack><ColorPicker aria-label={t('Custom color', '自定义颜色')} value={color} onValueChange={setColor} swatches={[]} bordered={false} />
          <Button disabled={!/^#[a-f\d]{6}$/i.test(color) || color === settings.accentColor}
            onClick={() => updateSettings({ accentColor: color })}>{t('Apply Color', '应用颜色')}</Button></Stack>
      </FormRow>
    </GroupBox>
    <RadarSettings {...{ settings, updateSettings, demo: overview.demo }} />
  </div>
}

function Pricing({ settings, overview, updateSettings }) {
  const { t } = useI18n()
  const fields = { input: t('Input', '输入'), cachedInput: t('Cached Read', '缓存读'), output: t('Output', '输出') }
  const rates = r => (r ? Object.keys(fields).map(k => r[k]).join(' / ') : '—')
  const [rate, setRate] = useState(settings.exchangeRate)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  async function save(id, values) {
    if (saving) return
    setSaving(true)
    try {
      const pricingOverrides = { ...settings.pricingOverrides }
      if (values) pricingOverrides[id] = { ...pricingOverrides[id], ...values }
      else delete pricingOverrides[id]
      if (await updateSettings({ pricingOverrides })) setDraft(cur => (cur?.id === id ? null : cur))
    } finally { setSaving(false) }
  }
  return <Stack gap="sm">
    <GroupBox title={t('Currency Conversion', '费用换算')}>
      <FormRow className="setting" label={t('Display Currency', '结算币种')}><Choices label={t('Display Currency', '结算币种')}
        items={{ USD: 'USD $', CNY: t('CNY ¥', '人民币 CNY ¥') }}
        value={settings.currency} onChange={currency => updateSettings({ currency })} /></FormRow>
      <FormRow className="setting" label={t('USD → CNY Rate', 'USD → CNY 汇率')}><Group>
        <NumberInput aria-label={t('USD to CNY exchange rate', '美元兑人民币汇率')} min={.01} max={10000} step={.01} format={numberFormat} value={rate} onValueChange={setRate} />
        <Button disabled={rate == null || rate === settings.exchangeRate} onClick={() => updateSettings({ exchangeRate: rate })}>{t('Save', '保存')}</Button>
      </Group></FormRow>
    </GroupBox>
    <Panel title={t('Model Pricing', '模型单价')} action={<small>{t('In / Cached / Out · USD $ / 1M Tokens', '输入 / 缓存读 / 输出 · USD $ / 1M Token')}</small>}>
      <small>{t('Custom overrides apply to both short and long context tiers. Reset removes overrides and restores built-in pricing.', '自定义单价同时应用于短、长上下文。恢复默认会移除面板覆盖，重新使用本地配置或内置价格。')}</small>
      <Table compact stickyHeader maxHeight="62vh" aria-label={t('Model pricing table', '模型单价表')}>
        <TableHeader><TableRow>{[t('Model', '模型'), t('Short Context', '短上下文'), t('Long Context', '长上下文'), t('Action', '操作')].map(k => <TableHead key={k}>{k}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{overview.pricingCatalog.map(m => <Fragment key={m.id}>
          <TableRow>
            <TableCell>{m.id} {m.estimated && <Tag size="sm" tone="warning">{t('Est.', '估算')}</Tag>}
              {m.source === 'override' && <Tag size="sm" tone="brand">{t('Custom', '自定义')}</Tag>}</TableCell>
            <TableCell>{rates(m.short)}</TableCell><TableCell>{rates(m.long)}</TableCell>
            <TableCell><Group wrap="nowrap">
              <Button size="sm" onClick={() => setDraft({ id: m.id, values: Object.fromEntries(Object.keys(fields).map(k => [k, m.short[k]])) })}>{t('Edit', '编辑')}</Button>
              {settings.pricingOverrides[m.id] && <Button size="sm" onClick={() => save(m.id, null)}>{t('Reset', '恢复默认')}</Button>}
            </Group></TableCell>
          </TableRow>
          {draft?.id === m.id && <TableRow><TableCell className="expanded" colSpan={4}>
            <Stack className="editor"><SimpleGrid cols={{ base: 1, sm: 3 }}>
              {Object.entries(fields).map(([k, label]) => <Stack key={k} gap="xs">{label}
                <NumberInput fullWidth aria-label={label} min={0} max={1e6} step={.01} format={numberFormat} value={draft.values[k]}
                  onValueChange={v => setDraft(old => ({ ...old, values: { ...old.values, [k]: v } }))} />
              </Stack>)}
            </SimpleGrid>
              <Group><Button variant="primary" disabled={Object.values(draft.values).some(v => v == null)} onClick={() => save(m.id, draft.values)}>{t('Save Pricing', '保存单价')}</Button>
                <Button onClick={() => setDraft(null)}>{t('Cancel', '取消')}</Button></Group>
            </Stack>
          </TableCell></TableRow>}
        </Fragment>)}</TableBody>
      </Table>
    </Panel>
  </Stack>
}

function Service({ overview: o, rescan, shutdown }) {
  const { t, duration } = useI18n()
  const [confirm, setConfirm] = useState(false)
  const diagnostics = {
    [t('Codex Log Directory', 'Codex 日志目录')]: o.codexHome,
    [t('Scanned Files', '已扫描文件数')]: o.totalFiles,
    [t('Valid Sessions', '有效会话数')]: o.sessions.length,
    [t('Safety Review Calls', '安全审查记录数')]: o.safety.totalCalls,
    [t('Last Scan Latency', '上次扫描耗时')]: `${o.scanMs} ms`,
    [t('Incremental Tail Parses', '增量尾部解析次数')]: o.incrementalFiles ?? 0,
    [t('Skipped Files', '跳过文件数')]: o.skipped,
    [t('Server Uptime', '服务运行时长')]: duration(o.uptimeSec * 1000)
  }
  return <div className="dashboard">
    <GroupBox title={t('Scanner Diagnostics', '日志诊断')}>{Object.entries(diagnostics).map(([label, value]) =>
      <FormRow key={label} label={label} className="setting"><span className="path">{value}</span></FormRow>)}</GroupBox>
    <GroupBox title={t('Local Service', '本地服务')}>
      <FormRow label={t('Rebuild Index', '重建索引')} className="setting"><Button onClick={rescan}>{t('Force Full Rescan', '强制全量重扫')}</Button></FormRow>
      <FormRow label={t('Stop Service', '停止服务')} description={t('All connected dashboard windows will disconnect.', '所有监控窗口将断开连接。')} className="setting">
        {confirm ? <Group><Button onClick={() => setConfirm(false)}>{t('Cancel', '取消')}</Button><Button variant="destructive" onClick={shutdown}>{t('Confirm Stop', '确认停止')}</Button></Group> :
          <Button variant="destructive" onClick={() => setConfirm(true)}>{t('Stop Local Monitor', '停止本地监控服务')}</Button>}
      </FormRow>
    </GroupBox>
  </div>
}

export function SettingsView(props) {
  const { t } = useI18n()
  const [tab, setTab] = useState('general')
  const Tab = { general: Appearance, prices: Pricing, logs: Service }[tab]
  return <Stack gap="sm">
    <Choices label={t('Settings', '控制中心')} items={{ general: t('General', '常规与外观'), prices: t('Pricing', '费用与单价'), logs: t('Service & Logs', '日志与服务') }} value={tab} onChange={setTab} />
    <Tab {...props} />
  </Stack>
}
