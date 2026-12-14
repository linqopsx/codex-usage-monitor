import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@lec-space/ui/toast'
import { resolveLang } from '../utils/i18n'

async function request(route, options) {
  const response = await fetch('/api/' + route, options)
  if (response.status === 304) return { notModified: true }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return { notModified: false, data: await response.json(), etag: response.headers.get('etag') }
}

export function useMonitorData(view) {
  const [overview, setOverview] = useState(null)
  const [paused, setPaused] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const [stopped, setStopped] = useState(false)
  const [error, setError] = useState('')
  const [pinned, pin] = useState('')
  const [selectedAccount, setSelectedAccount] = useState('')
  const [detail, setDetail] = useState(null)
  const [pending, setPending] = useState([])
  const writes = useRef(Promise.resolve())
  const active = useRef(null)
  const revision = useRef(0)
  const etagRef = useRef(null)
  const localeRef = useRef('auto')

  const settings = Object.assign({}, overview?.settings, ...pending)
  localeRef.current = settings.locale || 'auto'
  const isEn = resolveLang(settings.locale) !== 'zh-CN'
  const tr = (en, zh) => (isEn ? en : zh)
  const sessions = overview?.sessions ?? []
  const auto = sessions.find(s => s.isActive) || sessions.find(s => s.source === 'vscode') || sessions[0]
  const session = sessions.find(s => s.id === pinned) || auto
  const detailId = view === 'details' ? session?.id : null

  useEffect(() => {
    const changed = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])

  const refresh = useCallback(async (force = false) => {
    active.current?.abort()
    const controller = active.current = new AbortController()
    const version = revision.current
    const headers = !force && etagRef.current ? { 'If-None-Match': etagRef.current } : undefined
    try {
      const res = await request('overview', { signal: controller.signal, headers })
      if (controller.signal.aborted || version !== revision.current) return
      if (res.notModified) {
        setError('')
        return true
      }
      if (res.etag) etagRef.current = res.etag
      setOverview(res.data)
      setError('')
      pin(id => id && res.data.sessions.some(s => s.id === id) ? id : '')
      return true
    } catch (err) {
      if (!controller.signal.aborted) {
        const en = resolveLang(localeRef.current) !== 'zh-CN'
        setError(en ? `Unable to refresh local data: ${err.message}` : `无法刷新本地数据：${err.message}`)
      }
    } finally {
      if (active.current === controller) active.current = null
    }
  }, [])

  useEffect(() => {
    if (paused || hidden || stopped) return
    refresh()
    const timer = setInterval(() => {
      if (!active.current) refresh()
    }, (settings.refreshInterval || 5) * 1000)
    return () => { clearInterval(timer); active.current?.abort() }
  }, [paused, hidden, stopped, settings.refreshInterval, refresh])

  useEffect(() => {
    if (!detailId || hidden || stopped) return
    const controller = new AbortController()
    request('session/' + encodeURIComponent(detailId), { signal: controller.signal })
      .then(res => { if (!controller.signal.aborted && res.data) setDetail({ id: detailId, data: res.data }) })
      .catch(err => { if (!controller.signal.aborted) setDetail({ id: detailId, error: err.message }) })
    return () => controller.abort()
  }, [detailId, overview, hidden, stopped])

  // Serialize writes and layer unsaved patches above the latest confirmed snapshot.
  function updateSettings(patch) {
    setPending(p => [...p, patch])
    writes.current = writes.current.then(async () => {
      try {
        const res = await request('settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
        const saved = res.data
        revision.current++
        etagRef.current = null
        setOverview(old => ({ ...old, settings: saved }))
        const nextEn = resolveLang(saved.locale) !== 'zh-CN'
        toast.success(nextEn ? 'Settings saved' : '设置已保存')
        if (patch.pricingOverrides) await refresh(true)
        return true
      } catch (err) {
        toast.error(tr(`Failed to save: ${err.message}`, `保存失败：${err.message}`))
        return false
      } finally {
        setPending(p => p.filter(item => item !== patch))
      }
    })
    return writes.current
  }

  async function rescan() {
    try {
      etagRef.current = null
      await request('rescan', { method: 'POST' })
      if (await refresh(true)) toast.success(tr('Full rescan complete', '全量扫描完成'))
    } catch (err) { toast.error(tr(`Rescan failed: ${err.message}`, `重扫失败：${err.message}`)) }
  }

  async function shutdown() {
    try {
      await request('shutdown', { method: 'POST' })
      setStopped(true)
    } catch (err) { toast.error(tr(`Shutdown failed: ${err.message}`, `停止失败：${err.message}`)) }
  }

  return {
    overview, settings, updateSettings, session, auto, pinned, pin,
    selectedAccount, setSelectedAccount, paused, setPaused,
    refresh: () => refresh(true), rescan, error, stopped, shutdown,
    detail: detail?.id === detailId ? detail : null
  }
}
