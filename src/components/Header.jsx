import { useState } from 'react'
import { GlassTabs } from '@lec-space/ui/tabs'
import { useColorScheme } from '@lec-space/ui/provider'
import { Tag } from '@lec-space/ui/tag'
import { Group } from '@lec-space/ui/layout'
import { IconButton } from '@lec-space/ui/plain-button'
import { Combobox, ComboboxControl, ComboboxInput, ComboboxTrigger, ComboboxContent,
  ComboboxList, ComboboxItem } from '@lec-space/ui/combobox'
import { Moon, Sun, RefreshCw, Search, X, CircleDot, ListOrdered, Settings } from '@lec-space/icons/ui'
import { fmtDate, fmtTokens, sourceLabel } from '../utils/format'

const tabs = [
  { value: 'overview', label: '实时监控', icon: <CircleDot /> },
  { value: 'consumption', label: '用量统计', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20V10m8 10V4m8 16v-6" /></svg> },
  { value: 'details', label: '调用明细', icon: <ListOrdered /> },
  { value: 'settings', label: '控制中心', icon: <Settings /> }
]
const sources = { all: '全部', vscode: 'Desktop', terminal: 'CLI' }

function matchesSession({ value, label, keywords = [] }, query) {
  return value === '' || [label, ...keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

function SessionPicker({ sessions, auto, pinned, pin }) {
  const [source, setSource] = useState('all')
  const groups = { all: sessions, vscode: [], terminal: [] }
  for (const s of sessions) groups[s.source === 'vscode' ? 'vscode' : 'terminal'].push(s)
  const follow = `跟随最新活跃 · ${auto?.name || '暂无会话'}`
  return <div className="picker">
    <div className="grow">
      <Combobox key={pinned || auto?.id || 'empty'} value={pinned} filter={matchesSession} onValueChange={id => pin(id ?? '')}>
        <ComboboxControl size="sm" className="session-control">
          <Search size={14} className="muted" />
          <ComboboxInput className="session-input" aria-label="搜索会话" placeholder={pinned ? sessions.find(s => s.id === pinned)?.name : follow} onFocus={e => e.target.select()} />
          <ComboboxTrigger aria-label="展开会话" />
        </ComboboxControl>
        <ComboboxContent className="session-menu">
          <div role="group" aria-label="会话来源" className="inline source-filters">
            {Object.entries(sources).map(([key, label]) => <Tag key={key} size="sm" selected={source === key}
              tone={source === key ? 'brand' : 'neutral'} onMouseDown={e => e.preventDefault()} onPress={() => setSource(key)}>
              {label} ({groups[key].length})
            </Tag>)}
          </div>
          <ComboboxList>
            <ComboboxItem value="" label={follow}><span className="truncate">{follow}</span></ComboboxItem>
            {groups[source].map(s => <ComboboxItem value={s.id} label={s.name} key={s.id}
              keywords={[s.project, s.cwd, s.model, s.source, sourceLabel(s.source)].filter(Boolean)}>
              <div className="grow">
                <div className="inline">{s.isActive && <i className="dot" />}<strong className="truncate">{s.name}</strong>
                  <Tag size="sm">{sourceLabel(s.source)}</Tag></div>
                <small className="truncate">{[s.project, s.model, fmtDate(s.updatedAt), fmtTokens(s.usage.totalTokens) + ' Token'].filter(Boolean).join(' · ')}</small>
              </div>
            </ComboboxItem>)}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
    {pinned && <IconButton size="xs" aria-label="取消固定，跟随最新活跃" title="取消固定" onClick={() => pin('')}><X size={14} /></IconButton>}
  </div>
}

export function Header({ overview, auto, pinned, pin, view, navigate, paused, setPaused, error, refresh, updateSettings }) {
  const dark = useColorScheme().resolvedColorScheme === 'dark'
  const sessions = overview?.sessions || []
  const status = error ? '异常' : paused ? '已暂停' : sessions.some(s => s.isActive) ? '生成中' : '监控中'
  const toggle = () => setPaused(!paused)
  return <header className="shell">
    <div className="container">
      <div className="inline top-line">
        {['overview', 'details'].includes(view) ? <SessionPicker {...{ sessions, auto, pinned, pin }} /> :
          <div className="inline brand"><img src="/favicon.ico" alt="" width="20" height="20" />
            <h1 className="truncate">Usage Monitor <span className="muted">· Codex</span></h1></div>}
        <Group gap={2} wrap="nowrap" className="shell-actions">
          <Tag tone={error ? 'danger' : paused ? 'neutral' : 'success'} size="sm"
            title={paused ? '恢复自动刷新' : '暂停自动刷新'} onPress={toggle} icon={<i className={paused || error ? 'dot idle' : 'dot'} />}>{status}</Tag>
          <IconButton size="xs" className="shell-action" aria-label="切换主题" title="切换主题" disabled={!overview} onClick={() => updateSettings({ theme: dark ? 'light' : 'dark' })}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}</IconButton>
          <IconButton size="xs" className="shell-action" aria-label="手动刷新" title="刷新" onClick={refresh}><RefreshCw size={15} /></IconButton>
        </Group>
      </div>
      <div className="tabs-clip">
        <GlassTabs size="sm" aria-label="主导航" options={tabs} value={view} onValueChange={navigate} className="main-tabs" />
      </div>
    </div>
  </header>
}
