'use strict'
const { isDeepStrictEqual } = require('node:util')
const { version } = require('../package.json')
const { defaultRadarUrl, validRadarUrl, isCodexResetUrl } = require('./reset-radar-url')

const day = 86400000
const userAgent = `codex-usage-monitor/${version} (+https://github.com/linqopsx/codex-usage-monitor)`
const codexResetCredit = {
  label: 'codex-reset.com',
  url: 'https://codex-reset.com/',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/'
}
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string')
const cleanText = text => typeof text === 'string'
  ? text.replace(/https?:\/\/t\.co\/\S+/gi, '').replace(/\s+/g, ' ').trim()
  : ''

function validDate(value) {
  return value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)))
}

function validFeed(data) {
  if (!isObject(data) || data.schema_version !== 1) return false
  const { prediction, last_confirmed_reset, active_announcement, recent_signals = [], attribution } = data
  if (data.status != null && !['announced_upcoming', 'recently_reset', 'high', 'elevated', 'low', 'quiet'].includes(data.status)) return false
  if (data.likelihood_score != null && (typeof data.likelihood_score !== 'number' || !Number.isFinite(data.likelihood_score) || data.likelihood_score < 0 || data.likelihood_score > 1)) return false
  if (attribution != null && (!isObject(attribution) || typeof attribution.label !== 'string' || !validRadarUrl(attribution.url) ||
      (attribution.license != null && typeof attribution.license !== 'string') ||
      (attribution.licenseUrl != null && !validRadarUrl(attribution.licenseUrl)))) return false
  if (prediction != null && (!isObject(prediction) ||
      !strings(prediction.reasons_en ?? []) || !strings(prediction.reasons_zh ?? []) ||
      !['median_interval_days', 'days_since_last_reset'].every(k => prediction[k] == null || Number.isFinite(prediction[k])) ||
      !['prob_24h', 'prob_48h'].every(k => prediction[k] == null || (Number.isFinite(prediction[k]) && prediction[k] >= 0 && prediction[k] <= 1)) ||
      (prediction.prob_24h != null && prediction.prob_48h != null && prediction.prob_24h > prediction.prob_48h) ||
      (prediction.peak_window != null && (!isObject(prediction.peak_window) ||
        (prediction.peak_window.label != null && typeof prediction.peak_window.label !== 'string') ||
        (prediction.peak_window.timezone != null && typeof prediction.peak_window.timezone !== 'string'))) ||
      (prediction.degraded != null && typeof prediction.degraded !== 'boolean') ||
      (prediction.degraded_surfaces != null && !strings(prediction.degraded_surfaces)))) return false
  const validSignal = item => isObject(item) &&
    ['event_type', 'source_name', 'source_url', 'summary_en', 'summary_zh', 'excerpt'].every(k => item[k] == null || typeof item[k] === 'string') &&
    ['effective_at', 'published_at', 'expected_window_start', 'expected_window_end'].every(k => validDate(item[k]))
  return validDate(data.generated_at) && validDate(prediction?.window_start) && validDate(prediction?.window_end) &&
    (last_confirmed_reset == null || validSignal(last_confirmed_reset)) &&
    (active_announcement == null || validSignal(active_announcement)) &&
    Array.isArray(recent_signals) && recent_signals.every(validSignal)
}

function parseRetryAfter(header, now = Date.now()) {
  if (!header) return 60000
  const trimmed = String(header).trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed)
    if (Number.isFinite(seconds) && seconds > 0) return Math.max(60000, Math.ceil(seconds * 1000))
  }
  const at = Date.parse(trimmed)
  if (Number.isFinite(at) && at > now) return Math.max(60000, at - now)
  return 60000
}

function mapScope(scope) {
  if (scope === 'weekly' || scope === '5h' || scope === 'all') return scope
  if (scope === 'global') return 'all'
  return 'unknown'
}

function validateProbPair(rounded, raw) {
  let rVal = null, rawVal = null
  if (rounded != null) {
    if (typeof rounded !== 'number' || !Number.isFinite(rounded) || rounded < 0 || rounded > 100) return null
    rVal = rounded / 100
  }
  if (raw != null) {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) return null
    rawVal = raw
  }
  if (rVal == null && rawVal == null) return null
  return { display: rVal != null ? Math.round(rounded) / 100 : Math.round(rawVal * 10000) / 10000, exact: rawVal ?? rVal }
}

