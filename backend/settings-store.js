'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { cleanOverrides } = require('./pricing')

const defaults = {
  locale: 'auto', theme: 'dark', accentColor: '#3b96ff', fontScale: 'md', currency: 'CNY', exchangeRate: 7.25,
  refreshInterval: 5, quotaDisplayMode: 'remaining', autoOpenDocked: false, pricingOverrides: {}
}

function validate(value, previous = defaults) {
  const choice = (key, options) => options.includes(value[key]) ? value[key] : previous[key]
  const clamp = (key, min, max) => Number.isFinite(value[key]) ?
    Math.max(min, Math.min(max, value[key])) : previous[key]
  return {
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
    pricingOverrides: value.pricingOverrides && typeof value.pricingOverrides === 'object' && !Array.isArray(value.pricingOverrides)
      ? cleanOverrides(value.pricingOverrides) : previous.pricingOverrides
  }
}

function createSettingsStore(file = path.join(__dirname, '..', 'data', 'settings.json')) {
  let current = defaults
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (data && typeof data === 'object') current = validate(data)
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err
  }
  function save(patch) {
    const next = validate(patch, current)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      fs.renameSync(temp, file)
    } finally { fs.rmSync(temp, { force: true }) }
    current = next
    return current
  }
  return { get: () => current, save }
}

module.exports = { createSettingsStore }
