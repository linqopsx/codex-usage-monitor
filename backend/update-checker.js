'use strict'
const { version: packageVersion } = require('../package.json')

const REPO = 'linqopsx/codex-usage-monitor'
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`
const LATEST_RELEASE_WEB = `https://github.com/${REPO}/releases/latest`
const RELEASES_PAGE = `https://github.com/${REPO}/releases`
const TAG_PREFIX = `https://github.com/${REPO}/releases/tag/`
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

function parseSemver(value) {
  if (typeof value !== 'string') return null
  const match = SEMVER_RE.exec(value.trim())
  if (!match) return null
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3])
  if (![major, minor, patch].every(Number.isSafeInteger)) return null
  const pre = match[4] ? match[4].split('.') : []
  return { major, minor, patch, pre, normalized: `${major}.${minor}.${patch}${match[4] ? `-${match[4]}` : ''}` }
}

function compareSemver(a, b) {
  const pa = parseSemver(a), pb = parseSemver(b)
  if (!pa || !pb) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const sa = pa.pre[i], sb = pb.pre[i]
    if (sa === sb) continue
    const na = /^\d+$/.test(sa), nb = /^\d+$/.test(sb)
    if (na && nb) return Number(sa) > Number(sb) ? 1 : -1
    if (na !== nb) return na ? -1 : 1
    return sa > sb ? 1 : -1
  }
  return 0
}

function validReleaseUrl(value) {
  if (typeof value !== 'string') return false
  const parsed = URL.parse(value)
  return Boolean(parsed && parsed.protocol === 'https:' && parsed.hostname === 'github.com' &&
    parsed.pathname.startsWith(`/${REPO}/releases/`))
}

function validDownloadUrl(value) {
  if (typeof value !== 'string') return false
  const parsed = URL.parse(value)
  return Boolean(parsed && parsed.protocol === 'https:' && parsed.hostname === 'github.com' &&
    parsed.pathname.startsWith(`/${REPO}/releases/download/`) && parsed.pathname.endsWith('.tgz'))
}

function parseRetryAfter(headers, now = Date.now()) {
  const retryAfter = headers?.get?.('retry-after')
  if (retryAfter) {
    const trimmed = String(retryAfter).trim()
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const sec = Number(trimmed)
      if (Number.isFinite(sec) && sec > 0) return Math.max(60000, Math.ceil(sec * 1000))
    }
    const at = Date.parse(trimmed)
    if (Number.isFinite(at) && at > now) return Math.max(60000, at - now)
  }
  const resetEpoch = Number(headers?.get?.('x-ratelimit-reset'))
  if (Number.isFinite(resetEpoch) && resetEpoch * 1000 > now) {
    return Math.max(60000, resetEpoch * 1000 - now)
  }
  return 60000
}