function adaptCodexReset({ forecast, feed = null, status = null, now = Date.now() }) {
  if (!isObject(forecast) || !isObject(forecast.probabilities)) return null
  const probs = forecast.probabilities
  const p24 = validateProbPair(probs.rounded_24h, probs.raw_24h)
  const p48 = validateProbPair(probs.rounded_48h, probs.raw_48h)
  if (!p24 || !p48 || p24.exact > p48.exact || p24.display > p48.display) return null
  const prob24 = p24.display
  const prob48 = p48.display

  const validIso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null
  const feedEvents = Array.isArray(feed?.events) ? feed.events : []
  const resetEvents = feedEvents.filter(e => isObject(e) && e.group === 'reset')
  const validResetEvents = resetEvents.filter(e => validIso(e.effective_at) || validIso(e.announced_at) || validIso(e.observed_at))
  const latestResetEvent = validResetEvents[0] ?? null
  const forecastLastResetAt = validIso(forecast.last_reset_at)
  const lastResetAt = forecastLastResetAt ??
    (validIso(latestResetEvent?.effective_at) ?? validIso(latestResetEvent?.announced_at) ?? validIso(latestResetEvent?.observed_at))

  // Only match a feed event to forecast.last_reset_at when its normalized timestamp agrees (within 15 min) so unrelated older events are never misattributed.
  const targetResetMs = lastResetAt ? Date.parse(lastResetAt) : NaN
  const matchedEvent = forecastLastResetAt
    ? validResetEvents.find(e => [e.effective_at, e.announced_at, e.observed_at].some(v => {
      const ms = validIso(v) ? Date.parse(v) : NaN
      return Number.isFinite(ms) && Math.abs(ms - targetResetMs) <= 900000
    })) ?? null
    : latestResetEvent
  const last_confirmed_reset = lastResetAt ? {
    event_type: 'confirmed_reset',
    scope: matchedEvent ? mapScope(matchedEvent.scope ?? 'global') : 'all',
    source_name: matchedEvent ? 'X · Tibo (@thsottiaux)' : 'codex-reset.com',
    source_url: matchedEvent && validRadarUrl(matchedEvent.url) ? matchedEvent.url : 'https://codex-reset.com/',
    published_at: validIso(matchedEvent?.announced_at) ?? lastResetAt,
    effective_at: lastResetAt,
    summary_en: cleanText(matchedEvent?.summary) || 'Codex global quota reset confirmed.',
    summary_zh: cleanText(matchedEvent?.localized_summary || matchedEvent?.summary) || 'Codex 全局配额重置已确认。'
  } : null

  const teased = isObject(forecast.teased_window) ? forecast.teased_window : null
  const officialSignal = isObject(forecast.official_signal) ? forecast.official_signal : null
  let active_announcement = null
  if (teased || officialSignal) {
    const start = [teased?.start, teased?.window_start, officialSignal?.window_start, officialSignal?.expected_at]
      .find(v => validIso(v)) ?? null
    const end = [teased?.end, teased?.window_end, officialSignal?.window_end]
      .find(v => validIso(v)) ?? null
    const signalAt = validIso(officialSignal?.at)
    const rawEn = cleanText(officialSignal?.summary || officialSignal?.quote || teased?.label)
    const rawZh = cleanText(officialSignal?.localized_summary || officialSignal?.summary || teased?.label)
    const hasFutureWindow = (end != null && Date.parse(end) > now) || (end == null && start != null && Date.parse(start) > now)
    const hasRecentSignal = Boolean((rawEn || rawZh) && signalAt && now - Date.parse(signalAt) >= 0 && now - Date.parse(signalAt) <= 3 * day)
    if (hasFutureWindow || (hasRecentSignal && (end == null || Date.parse(end) > now))) {
      // Only synthesize a 72h expiry for genuinely windowless signals (or ensure computed expiry never precedes scheduled start).
      const fallbackEnd = end ?? (start
        ? new Date(Math.max(Date.parse(start) + day, signalAt ? Date.parse(signalAt) + 3 * day : 0)).toISOString()
        : (signalAt ? new Date(Date.parse(signalAt) + 3 * day).toISOString() : null))
      active_announcement = {
        event_type: 'upcoming_reset',
        scope: mapScope(officialSignal?.scope ?? 'global'),
        source_name: 'X · Tibo (@thsottiaux)',
        source_url: validRadarUrl(officialSignal?.url) ? officialSignal.url : 'https://codex-reset.com/',
        published_at: signalAt ?? (validIso(forecast.updated_at) ?? new Date(now).toISOString()),
        expected_window_start: start,
        expected_window_end: fallbackEnd,
        summary_en: rawEn || 'Upcoming Codex quota reset signaled.',
        summary_zh: rawZh || rawEn || '官方已释放新一轮 Codex 配额重置预告。'
      }
    }
  }

  const degraded = Boolean(status?.current?.degraded)
  const degradedSurfaces = Array.isArray(status?.current?.surfaces)
    ? status.current.surfaces
      .filter(s => isObject(s) && typeof s.label === 'string' && s.status && s.status !== 'operational' && s.status !== 'unknown')
      .map(s => s.label)
    : []

  const signals = []
  const incidents = Array.isArray(status?.incidents) ? status.incidents : []
  for (const inc of incidents) {
    if (!isObject(inc) || inc.codex_related === false) continue
    const at = inc.started_at ?? inc.updated_at
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) continue
    if (inc.resolved_at && now - Date.parse(at) > 7 * day) continue
    const active = !inc.resolved_at
    const statusLabel = typeof inc.status === 'string' && inc.status.trim() ? inc.status.trim() : 'active'
    signals.push({
      event_type: 'incident',
      source_name: 'OpenAI Status',
      source_url: validRadarUrl(inc.source_url) ? inc.source_url : 'https://status.openai.com/',
      published_at: at,
      summary_en: `${cleanText(inc.name) || 'Codex service incident'}${active ? ` (${statusLabel})` : ' (resolved)'}`,
      summary_zh: `${cleanText(inc.name) || 'Codex 服务异常'}${active ? '（处理中）' : '（已恢复）'}`
    })
  }
  for (const ev of resetEvents.slice(0, 6)) {
    const at = validIso(ev.announced_at) ?? validIso(ev.effective_at)
    if (!at) continue
    const en = cleanText(ev.summary)
    const zh = cleanText(ev.localized_summary || ev.summary)
    if (!en && !zh) continue
    signals.push({
      event_type: 'confirmed_reset',
      scope: mapScope(ev.scope),
      source_name: 'X · Tibo (@thsottiaux)',
      source_url: validRadarUrl(ev.url) ? ev.url : 'https://codex-reset.com/',
      published_at: at,
      effective_at: validIso(ev.effective_at) ?? at,
      summary_en: en || zh,
      summary_zh: zh || en,
      _structured: true
    })
  }
  const tweets = Array.isArray(feed?.tweets) ? feed.tweets : []
  for (const tw of tweets) {
    if (!isObject(tw) || !validIso(tw.at)) continue
    if (tw.kind !== 'candidate' && tw.kind !== 'limits' && !tw.explicit_reset_claim) continue
    const en = cleanText(tw.text)
    const zh = cleanText(tw.localized_text || tw.text)
    if (!en && !zh) continue
    signals.push({
      event_type: tw.explicit_reset_claim ? 'confirmed_reset' : 'hint',
      scope: 'unknown',
      source_name: 'X · Tibo (@thsottiaux)',
      source_url: validRadarUrl(tw.url) ? tw.url : 'https://x.com/thsottiaux',
      published_at: tw.at,
      summary_en: en || zh,
      summary_zh: zh || en,
      _structured: false
    })
  }
  // Deduplicate before sorting so structured reset events (with authoritative scope) always beat raw tweets sharing the same URL.
  const deduped = new Map()
  for (const item of signals) {
    const key = item.source_url && item.source_url !== 'https://codex-reset.com/'
      ? item.source_url : `${item.event_type}:${item.published_at}:${item.summary_en.slice(0, 40)}`
    const existing = deduped.get(key)
    if (!existing || (item._structured && !existing._structured)) {
      deduped.set(key, item)
    }
  }
  const recent_signals = [...deduped.values()]
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
    .slice(0, 8)
    .map(({ _structured, ...clean }) => clean)

  const lastMs = lastResetAt ? Date.parse(lastResetAt) : NaN
  const recentlyReset = Number.isFinite(lastMs) && now - lastMs >= 0 && now - lastMs <= day
  let radarStatus = 'quiet'
  if (active_announcement) radarStatus = 'announced_upcoming'
  else if (recentlyReset) radarStatus = 'recently_reset'
  else if ((prob24 ?? 0) >= 0.5) radarStatus = 'high'
  else if ((prob24 ?? 0) >= 0.12 || degraded) radarStatus = 'elevated'
  else if ((prob24 ?? 0) > 0 || (prob48 ?? 0) > 0) radarStatus = 'low'

  const sampleSize = resetEvents.length || (Number.isInteger(forecast.wait_comparison?.sample) ? forecast.wait_comparison.sample : null)
  const typicalDays = [forecast.cadence?.weighted_mean_days, forecast.wait_comparison?.mean_days, forecast.cadence?.recent_median_days]
    .find(v => Number.isFinite(v) && v > 0) ?? null
  const ageDays = Number.isFinite(forecast.age_days) ? forecast.age_days
    : (Number.isFinite(lastMs) ? Math.round(((now - lastMs) / day) * 100) / 100 : null)
  const peakWindow = isObject(forecast.time_window) && typeof forecast.time_window.label === 'string'
    ? { label: forecast.time_window.label, timezone: typeof forecast.time_window.timezone === 'string' ? forecast.time_window.timezone : 'UTC' }
    : null

  const adapted = {
    schema_version: 1,
    generated_at: validDate(forecast.updated_at) && forecast.updated_at ? forecast.updated_at : new Date(now).toISOString(),
    status: radarStatus,
    likelihood_score: prob24 ?? 0,
    attribution: codexResetCredit,
    prediction: {
      prob_24h: prob24,
      prob_48h: prob48,
      sample_size: sampleSize,
      median_interval_days: typicalDays,
      days_since_last_reset: ageDays,
      peak_window: peakWindow,
      confidence: typeof forecast.confidence === 'string' ? forecast.confidence : null,
      degraded,
      degraded_surfaces: degradedSurfaces,
      reasons_en: ['Historical baseline via codex-reset.com.'],
      reasons_zh: ['历史基准概率 · 数据来自 codex-reset.com。']
    },
    last_confirmed_reset,
    active_announcement,
    recent_signals
  }
  return validFeed(adapted) ? adapted : null
}

