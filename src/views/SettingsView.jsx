import { Fragment, useEffect, useRef, useState } from 'react'
import { Group, Stack, SimpleGrid } from '@lec-space/ui/layout'
import { GroupBox, FormRow } from '@lec-space/ui/group-box'
import { Button } from '@lec-space/ui/plain-button'
import { Callout } from '@lec-space/ui/callout'
import { Input } from '@lec-space/ui/input'
import { Switch } from '@lec-space/ui/plain-switch'
import { ColorPicker } from '@lec-space/ui/color-picker'
import { NumberInput } from '@lec-space/ui/number-input'
import { Tag } from '@lec-space/ui/tag'
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@lec-space/ui/table'
import { Check, Copy, ExternalLink } from '@lec-space/icons/ui'
import { Choices, Panel } from '../components/Common'
import { fmtTime } from '../utils/format'
import { useI18n } from '../utils/i18n'
import { defaultRadarUrl, isCodexResetUrl, validRadarUrl } from '../../backend/reset-radar-url'

const swatches = ['#3b96ff', '#6565ed', '#a764ef', '#eb527a', '#ed8826', '#15a96e', '#05a4ac']
const numberFormat = { maximumFractionDigits: 6, useGrouping: false }

function RadarSettings({ settings, updateSettings, demo }) {
  const { t } = useI18n()
  const isCustom = settings.resetRadarUrl && !isCodexResetUrl(settings.resetRadarUrl)
  const [draft, setDraft] = useState(null)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const raw = draft ?? (isCustom ? settings.resetRadarUrl : '')
  const trimmed = raw.trim()
  const targetUrl = trimmed || defaultRadarUrl
  const invalid = trimmed.length > 0 && !validRadarUrl(trimmed)
  const unchanged = targetUrl === settings.resetRadarUrl
  const effectiveCustom = !isCodexResetUrl(targetUrl)
  const label = t('Enable Tibo Reset Radar', '开启 Tibo 重置雷达')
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
      <FormRow className="setting" label={label} description={effectiveCustom
        ? t('Off by default. Uses your configured custom feed URL via read-only GET — no local data is sent.',
          '默认不联网。开启后读取你已配置的自定义信号源（只读 GET），不上传任何本地数据。')
        : t('Off by default. Uses the public codex-reset.com API (CC BY 4.0) via read-only GET (sends only your system timezone for local peak hours — no logs, prompts, or account data are ever sent).',
          '默认不联网。开启后接入 codex-reset.com 公开 API（CC BY 4.0，只读 GET，仅附带系统时区用于显示高发时段，不上传任何日志、对话或账号数据）。')}>
        <Switch size="sm" aria-label={label} checked={settings.resetRadarEnabled}
          disabled={saving || (!settings.resetRadarEnabled && invalid)}
          onCheckedChange={resetRadarEnabled => {
            if (resetRadarEnabled) {
              setTouched(true)
              if (invalid) return
              // Always bind consent explicitly to the URL displayed to the user so concurrent URL changes cannot hijack consent.
              save({ resetRadarEnabled: true, resetRadarUrl: targetUrl })
            } else {
              save({ resetRadarEnabled: false })
            }
          }} />
      </FormRow>
      <details className="radar-advanced" open={isCustom || undefined}>
        <summary>{t('Advanced: Custom Feed URL', '高级：自定义数据源地址')}
          {isCustom && <Tag size="sm" tone="brand">{t('Custom', '已自定义')}</Tag>}</summary>
        <form className="radar-form" noValidate onSubmit={event => {
          event.preventDefault()
          setTouched(true)
          if (!invalid && !unchanged) save({ resetRadarUrl: targetUrl })
        }}>
          <Input id="radar-url" aria-label={t('Custom Feed URL', '自定义数据源地址')} type="url" autoComplete="off" spellCheck={false}
            placeholder={t('Leave blank to use codex-reset.com', '留空即默认接入 codex-reset.com')}
            value={raw} disabled={saving} invalid={touched && invalid}
            aria-describedby={touched && invalid ? 'radar-error' : undefined}
            onChange={event => setDraft(event.target.value)} onBlur={() => setTouched(true)} />
          <Group gap={6}>
            <Button type="submit" disabled={saving || invalid || unchanged}>{t('Save', '保存')}</Button>
            {isCustom && <Button type="button" disabled={saving}
              onClick={() => save({ resetRadarUrl: defaultRadarUrl })}>{t('Use Default', '恢复内置源')}</Button>}
          </Group>
          {touched && invalid && <span id="radar-error" role="alert">{t(
            'Enter an HTTP or HTTPS URL without credentials, up to 512 characters.',
            '请填写不含账号密码的 HTTP 或 HTTPS 地址，最多 512 个字符。')}</span>}
          {demo && <small>{t('Demo always uses simulated signals and stays offline.', '演示模式始终使用模拟信号，不联网。')}</small>}
        </form>
      </details>
    </GroupBox>
  </div>
}

