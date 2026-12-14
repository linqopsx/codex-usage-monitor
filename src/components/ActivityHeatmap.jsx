import { memo, useLayoutEffect, useRef } from 'react'
import { CalendarDays } from '@lec-space/icons/ui'
import { Hint, Panel } from './Common'
import { fmtCurrency, fmtTokens } from '../utils/format'
import { useI18n } from '../utils/i18n'

export const ActivityHeatmap = memo(function ActivityHeatmap({ heatmap, settings, onSelectDate }) {
  const { t, exact } = useI18n()
  const scrollRef = useRef(null)
  const initialized = useRef(false)
  const { days, activeDays, streak, peak } = heatmap

  // Default narrow viewports to the most recent week on initial mount.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && !initialized.current) {
      el.scrollLeft = el.scrollWidth
      initialized.current = true
    }
  }, [days.length])

  const weeks = []
  let col = []
  for (let i = 0; i < days.length; i++) {
    if (i === 0 && days[i].dow > 0) {
      for (let pad = 0; pad < days[i].dow; pad++) col.push(null)
    }
    col.push(days[i])
    if (col.length === 7) {
      weeks.push(col)
      col = []
    }
  }
  if (col.length) {
    while (col.length < 7) col.push(null)
    weeks.push(col)
  }

  const meta = [
    t('Last 52 weeks · Source-filtered', '近 52 周 · 随来源筛选'),
    t(`${activeDays} active days`, `${activeDays} 个活跃日`),
    streak > 0 && t(`${streak}d streak`, `连续 ${streak} 天`),
    peak && t(`Peak ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`, `峰值 ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`)
  ].filter(Boolean).join(' · ')

  return <Panel title={t('Activity Heatmap', '编码活跃热力图')} icon={CalendarDays} className="full" action={<small>{meta}</small>}>
    <div className="heatmap-wrap" role="region" aria-label={t(`52-week coding activity heatmap, ${activeDays} active days`, `近 52 周编码活跃热力图，共 ${activeDays} 个活跃日`)}>
      <div className="heatmap-scroll" ref={scrollRef}><div className="heatmap-grid">
        {weeks.map((week, wi) => <div className="heatmap-col" key={wi}>
          {week.map((day, di) => day ? (
            <Hint key={day.date} className={`hm-cell lv-${day.level}`}
              text={day.tokens > 0
                ? t(`${day.date} · ${exact(day.tokens)} tok · ${fmtCurrency(day.costUsd, settings)} · ${day.sessionCount} sessions (${day.calls} turns) · Click to filter`,
                  `${day.date} · ${exact(day.tokens)} Token · ${fmtCurrency(day.costUsd, settings)} · ${day.sessionCount} 个会话 (${day.calls} 轮) · 点击筛选当日`)
                : t(`${day.date} · No Codex activity`, `${day.date} · 无活跃记录`)}>
              <span
                role={day.tokens > 0 && onSelectDate ? 'button' : undefined}
                tabIndex={day.tokens > 0 && onSelectDate ? 0 : undefined}
                aria-label={`${day.date}: ${fmtTokens(day.tokens)}`}
                onClick={day.tokens > 0 && onSelectDate ? () => onSelectDate(day.date) : undefined}
                onKeyDown={day.tokens > 0 && onSelectDate ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectDate(day.date) } } : undefined}
              />
            </Hint>
          ) : <i key={`pad-${wi}-${di}`} className="hm-cell empty" aria-hidden="true" />)}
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
