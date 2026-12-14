import { CalendarDays } from '@lec-space/icons/ui'
import { Hint, Panel } from './Common'
import { fmtCurrency, fmtTokens } from '../utils/format'
import { useI18n } from '../utils/i18n'

export function ActivityHeatmap({ heatmap, settings }) {
  const { t, exact } = useI18n()
  const { days, activeDays, streak, peak } = heatmap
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
    t(`${activeDays} active days`, `${activeDays} 个活跃日`),
    streak > 0 && t(`${streak}d streak`, `连续 ${streak} 天`),
    peak && t(`Peak ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`, `峰值 ${fmtTokens(peak.tokens)} (${peak.date.slice(5)})`)
  ].filter(Boolean).join(' · ')

  return <Panel title={t('Activity Heatmap', '编码活跃热力图')} icon={CalendarDays} className="full" action={<small>{meta}</small>}>
    <div className="heatmap-wrap" role="img" aria-label={t(`Coding activity heatmap, ${activeDays} active days`, `编码活跃热力图，共 ${activeDays} 个活跃日`)}>
      <div className="heatmap-scroll"><div className="heatmap-grid">
        {weeks.map((week, wi) => <div className="heatmap-col" key={wi}>
          {week.map((day, di) => day ? (
            <Hint key={day.date} className={`hm-cell lv-${day.level}`}
              text={day.tokens > 0
                ? t(`${day.date} · ${exact(day.tokens)} tok · ${fmtCurrency(day.costUsd, settings)} · ${day.sessionCount} sessions (${day.calls} turns)`,
                  `${day.date} · ${exact(day.tokens)} Token · ${fmtCurrency(day.costUsd, settings)} · ${day.sessionCount} 个会话 (${day.calls} 轮)`)
                : t(`${day.date} · No Codex activity`, `${day.date} · 无活跃记录`)}>
              <span aria-label={`${day.date}: ${fmtTokens(day.tokens)}`} />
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
}
