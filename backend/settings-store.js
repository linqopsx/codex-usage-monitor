'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { cleanOverrides } = require('./pricing')
const { defaultRadarUrl, validRadarUrl } = require('./reset-radar-url')

const defaults = {
  resetRadarEnabled: false, resetRadarUrl: defaultRadarUrl,
  locale: 'auto', theme: 'dark', accentColor: '#3b96ff', fontScale: 'md', currency: 'CNY', exchangeRate: 7.25,
  refreshInterval: 5, quotaDisplayMode: 'remaining', autoOpenDocked: false, lowQuotaAlertPercent: 0, pricingOverrides: {}
}

function defaultSettingsPath() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  return path.join(home, 'usage-monitor', 'settings.json')
}

function legacySettingsPath() {
  return path.join(__dirname, '..', 'data', 'settings.json')
}

function validate(value, previous = defaults) {
  const invalidFeed = value.resetRadarUrl !== undefined && !validRadarUrl(value.resetRadarUrl)
  const choice = (key, options) => options.includes(value[key]) ? value[key] : previous[key]
  const clamp = (key, min, max) => Number.isFinite(value[key]) ?
    Math.max(min, Math.min(max, value[key])) : previous[key]
  return {
    resetRadarEnabled: invalidFeed ? false : choice('resetRadarEnabled', [true, false]),
    resetRadarUrl: invalidFeed ? previous.resetRadarUrl : value.resetRadarUrl ?? previous.resetRadarUrl,
    locale: choice('locale', ['auto', 'en', 'zh-CN']),
    theme: choice('theme', ['dark', 'light', 'system']),
    accentColor: typeof value.accentColor === 'string' && /^#[\da-f]{6}$/i.test(value.accentColor)
      ? value.accentColor : previous.accentColor,
    fontScale: choice('fontScale', ['sm', 'md', 'lg']),
    currency: choice('currency', ['CNY', 'USD']),
    exchangeRate: clamp('exchangeRate', .01, 10000),
    refreshInterval: Math.round(clamp('refreshInterval', 1, 3600)),
    quotaDisplayMode: choice('quotaDisplayMode', ['remaining', 'used']),
    autoOpenDocked: choice('autoOpenDocked', [true, false]),
    lowQuotaAlertPercent: Math.round(clamp('lowQuotaAlertPercent', 0, 50)),
    pricingOverrides: value.pricingOverrides && typeof value.pricingOverrides === 'object' && !Array.isArray(value.pricingOverrides)
      ? cleanOverrides(value.pricingOverrides) : previous.pricingOverrides
  }
}

function readJson(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return data && typeof data === 'object' ? data : null
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err
    return null
  }
}

function createMemorySettingsStore(initial = {}) {
  let current = validate(initial, defaults)
  return {
    file: null,
    get: () => current,
    save(patch) {
      current = validate(patch, current)
      return current
    }
  }
}

const lockSleepBuf = new Int32Array(new SharedArrayBuffer(4))

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

function tryCreateLock(lockPath, token) {
  const seed = `${lockPath}.${randomUUID()}.seed`
  try {
    fs.writeFileSync(seed, token, { flag: 'wx', mode: 0o600, flush: true })
    try {
      fs.linkSync(seed, lockPath)
      return true
    } catch (err) {
      if (err.code === 'EEXIST') return false
      if (err.code === 'EPERM' || err.code === 'ENOTSUP' || err.code === 'EXDEV') {
        const fd = fs.openSync(lockPath, 'wx', 0o600)
        try { fs.writeFileSync(fd, token, 'utf8') } finally { fs.closeSync(fd) }
        return true
      }
      throw err
    }
  } catch (err) {
    if (err.code === 'EEXIST') return false
    throw err
  } finally {
    fs.rmSync(seed, { force: true })
  }
}