function matchesPool(scope, pool) {
  if (scope === 'weekly') return pool === '7d'
  if (scope === '5h') return pool === '5h'
  return true
}

function buildCrossCheck(remote, unexpectedResets = [], now = Date.now(), fetchedAt = now) {
  const recent = (at, days = 1) => {
    const age = now - (typeof at === 'number' ? at : Date.parse(at))
    return age >= 0 && age <= days * day
  }
  const local = unexpectedResets.filter(event => recent(event.detectedAt, 3))
    .sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt))
  const allConfirmations = [remote?.last_confirmed_reset, ...(remote?.recent_signals ?? [])]
    .filter(event => event?.event_type === 'confirmed_reset')
  const scopes = allConfirmations
    .filter(event => recent(event.effective_at ?? event.published_at))
    .map(event => event.scope)
  // Only fall back to feed-wide status when the feed carries no structured confirmations at all.
  if (!allConfirmations.length && remote?.status === 'recently_reset' && recent(remote.generated_at ?? fetchedAt)) {
    scopes.push(remote.scope)
  }
  const match = local.find(event => recent(event.detectedAt) &&
    scopes.some(scope => matchesPool(scope, event.pool)))
  if (match) return { verdict: 'verified_active', localReset: match }
  const explainedByRemote = event => allConfirmations.some(conf => {
    const confAt = Date.parse(conf.effective_at ?? conf.published_at)
    const localAt = Date.parse(event.detectedAt)
    return Number.isFinite(confAt) && confAt <= now && Number.isFinite(localAt) &&
      Math.abs(localAt - confAt) < day && matchesPool(conf.scope, event.pool)
  })
  const localReset = local[0] ?? null
  const unexplainedLocal = local.find(event => !explainedByRemote(event)) ?? null
  const announcement = remote?.active_announcement
  const end = announcement?.expected_window_end ?? announcement?.effective_at ?? announcement?.expected_window_start
  let verdict = 'monitoring'
  if (announcement && (end == null || Date.parse(end) > now)) verdict = 'announced_upcoming'
  else if (scopes.length) verdict = 'announced_unconfirmed'
  else if (unexplainedLocal) verdict = 'silent_local_reset'
  return { verdict, localReset: verdict === 'silent_local_reset' ? unexplainedLocal : localReset }
}

