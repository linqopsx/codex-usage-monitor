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
    // Re-read latest on-disk settings before applying patch to avoid clobbering concurrent writers.
    const latestOnDisk = readJson(target)
    const base = latestOnDisk ? validate(latestOnDisk, current) : current
    const next = validate(patch, base)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      fs.renameSync(temp, target)
    } finally { fs.rmSync(temp, { force: true }) }
    current = next
    return current
  }
  return { file: target, get: () => current, save }
}

module.exports = { createSettingsStore, createMemorySettingsStore, defaultSettingsPath }
