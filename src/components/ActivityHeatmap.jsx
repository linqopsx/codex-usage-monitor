import { memo, useLayoutEffect, useRef } from 'react'
import { CalendarDays } from '@lec-space/icons/ui'
import { Hint, Panel } from './Common'
import { fmtCurrency, fmtTokens } from '../utils/format'
import { useI18n } from '../utils/i18n'

export const ActivityHeatmap = memo(function ActivityHeatmap({ heatmap, settings, onSelectDate, selectedDate }) {
  const { t, exact, lang, isEn } = useI18n()
  const scrollRef = useRef(null)
  const { days, activeDays, streak, peak } = heatmap

  useLayoutEffect(() => {
    const el = scrollRef.current
    // Follow the latest week on resize unless the reader scrolled back in time.
    let pinned = true
    const track = () => { pinned = el.scrollWidth - el.clientWidth - el.scrollLeft <= 1 }
    const align = () => { if (pinned) el.scrollLeft = el.scrollWidth }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(el)
    observer.observe(el.firstElementChild)
    el.addEventListener('scroll', track)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', track)
    }
  }, [])

  const weekday = new Intl.DateTimeFormat(lang, { weekday: isEn ? 'short' : 'narrow' })
  const month = new Intl.DateTimeFormat(lang, { month: 'short' })
  const weeks = []
  let lastLabel = -3
  for (let i = 0; i < days.length; i += 7) {
    const monday = new Date(`${days[i].date}T12:00:00`)
    const showMonth = monday.getDate() <= 7 && weeks.length - lastLabel >= 3
    if (showMonth) lastLabel = weeks.length
    weeks.push({ label: showMonth ? month.format(monday) : '', week: days.slice(i, i + 7) })
  }

  const meta = [
    t('Last 52 weeks · Source-filtered', '近 52 周 · 随来源筛选'),
    t(`${activeDays} active days`, `${activeDays} 个活跃日`),
    streak > 0 && t(`${streak}d streak`, `连续 ${streak} 天`),
    peak && t(`Peak ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`, `峰值 ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`)
  ].filter(Boolean).join(' · ')

  return <Panel title={t('Activity Heatmap', '编码活跃热力图')} icon={CalendarDays} className="full" action={<small>{meta}</small>}>
    <div className="heatmap-wrap" role="region" aria-label={t(`52-week coding activity heatmap, ${activeDays} active days`, `近 52 周编码活跃热力图，共 ${activeDays} 个活跃日`)}>
      <div className="heatmap-axis" aria-hidden="true">
        {[0, 2, 4].map(i => <span key={i} style={{ gridRow: i + 2 }}>{weekday.format(new Date(`${days[i].date}T12:00:00`))}</span>)}
      </div>
      <div className="heatmap-scroll" ref={scrollRef}><div className="heatmap-grid">
        {weeks.map(({ label, week }) => <div className="heatmap-col" key={week[0].date}>
          <span className="heatmap-month" aria-hidden="true">{label}</span>
          {week.map(day => {
            const { date, tokens, level, sessionCount, calls } = day
            if (!tokens) {
              const idle = t(`${date} · No Codex activity`, `${date} · 无活跃记录`)
              return <span key={date} className="hm-cell lv-0" role="img" title={idle} aria-label={idle} />
            }
            const cost = fmtCurrency(day.costUsd, settings)
            const detail = t(
              `${date} · ${exact(tokens)} tokens · ${cost} · ${sessionCount} session${sessionCount === 1 ? '' : 's'} · ${calls} turn${calls === 1 ? '' : 's'} · Filter by date`,
              `${date} · ${exact(tokens)} Token · ${cost} · ${sessionCount} 个会话 · ${calls} 轮 · 筛选当日`)
            return <Hint key={date} className={`hm-cell lv-${level}`} text={detail} aria-label={detail}
              aria-pressed={selectedDate === date} onClick={() => onSelectDate(date)} />
          })}
        </div>)}
      </div></div>
      <div className="heatmap-legend" aria-hidden="true">
        <small>{t('Less', '少')}</small>
        {[0, 1, 2, 3, 4].map(lv => <i key={lv} className={`hm-cell lv-${lv}`} />)}
        <small>{t('More', '多')}</small>
      </div>
    </div>
  </Panel>
})
