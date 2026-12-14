import { useState } from 'react'
import { GlassTabs } from '@lec-space/ui/tabs'
import { useColorScheme } from '@lec-space/ui/provider'
import { Tag } from '@lec-space/ui/tag'
import { Group } from '@lec-space/ui/layout'
import { IconButton } from '@lec-space/ui/plain-button'
import { Combobox, ComboboxControl, ComboboxInput, ComboboxTrigger, ComboboxContent,
  ComboboxList, ComboboxItem } from '@lec-space/ui/combobox'
import { Moon, Sun, RefreshCw, Search, X, CircleDot, ListOrdered, Settings } from '@lec-space/icons/ui'
import { fmtDate, fmtTokens } from '../utils/format'
import { useI18n } from '../utils/i18n'

function matchesSession({ value, label, keywords = [] }, query) {
  return value === '' || [label, ...keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

function displaySessionName(s, t) {
  if (!s) return ''
  if (!s.unnamed) return s.name
  const kind = s.fallbackKind === 'cli' ? t('CLI', '命令行') : s.fallbackKind === 'subagent' ? t('Subagent', '子代理') : t('Session', '会话')
  return `${kind} ${s.id.slice(-8)}`
}

function SessionPicker({ sessions, auto, pinned, pin }) {
  const { t, source: sourceName } = useI18n()
  const [source, setSource] = useState('all')
  const sources = { all: t('All', '全部'), vscode: 'Desktop', terminal: 'CLI' }
  const groups = { all: sessions, vscode: [], terminal: [] }
  for (const s of sessions) groups[s.source === 'vscode' ? 'vscode' : 'terminal'].push(s)
  const autoName = auto ? displaySessionName(auto, t) : t('No sessions', '暂无会话')
  const follow = t(`Follow active · ${autoName}`, `跟随最新活跃 · ${autoName}`)
  const pinnedSession = pinned ? sessions.find(s => s.id === pinned) : null
  return <div className="picker">
    <div className="grow">
      <Combobox key={pinned || auto?.id || 'empty'} value={pinned} filter={matchesSession} onValueChange={id => pin(id ?? '')}>
        <ComboboxControl size="sm" className="session-control">
          <Search size={14} className="muted" />
          <ComboboxInput className="session-input" aria-label={t('Search sessions', '搜索会话')}
            placeholder={pinnedSession ? displaySessionName(pinnedSession, t) : follow} onFocus={e => e.target.select()} />
          <ComboboxTrigger aria-label={t('Toggle sessions', '展开会话')} />
        </ComboboxControl>
        <ComboboxContent className="session-menu">
          <div role="group" aria-label={t('Session source', '会话来源')} className="inline source-filters">
            {Object.entries(sources).map(([key, label]) => <Tag key={key} size="sm" selected={source === key}
              tone={source === key ? 'brand' : 'neutral'} onMouseDown={e => e.preventDefault()} onPress={() => setSource(key)}>
              {label} ({groups[key].length})
            </Tag>)}
          </div>
          <ComboboxList>
            <ComboboxItem value="" label={follow}><span className="truncate">{follow}</span></ComboboxItem>
            {groups[source].map(s => {
              const title = displaySessionName(s, t)
              return <ComboboxItem value={s.id} label={title} key={s.id}
                keywords={[s.project, s.cwd, s.model, s.source, sourceName(s.source)].filter(Boolean)}>
                <div className="grow">
                  <div className="inline">{s.isActive && <i className="dot" />}<strong className="truncate">{title}</strong>
                    <Tag size="sm">{sourceName(s.source)}</Tag></div>
                  <small className="truncate">{[s.project, s.model, fmtDate(s.updatedAt), fmtTokens(s.usage.totalTokens) + ' tok'].filter(Boolean).join(' · ')}</small>
                </div>
              </ComboboxItem>
            })}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
    {pinned && <IconButton size="xs" aria-label={t('Unpin and follow active', '取消固定，跟随最新活跃')}
      title={t('Unpin', '取消固定')} onClick={() => pin('')}><X size={14} /></IconButton>}
  </div>
}

export function Header({ overview, auto, pinned, pin, view, navigate, paused, setPaused, error, refresh, settings, updateSettings }) {
  const { t } = useI18n()
  const dark = useColorScheme().resolvedColorScheme === 'dark'
  const sessions = overview?.sessions || []
  const threshold = settings?.lowQuotaAlertPercent || 0
  const lowQuota = threshold > 0 && [overview?.account?.primary, overview?.account?.secondary]
    .some(p => p?.remainingPercent != null && p.remainingPercent <= threshold)
  const tabs = [
    { value: 'overview', label: t('Overview', '实时监控'), icon: <CircleDot /> },
    { value: 'consumption', label: t('Usage', '用量统计'), icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20V10m8 10V4m8 16v-6" /></svg> },
    { value: 'details', label: t('Details', '调用明细'), icon: <ListOrdered /> },
    { value: 'settings', label: t('Settings', '控制中心'), icon: <Settings /> }
  ]
  const status = error ? t('Error', '异常')
    : lowQuota ? t('Low Quota', '低配额')
    : paused ? t('Paused', '已暂停')
    : sessions.some(s => s.isActive) ? t('Streaming', '生成中') : t('Live', '监控中')
  const tone = error ? 'danger' : lowQuota ? 'warning' : paused ? 'neutral' : 'success'
  const toggle = () => setPaused(!paused)
  return <header className="shell">
    <div className="container">
      <div className="inline top-line">
        {['overview', 'details'].includes(view) ? <SessionPicker {...{ sessions, auto, pinned, pin }} /> :
          <div className="inline brand"><img src="/favicon.ico" alt="" width="20" height="20" />
            <h1 className="truncate">Usage Monitor <span className="muted">· Codex</span></h1></div>}
        <Group gap={2} wrap="nowrap" className="shell-actions">
          {overview?.demo && <Tag tone="purple" size="sm">Demo</Tag>}
          <Tag tone={tone} size="sm"
            title={paused ? t('Resume auto-refresh', '恢复自动刷新') : t('Pause auto-refresh', '暂停自动刷新')}
            onPress={toggle} icon={<i className={paused || error ? 'dot idle' : 'dot'} />}>{status}</Tag>
          <IconButton size="xs" className="shell-action" aria-label={t('Toggle theme', '切换主题')}
            title={t('Toggle theme', '切换主题')} disabled={!overview} onClick={() => updateSettings({ theme: dark ? 'light' : 'dark' })}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}</IconButton>
          <IconButton size="xs" className="shell-action" aria-label={t('Refresh', '手动刷新')}
            title={t('Refresh', '刷新')} onClick={refresh}><RefreshCw size={15} /></IconButton>
        </Group>
      </div>
      <div className="tabs-clip">
        <GlassTabs size="sm" aria-label={t('Main navigation', '主导航')} options={tabs} value={view} onValueChange={navigate} className="main-tabs" />
      </div>
    </div>
  </header>
}
