import { createContext, useContext } from 'react'
import { exact, fmtCountdown, fmtDuration, fmtSec, sourceLabel, speedStatusLabel } from './format'

export const I18nContext = createContext({ lang: 'en', isEn: true, t: (en) => en })

export function resolveLang(setting) {
  const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('lang') : null
  if (query === 'en' || query === 'zh-CN') return query
  if (setting === 'en' || setting === 'zh-CN') return setting
  const nav = typeof navigator !== 'undefined' ? (navigator.language || '') : ''
  return /^zh\b/i.test(nav) ? 'zh-CN' : 'en'
}

export function createI18n(lang) {
  const isEn = lang !== 'zh-CN'
  return {
    lang,
    isEn,
    t: (en, zh) => (isEn ? en : zh),
    radarLabel: key => ({
      verified_active: isEn ? 'Both Sources Agree' : '双源已确认',
      announced_upcoming: isEn ? 'Upcoming Reset' : '即将重置',
      announced_unconfirmed: isEn ? 'Reset Reported' : '已发布重置公告',
      silent_local_reset: isEn ? 'Local Reset' : '本机已回血',
      high: isEn ? 'High Activity' : '热度高',
      elevated: isEn ? 'Elevated Activity' : '热度偏高',
      confirmed_reset: isEn ? 'Reset' : '已重置',
      announcement: isEn ? 'Upcoming' : '预告',
      hint: isEn ? 'Signal' : '信号',
      incident: isEn ? 'Incident' : '故障'
    })[key] || (isEn ? 'Monitoring' : '常规监控'),
    exact: n => (Number.isFinite(n) ? n.toLocaleString(isEn ? 'en-US' : 'zh-CN') : exact(n)),
    source: key => (isEn ? ({ vscode: 'Desktop', exec: 'CLI', cli: 'CLI', subagent: 'Subagent' })[key] || key : sourceLabel(key)),
    speedStatus: key => (isEn ? ({ incomplete: 'In progress', short: 'Duration < 0.5s', no_output: 'No output' })[key] || 'No speed data' : speedStatusLabel(key)),
    segment: (key, fallback) => (isEn ? ({
      userInput: 'User Input',
      assistant: 'Assistant',
      reasoning: 'Reasoning',
      toolResults: 'Tool Calls & Results',
      systemAndOther: 'System & Other'
    })[key] || fallback : fallback),
    duration: ms => {
      if (!isEn) return fmtDuration(ms)
      if (!Number.isFinite(ms) || ms < 60000) return fmtSec(ms)
      const minutes = Math.floor(ms / 60000)
      return `${minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : ''}${minutes % 60}m ${Math.floor(ms / 1000) % 60}s`
    },
    countdown: ms => {
      if (!isEn) return fmtCountdown(ms)
      if (!Number.isFinite(ms)) return 'Reset unknown'
      if (ms <= 0) return 'Awaiting reset'
      const minutes = Math.ceil(ms / 60000)
      const parts = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
        .map((v, i) => v ? v + ['d', 'h', 'm'][i] : '').filter(Boolean).join(' ')
      return `Resets in ${parts}`
    },
    paceSummary: pool => {
      if (!pool) return isEn ? 'Waiting for Codex quota snapshot' : '等待 Codex 记录额度快照'
      if (!isEn) return pool.paceSummary || '等待 Codex 记录额度快照'
      const shortDur = ms => {
        const m = Math.ceil(ms / 60000)
        if (m < 1) return '<1m'
        return [Math.floor(m / 1440), Math.floor(m / 60) % 24, m % 60]
          .map((n, i) => n ? n + ['d', 'h', 'm'][i] : '').filter(Boolean).join(' ')
      }
      if (pool.status === 'expired') return 'Reset reached · waiting for new snapshot'
      if (pool.status === 'depleted') return 'Quota depleted · waiting for reset'
      if (pool.status === 'unknown') return 'No valid quota window data'
      const used = Math.round((pool.usedPercent || 0) * 10) / 10
      const prefix = `${pool.elapsedPercent}% elapsed (${used}% used)`
      if (pool.status === 'early') return `${prefix} · collecting samples`
      if (pool.status === 'overpace' && pool.depleteInMs != null) {
        return `${prefix} · Est. depletion in ~${shortDur(pool.depleteInMs)} (${shortDur(pool.earlyByMs)} early)`
      }
      if (pool.projectedEndUsed != null) {
        return `${prefix} · Est. ~${pool.projectedEndUsed}% by reset`
      }
      return 'Waiting for Codex quota snapshot'
    }
  }
}

export function useI18n() {
  return useContext(I18nContext)
}