function isAbandonedLock(lockPath) {
  let raw1, stat1
  try {
    raw1 = fs.readFileSync(lockPath, 'utf8').trim()
    stat1 = fs.statSync(lockPath)
  } catch { return null }
  if (raw1) {
    const ownerPid = Number(raw1.split(':')[0])
    if (pidAlive(ownerPid)) return null
    // Re-read after confirming ownerPid is dead: a live successor would carry a different UUID token.
    try {
      const raw2 = fs.readFileSync(lockPath, 'utf8').trim()
      return raw2 === raw1 ? raw1 : null
    } catch { return null }
  }
  // Empty file left only if a crash occurred mid-write on a non-hardlink fallback filesystem.
  if (Date.now() - stat1.mtimeMs <= 2000) return null
  try {
    const raw2 = fs.readFileSync(lockPath, 'utf8').trim()
    const stat2 = fs.statSync(lockPath)
    return !raw2 && stat2.mtimeMs === stat1.mtimeMs ? '' : null
  } catch { return null }
}

function reclaimStaleLock(lockPath) {
  const reclaimPath = `${lockPath}.reclaim`
  const reclaimToken = `${process.pid}:${randomUUID()}`
  if (!tryCreateLock(reclaimPath, reclaimToken)) {
    const abandonedReclaim = isAbandonedLock(reclaimPath)
    if (abandonedReclaim !== null) {
      // Only unlink if the exact abandoned reclaim token/empty-state is still present.
      try {
        if (fs.readFileSync(reclaimPath, 'utf8').trim() === abandonedReclaim) fs.rmSync(reclaimPath, { force: true })
      } catch {}
    }
    return
  }
  try {
    if (isAbandonedLock(lockPath) !== null) fs.rmSync(lockPath, { force: true })
  } finally {
    try {
      if (fs.readFileSync(reclaimPath, 'utf8').trim() === reclaimToken) fs.rmSync(reclaimPath, { force: true })
    } catch {}
  }
}

function withFileLock(target, fn) {
  const lockPath = `${target}.lock`
  const token = `${process.pid}:${randomUUID()}`
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const deadline = Date.now() + 2000
  while (!tryCreateLock(lockPath, token)) {
    reclaimStaleLock(lockPath)
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for settings lock: ${lockPath}`)
    Atomics.wait(lockSleepBuf, 0, 0, 15)
  }
  try {
    return fn()
  } finally {
    try {
      if (fs.readFileSync(lockPath, 'utf8').trim() === token) fs.rmSync(lockPath, { force: true })
    } catch {}
  }
}

function createSettingsStore(file) {
  const explicit = typeof file === 'string' && file.length > 0
  const target = explicit ? file : defaultSettingsPath()
  let current = defaults
  const primary = readJson(target)
  if (primary) {
    current = validate(primary)
  } else if (!explicit) {
    const legacy = readJson(legacySettingsPath())
    if (legacy) current = validate(legacy)
  }

  function save(patch) {
    return withFileLock(target, () => {
      // Re-read latest on-disk settings inside the lock before applying patch; never resurrect dropped or corrupted consent.
      const latestOnDisk = readJson(target)
      const base = latestOnDisk
        ? validate(latestOnDisk, { ...current, resetRadarEnabled: false, resetRadarUrl: defaultRadarUrl })
        : { ...current, resetRadarEnabled: false, resetRadarUrl: defaultRadarUrl }
      const next = validate(patch, base)
      const temp = `${target}.${randomUUID()}.tmp`
      try {
        fs.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
        fs.renameSync(temp, target)
      } finally { fs.rmSync(temp, { force: true }) }
      current = next
      return current
    })
  }
  function get({ fresh = false } = {}) {
    if (fresh) {
      const disk = readJson(target)
      // Never inherit cached consent when the file is missing or malformed.
      current = disk ? validate(disk) : { ...current, resetRadarEnabled: false, resetRadarUrl: defaultRadarUrl }
    }
    return current
  }
  return { file: target, get, save }
}

module.exports = { createSettingsStore, createMemorySettingsStore, defaultSettingsPath }
