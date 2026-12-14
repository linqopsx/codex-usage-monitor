import '@lec-space/ui/styles'
import './styles/app.css'
import { useLayoutEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { UIProvider } from '@lec-space/ui/provider'
import { ToastRegion } from '@lec-space/ui/toast'
import { Callout } from '@lec-space/ui/callout'
import { Empty } from '@lec-space/ui/empty'
import { Button } from '@lec-space/ui/plain-button'
import { Header } from './components/Header'
import { useMonitorData } from './hooks/useMonitorData'
import { OverviewView } from './views/OverviewView'
import { ConsumptionView } from './views/ConsumptionView'
import { DetailsView } from './views/DetailsView'
import { SettingsView } from './views/SettingsView'
import { I18nContext, createI18n, resolveLang } from './utils/i18n'

const views = { overview: OverviewView, consumption: ConsumptionView, details: DetailsView, settings: SettingsView }
const initialTheme = ['dark', 'light', 'system'].includes(document.documentElement.dataset.theme)
  ? document.documentElement.dataset.theme : 'dark'

function App() {
  const [view, setView] = useState('overview')
  const data = useMonitorData(view)
  const { settings, overview, lowQuotaPool, stopped, error, refresh } = data
  const theme = settings.theme || initialTheme
  const lang = resolveLang(settings.locale)
  const i18n = useMemo(() => createI18n(lang), [lang])
  const { t } = i18n
  const View = views[view]
  useLayoutEffect(() => {
    document.documentElement.lang = lang
    const root = document.documentElement.style
    root.setProperty('--lg-brand', settings.accentColor || '#3b96ff')
    root.setProperty('--lg-ring', 'var(--lg-brand)')
    root.setProperty('--scale', ({ sm: .92, md: 1, lg: 1.08 })[settings.fontScale] || 1)
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const syncChrome = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq?.matches)
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', dark ? '#0b0c0e' : '#ffffff')
    }
    syncChrome()
    mq?.addEventListener?.('change', syncChrome)
    return () => mq?.removeEventListener?.('change', syncChrome)
  }, [lang, settings.accentColor, settings.fontScale, theme])
  useLayoutEffect(() => {
    // Keep the "Codex Usage Monitor" title prefix intact so Windows docking/window lookup always matches.
    document.title = lowQuotaPool
      ? `Codex Usage Monitor · ⚠ ${Math.round(lowQuotaPool.remainingPercent)}%`
      : 'Codex Usage Monitor'
  }, [lowQuotaPool])
  function navigate(next) {
    setView(next)
    window.scrollTo(0, 0)
  }
  function inspect(id) {
    data.pin(id)
    navigate('overview')
  }
  return <I18nContext.Provider value={i18n}>
    <UIProvider locale={lang === 'zh-CN' ? 'zh-CN' : 'en-US'} colorScheme={theme} syncDocumentTheme>
      {stopped ? <Empty title={t('Local monitor service stopped', '本地监控服务已停止')}
        description={t('Restart the service via CLI or Start.ps1, then refresh this page.', '运行 Start.ps1 重新启动服务，然后刷新此页面。')} /> : <>
        <Header {...data} view={view} navigate={navigate} />
        <main className="container">
          {error && <Callout tone="danger" action={<Button onClick={refresh}>{t('Retry', '重试')}</Button>}>{error}</Callout>}
          {overview ? <View {...data} inspect={inspect} key={view === 'details' ? data.session?.id : view} /> :
            !error && <Empty title={t('Reading Codex session logs…', '正在读取 Codex 日志…')} />}
        </main>
      </>}
      <ToastRegion />
    </UIProvider>
  </I18nContext.Provider>
}

createRoot(document.getElementById('root')).render(<App />)