function createResetRadarClient({ fetchImpl = fetch, ttlMs = 300000, timeoutMs = 4500 } = {}) {
  let cache, pending, retryAfter = null
  const optionalCooldowns = new Map()

  function clear() {
    pending?.controller.abort()
    pending = cache = retryAfter = null
    optionalCooldowns.clear()
  }

  async function fetchJson(targetUrl, signal, etag = null, onRetryAfter = null) {
    const headers = { Accept: 'application/json', 'User-Agent': userAgent }
    if (etag) headers['If-None-Match'] = etag
    try {
      const response = await fetchImpl(targetUrl, { method: 'GET', headers, signal, redirect: 'error' })
      if (response.status === 304) return { notModified: true }
      if (response.status === 429) {
        const retryMs = parseRetryAfter(response.headers?.get?.('retry-after'))
        onRetryAfter?.(retryMs)
        await response.body?.cancel()
        return { error: { code: 'http', status: 429 }, retryMs }
      }
      if (!response.ok) {
        await response.body?.cancel()
        return { error: { code: 'http', status: response.status } }
      }
      return { data: await response.json(), etag: response.headers?.get?.('etag') ?? null }
    } catch (error) {
      return { error: { code: error instanceof SyntaxError ? 'invalid_feed' : 'unavailable' } }
    }
  }

  async function fetchOptionalJson(targetUrl, parentSignal, budgetMs, isActiveJob) {
    if (Date.now() < (optionalCooldowns.get(targetUrl) ?? 0)) return { error: { code: 'http', status: 429 } }
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    parentSignal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), budgetMs)
    const aborted = new Promise(resolve => controller.signal.addEventListener('abort',
      () => resolve({ error: { code: 'timeout' } }), { once: true }))
    const onOptional429 = ms => {
      if (isActiveJob() && ms > 0) optionalCooldowns.set(targetUrl, Math.max(optionalCooldowns.get(targetUrl) ?? 0, Date.now() + ms))
    }
    try {
      return await Promise.race([fetchJson(targetUrl, controller.signal, null, onOptional429), aborted])
    } finally {
      clearTimeout(timer)
      parentSignal.removeEventListener('abort', onAbort)
    }
  }

  async function loadCodexReset(url, signal, previous, onRetryAfter, isActiveJob) {
    const origin = new URL(url).origin
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const optionalTimeoutMs = Math.max(15, Math.floor(timeoutMs * 0.65))
    const [forecastRes, feedRes, statusRes] = await Promise.all([
      fetchJson(`${origin}/api/forecast?tz=${encodeURIComponent(tz)}`, signal, null, onRetryAfter),
      fetchOptionalJson(`${origin}/api/feed?locale=zh`, signal, optionalTimeoutMs, isActiveJob),
      fetchOptionalJson(`${origin}/api/status-history`, signal, optionalTimeoutMs, isActiveJob)
    ])
    if (forecastRes.error) return { error: forecastRes.error }
    const now = Date.now()
    let remote = null
    try {
      remote = adaptCodexReset({
        forecast: forecastRes.data,
        feed: feedRes.error ? null : feedRes.data,
        status: statusRes.error ? null : statusRes.data,
        now
      })
    } catch {
      return { error: { code: 'invalid_feed' } }
    }
    if (!remote) return { error: { code: 'invalid_feed' } }
    const unchanged = previous?.remote != null && isDeepStrictEqual(previous.remote, remote)
    return { url, remote, etag: null, observedAt: unchanged ? (previous.observedAt ?? previous.fetchedAt) : now, fetchedAt: now }
  }

  async function load(url, signal, previous, onRetryAfter, isActiveJob) {
    if (isCodexResetUrl(url)) return loadCodexReset(url, signal, previous, onRetryAfter, isActiveJob)
    const res = await fetchJson(url, signal, previous?.etag ?? null, onRetryAfter)
    if (res.notModified && previous) {
      return { ...previous, observedAt: previous.observedAt ?? previous.fetchedAt, fetchedAt: Date.now() }
    }
    if (res.error) return { error: res.error }
    const remote = res.data
    if (!validFeed(remote)) return { error: { code: 'invalid_feed' } }
    const now = Date.now()
    const unchanged = previous?.remote != null && isDeepStrictEqual(previous.remote, remote)
    return { url, remote, etag: res.etag, observedAt: unchanged ? (previous.observedAt ?? previous.fetchedAt) : now, fetchedAt: now }
  }

  async function get({ enabled = false, url = defaultRadarUrl, refresh = false, unexpectedResets = [] } = {}) {
    const result = (entry, error = null) => {
      const remote = entry?.remote ?? null
      return { enabled, remote, fetchedAt: entry?.fetchedAt ?? null, error, stale: !!remote && !!error,
        ...buildCrossCheck(remote, unexpectedResets, Date.now(), entry?.observedAt ?? entry?.fetchedAt) }
    }
    if (enabled !== true) {
      clear()
      return result(null)
    }
    if ((cache && cache.url !== url) || (pending && pending.url !== url) || (retryAfter && retryAfter.url !== url)) clear()
    if (!validRadarUrl(url)) return result(null, { code: 'invalid_url' })
    const now = Date.now()
    if (retryAfter && now < retryAfter.until) return result(cache, { code: 'http', status: 429 })
    if (!refresh && cache && now - cache.fetchedAt < ttlMs) return result(cache)
    if (!pending) {
      const controller = new AbortController()
      const job = pending = { url, controller }
      const isActiveJob = () => pending === job
      const onRetryAfter = ms => {
        if (isActiveJob() && ms > 0) {
          const until = Date.now() + ms
          retryAfter = { url, until: Math.max(retryAfter?.url === url ? retryAfter.until : 0, until) }
        }
      }
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const aborted = new Promise(resolve => controller.signal.addEventListener('abort',
        () => resolve({ error: { code: 'timeout' } }), { once: true }))
      job.promise = Promise.race([load(url, controller.signal, cache, onRetryAfter, isActiveJob), aborted])
        .catch(() => ({ error: { code: 'unavailable' } }))
        .then(entry => {
          clearTimeout(timer)
          if (pending === job) {
            if (!entry.error) cache = entry
            pending = null
          }
          return entry
        })
    }
    const previous = cache
    const entry = await pending.promise
    return entry.error ? result(previous, entry.error) : result(entry)
  }

  return { get, clear }
}

