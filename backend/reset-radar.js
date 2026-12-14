'use strict'
const { defaultRadarUrl, validRadarUrl } = require('./reset-radar-url')

const day = 86400000
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string')

function validFeed(data) {
  if (!isObject(data) || data.schema_version !== 1) return false
  const { prediction, last_confirmed_reset, active_announcement, recent_signals = [] } = data
  if (data.status != null && !['announced_upcoming', 'recently_reset', 'high', 'elevated', 'low', 'quiet'].includes(data.status)) return false
  if (prediction != null && (!isObject(prediction) ||
      !strings(prediction.reasons_en ?? []) || !strings(prediction.reasons_zh ?? []) ||
      !['median_interval_days', 'days_since_last_reset'].every(k => prediction[k] == null || Number.isFinite(prediction[k])))) return false
  const validDate = value => value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)))
  const validSignal = item => isObject(item) &&
    ['event_type', 'source_name', 'source_url', 'summary_en', 'summary_zh', 'excerpt'].every(k => item[k] == null || typeof item[k] === 'string') &&
    ['effective_at', 'published_at', 'expected_window_start', 'expected_window_end'].every(k => validDate(item[k]))
  return validDate(data.generated_at) && validDate(prediction?.window_start) && validDate(prediction?.window_end) &&
    (last_confirmed_reset == null || validSignal(last_confirmed_reset)) &&
    (active_announcement == null || validSignal(active_announcement)) &&
    Array.isArray(recent_signals) && recent_signals.every(validSignal)
}

function buildCrossCheck(remote, unexpectedResets = [], now = Date.now()) {
  const recent = (at, days = 1) => {
    const age = now - Date.parse(at)
    return age >= 0 && age <= days * day
  }
  const localReset = unexpectedResets.filter(event => recent(event.detectedAt, 3))
    .sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt))[0] ?? null
  const confirmation = [remote?.last_confirmed_reset, ...(remote?.recent_signals ?? [])].find(event =>
    event?.event_type === 'confirmed_reset' && recent(event.effective_at ?? event.published_at))
  const confirmed = confirmation || (remote?.status === 'recently_reset' &&
    (!remote.generated_at || recent(remote.generated_at)))
  const announcement = remote?.active_announcement
  const end = announcement?.expected_window_end ?? announcement?.effective_at ?? announcement?.expected_window_start
  let verdict = 'monitoring'
  if (confirmed && recent(localReset?.detectedAt)) verdict = 'verified_active'
  else if (announcement && (end == null || Date.parse(end) > now)) verdict = 'announced_upcoming'
  else if (confirmed) verdict = 'announced_unconfirmed'
  else if (localReset) verdict = 'silent_local_reset'
  return { verdict, localReset }
}

function createResetRadarClient({ fetchImpl = fetch, ttlMs = 300000, timeoutMs = 3500 } = {}) {
  let cache, pending

  function clear() {
    pending?.controller.abort()
    pending = cache = null
  }

  async function load(url, signal, previous) {
    const headers = { Accept: 'application/json' }
    if (previous?.etag) headers['If-None-Match'] = previous.etag
    try {
      const response = await fetchImpl(url, { method: 'GET', headers, signal, redirect: 'error' })
      if (response.status === 304 && previous) return { ...previous, fetchedAt: Date.now() }
      if (!response.ok) {
        await response.body?.cancel()
        return { error: { code: 'http', status: response.status } }
      }
      const remote = await response.json()
      if (!validFeed(remote)) return { error: { code: 'invalid_feed' } }
      return { url, remote, etag: response.headers.get('etag'), fetchedAt: Date.now() }
    } catch (error) {
      const code = error instanceof SyntaxError ? 'invalid_feed' : 'unavailable'
      return { error: { code } }
    }
  }

  async function get({ enabled = false, url = defaultRadarUrl, refresh = false, unexpectedResets = [] } = {}) {
    const result = (entry, error = null) => {
      const remote = entry?.remote ?? null
      return { enabled, remote, fetchedAt: entry?.fetchedAt ?? null, error, stale: !!remote && !!error,
        ...buildCrossCheck(remote, unexpectedResets) }
    }
    if (enabled !== true) {
      clear()
      return result(null)
    }
    if ((cache && cache.url !== url) || (pending && pending.url !== url)) clear()
    if (!validRadarUrl(url)) return result(null, { code: 'invalid_url' })
    if (!refresh && cache && Date.now() - cache.fetchedAt < ttlMs) return result(cache)
    if (!pending) {
      const controller = new AbortController()
      const job = pending = { url, controller }
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const aborted = new Promise(resolve => controller.signal.addEventListener('abort',
        () => resolve({ error: { code: 'timeout' } }), { once: true }))
      job.promise = Promise.race([load(url, controller.signal, cache), aborted]).then(entry => {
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
    summary_en: 'Weekly Codex limits have been reset for subscribers.',
    summary_zh: '订阅用户的 Codex 每周额度已重置。'
  }
  const remote = {
    schema_version: 1, generated_at: iso(0), status: 'recently_reset', likelihood_score: 0.08,
    prediction: {
      window_start: iso(189), window_end: iso(261), median_interval_days: 9.5, iqr_days: 3,
      days_since_last_reset: 0.14, sample_size: 6,
      reasons_en: ['Tibo confirmed a weekly reset after service recovered.', 'The last six intervals had a median of 9.5 days.'],
      reasons_zh: ['服务恢复后，Tibo 确认每周额度已重置。', '最近六次重置的间隔中位数为 9.5 天。']
    },
    last_confirmed_reset: reset, active_announcement: null,
    recent_signals: [reset, {
      event_type: 'hint', source_id: 'openai-status', source_name: 'OpenAI Status',
      source_url: 'https://status.openai.com/', published_at: iso(-4),
      summary_en: 'Codex requests have recovered after elevated errors.', summary_zh: 'Codex 请求错误率已恢复正常。'
    }, { ...reset, published_at: iso(-231.5), effective_at: iso(-231.25),
      summary_en: 'Previous weekly reset confirmed.', summary_zh: '上一次每周额度重置已确认。' }],
    sources_monitored: ['x-tibo', 'x-tibo-replies', 'x-openai', 'openai-status']
  }
  return { enabled: false, demo: true, remote, fetchedAt: now, error: null, stale: false,
    ...buildCrossCheck(remote, unexpectedResets, now) }
}

module.exports = { createResetRadarClient, buildCrossCheck, createDemoResetRadar }