function UpdateSettings({ version, demo }) {
  const { t } = useI18n()
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState(null)
  const [copyState, setCopyState] = useState('idle') // 'idle' | 'copied' | 'failed'
  const abortRef = useRef(null)
  const copyTimerRef = useRef(null)

  useEffect(() => () => {
    abortRef.current?.abort()
    clearTimeout(copyTimerRef.current)
  }, [])

  async function checkUpdates() {
    if (checking || demo) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setChecking(true)
    try {
      const res = await fetch('/api/check-update', { method: 'POST', signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!controller.signal.aborted) setResult(data)
    } catch (err) {
      if (err?.name !== 'AbortError' && !controller.signal.aborted) {
        setResult({ status: 'error', error: { code: 'local' }, releaseUrl: 'https://github.com/linqopsx/codex-usage-monitor/releases' })
      }
    } finally {
      if (abortRef.current === controller) setChecking(false)
    }
  }

  async function copyCommand(command) {
    if (!command) return
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(command)
      setCopyState('copied')
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopyState('idle'), 1800)
    } catch {
      setCopyState('failed')
    }
  }

  const releaseHref = result?.releaseUrl && validRadarUrl(result.releaseUrl)
    ? result.releaseUrl : 'https://github.com/linqopsx/codex-usage-monitor/releases'

  return <div className="full">
    <GroupBox title={t('Version & Updates', '版本与更新')}>
      <FormRow className="setting"
        label={<span className="inline">
          <span>{t('Current Version', '当前版本')}</span>
          {version && <Tag size="sm">v{version}</Tag>}
          {result?.status === 'up_to_date' && !result.error && <Tag size="sm" tone="success">{t('Up to date', '已是最新')}</Tag>}
          {result?.status === 'update_available' && <Tag size="sm" tone="brand">{t(`v${result.latestVersion} available`, `有新版本 v${result.latestVersion}`)}</Tag>}
        </span>}
        description={demo
          ? t('Demo mode stays completely offline and never checks GitHub.', '演示模式完全离线，不连接 GitHub。')
          : t('Manual check only — zero background requests. Clicking checks GitHub Releases via read-only GET.',
            '仅在手动点击时向 GitHub Releases 发起一次只读检查，后台绝不静默联网。')}>
        <Button disabled={checking || demo} onClick={checkUpdates}>
          {checking ? t('Checking…', '检查中…') : t('Check for Updates', '检查更新')}
        </Button>
      </FormRow>
      {result && <div className="update-result">
        {result.status === 'update_available' && <Callout tone="brand">
          <div className="update-body">
            <div className="inline update-head">
              <strong>{t(`New version v${result.latestVersion} is available`, `发现新版本 v${result.latestVersion}`)}</strong>
              <a className="update-link" href={releaseHref} target="_blank" rel="noopener noreferrer">
                <span>{t('Release Notes', '查看更新日志')}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
            {result.upgradeCommand && <div className="update-cmd">
              <code>{result.upgradeCommand}</code>
              <Button size="sm" onClick={() => copyCommand(result.upgradeCommand)}>
                {copyState === 'copied' ? <><Check size={13} /> {t('Copied', '已复制')}</> : <><Copy size={13} /> {t('Copy', '复制命令')}</>}
              </Button>
            </div>}
            {copyState === 'failed' && <small role="alert">{t('Clipboard unavailable — select and copy the command above manually.', '剪贴板不可用，请手动选中上方命令复制。')}</small>}
            <small>{t(
              'Stop Local Monitor (Service & Logs tab) before running a new release tarball. For installed Codex plugins, run git pull and pnpm run install:plugin in your checkout.',
              '运行新版压缩包前请先在「日志与服务」中停止本地监控服务；若已作为 Codex 插件安装，请在仓库目录执行 git pull 与 pnpm run install:plugin 完成升级。'
            )}</small>
          </div>
        </Callout>}
        {result.status === 'up_to_date' && !result.error && <div className="inline update-meta">
          <small>{t(`You're on the latest release (v${result.currentVersion ?? version}).`, `当前已是最新版本（v${result.currentVersion ?? version}）。`)}
            {result.checkedAt ? ` · ${fmtTime(result.checkedAt)}` : ''}</small>
          <a className="update-link" href={releaseHref} target="_blank" rel="noopener noreferrer">
            <span>{t('GitHub Releases', '查看发布页')}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>}
        {result.error && <Callout tone="warning">
          <div className="inline update-head">
            <span>{result.error.code === 'rate_limited'
              ? t('GitHub API rate limit reached. Try again later or open Releases directly.', 'GitHub API 触发频率限制，请稍后重试或直接打开发布页查看。')
              : t('Could not check GitHub Releases right now. Check your network or open Releases directly.', '暂时无法连接 GitHub Releases，请检查网络或直接打开发布页查看。')}</span>
            <a className="update-link" href={releaseHref} target="_blank" rel="noopener noreferrer">
              <span>{t('Releases', '打开发布页')}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </Callout>}
      </div>}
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
    <UpdateSettings version={overview.version} demo={overview.demo} />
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