function createUpdateChecker({
  currentVersion = packageVersion,
  fetchImpl = fetch,
  timeoutMs = 4500,
  cooldownMs = 60000
} = {}) {
  const userAgent = `codex-usage-monitor/${currentVersion} (+https://github.com/${REPO})`
  let cache = null, pending = null, rateLimitedUntil = 0

  function clear() {
    pending?.controller.abort()
    pending = cache = null
    rateLimitedUntil = 0
  }

  function basePayload(extra) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      status: 'error',
      releaseUrl: RELEASES_PAGE,
      releaseName: null,
      publishedAt: null,
      upgradeCommand: null,
      checkedAt: Date.now(),
      error: null,
      ...extra
    }
  }

  async function fetchViaRedirect(signal) {
    try {
      const res = await fetchImpl(LATEST_RELEASE_WEB, {
        method: 'GET',
        headers: { Accept: 'text/html', 'User-Agent': userAgent },
        signal,
        redirect: 'manual'
      })
      const location = res.headers?.get?.('location')
      await res.body?.cancel()
      if (!location || !location.startsWith(TAG_PREFIX)) return null
      const tag = decodeURIComponent(location.slice(TAG_PREFIX.length).split(/[?#]/)[0])
      const latest = parseSemver(tag)
      const cmp = latest && !latest.pre.length ? compareSemver(latest.normalized, currentVersion) : null
      if (!latest || cmp === null) return null
      const updateAvailable = cmp > 0
      return {
        etag: null,
        payload: basePayload({
          latestVersion: latest.normalized,
          updateAvailable,
          status: updateAvailable ? 'update_available' : 'up_to_date',
          releaseUrl: `${TAG_PREFIX}${encodeURIComponent(tag)}`,
          releaseName: `v${latest.normalized}`,
          publishedAt: null,
          upgradeCommand: null,
          checkedAt: Date.now(),
          error: null
        })
      }
    } catch {
      return null
    }
  }

  async function fetchLatest(signal, previous) {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': userAgent
    }
    if (previous?.etag) headers['If-None-Match'] = previous.etag
    try {
      const res = await fetchImpl(LATEST_RELEASE_API, { method: 'GET', headers, signal, redirect: 'error' })
      if (res.status === 304 && previous) {
        return { ...previous, payload: { ...previous.payload, checkedAt: Date.now(), error: null } }
      }
      if (res.status === 429 || (res.status === 403 && (res.headers?.get?.('x-ratelimit-remaining') === '0' || Boolean(res.headers?.get?.('retry-after'))))) {
        const retryMs = parseRetryAfter(res.headers)
        await res.body?.cancel()
        // Shared VPN/NAT IPs frequently exhaust unauthenticated api.github.com quota; fall back to the public tag redirect.
        const redirected = await fetchViaRedirect(signal)
        if (redirected) return redirected
        return { error: { code: 'rate_limited', status: res.status }, retryMs }
      }
      if (!res.ok) {
        await res.body?.cancel()
        return { error: { code: 'http', status: res.status } }
      }
      const data = await res.json()
      if (!data || typeof data !== 'object' || data.draft === true || data.prerelease === true) {
        return { error: { code: 'invalid_release' } }
      }
      const latest = parseSemver(data.tag_name)
      const cmp = latest && !latest.pre.length ? compareSemver(latest.normalized, currentVersion) : null
      if (!latest || cmp === null) return { error: { code: 'invalid_release' } }
      const releaseUrl = validReleaseUrl(data.html_url) ? data.html_url : RELEASES_PAGE
      const tgzAsset = Array.isArray(data.assets)
        ? data.assets.find(a => a && typeof a === 'object' && validDownloadUrl(a.browser_download_url))
        : null
      const upgradeCommand = tgzAsset ? `npx ${tgzAsset.browser_download_url}` : null
      const publishedAt = typeof data.published_at === 'string' && Number.isFinite(Date.parse(data.published_at))
        ? data.published_at : null
      const releaseName = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : `v${latest.normalized}`
      const updateAvailable = cmp > 0
      const payload = basePayload({
        latestVersion: latest.normalized,
        updateAvailable,
        status: updateAvailable ? 'update_available' : 'up_to_date',
        releaseUrl,
        releaseName,
        publishedAt,
        upgradeCommand,
        checkedAt: Date.now(),
        error: null
      })
      return { etag: res.headers?.get?.('etag') ?? null, payload }
    } catch (err) {
      return { error: { code: err instanceof SyntaxError ? 'invalid_release' : 'unavailable' } }
    }
  }

  async function check() {
    const now = Date.now()
    if (now < rateLimitedUntil) {
      return cache ? { ...cache.payload, error: { code: 'rate_limited', status: 429 } }
        : basePayload({ status: 'error', error: { code: 'rate_limited', status: 429 } })
    }
    if (cache && now - cache.payload.checkedAt < cooldownMs) return cache.payload
    if (!pending) {
      const controller = new AbortController()
      const job = pending = { controller }
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const aborted = new Promise(resolve => controller.signal.addEventListener('abort',
        () => resolve({ error: { code: 'timeout' } }), { once: true }))
      job.promise = Promise.race([fetchLatest(controller.signal, cache), aborted])
        .catch(() => ({ error: { code: 'unavailable' } }))
        .then(entry => {
          clearTimeout(timer)
          if (pending === job) {
            if (entry.retryMs > 0) rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + entry.retryMs)
            if (!entry.error && entry.payload) cache = entry
            pending = null
          }
          return entry
        })
    }
    const previous = cache
    const entry = await pending.promise
    if (entry.error) {
      return previous ? { ...previous.payload, error: entry.error }
        : basePayload({ status: 'error', error: entry.error })
    }
    return entry.payload
  }

  return { check, clear }
}

module.exports = {
  LATEST_RELEASE_API,
  LATEST_RELEASE_WEB,
  RELEASES_PAGE,
  parseSemver,
  compareSemver,
  createUpdateChecker
}