function createDemoResetRadar(now, unexpectedResets) {
  const iso = hours => new Date(now + hours * 3600000).toISOString()
  const reset = {
    event_type: 'confirmed_reset', scope: 'weekly', source_id: 'x-tibo', source_name: 'X · Tibo (@thsottiaux)',
    source_url: 'https://x.com/thsottiaux', published_at: iso(-3.5), effective_at: iso(-3.25),
    summary_en: 'Codex weekly quotas reset for subscribers',
    summary_zh: 'Codex 订阅用户每周额度已重置'
  }
  const remote = {
    schema_version: 1, generated_at: iso(0), status: 'recently_reset', likelihood_score: 0.05,
    prediction: {
      window_start: iso(189), window_end: iso(261), prob_24h: 0.05, prob_48h: 0.1,
      median_interval_days: 9.5, iqr_days: 3, days_since_last_reset: 0.14, sample_size: 6,
      reasons_en: ['Weekly reset confirmed', 'Codex service restored'],
      reasons_zh: ['每周额度重置已确认', 'Codex 服务已恢复']
    },
    last_confirmed_reset: reset, active_announcement: null,
    recent_signals: [reset, {
      event_type: 'incident', source_id: 'openai-status', source_name: 'OpenAI Status',
      source_url: 'https://status.openai.com/', published_at: iso(-4),
      summary_en: 'Codex error rates return to normal', summary_zh: 'Codex 请求错误率恢复正常'
    }, { ...reset, published_at: iso(-231.5), effective_at: iso(-231.25),
      summary_en: 'Tibo confirms previous weekly reset', summary_zh: 'Tibo 确认上次每周额度重置' }],
    sources_monitored: ['x-tibo', 'x-tibo-replies', 'x-openai', 'openai-status']
  }
  return { enabled: false, demo: true, remote, fetchedAt: now, error: null, stale: false,
    ...buildCrossCheck(remote, unexpectedResets, now) }
}

module.exports = { createResetRadarClient, buildCrossCheck, createDemoResetRadar, adaptCodexReset }
