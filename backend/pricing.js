'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// USD per million tokens. Unpublished variants are estimates for comparison.
const table = new Map()
function rates(input, cachedInput, output, cacheWriteInput = input) {
  return { input, cachedInput, cacheWriteInput, output }
}
function add(id, short, long = null, estimated = false) {
  const displayName = id === 'codex-auto-review' ? 'Codex Auto Review' :
    id.replace(/^gpt/, 'GPT').replace(/-([a-z])/g, (_, c) => ' ' + c.toUpperCase())
  table.set(id, { displayName, short, long, estimated })
}
for (const id of ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra']) {
  add(id, rates(8, .4, 40, 10), rates(16, .8, 60, 20), true)
}
for (const id of ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol']) {
  add(id, rates(5, .5, 30), rates(10, 1, 45), true)
}
for (const id of ['gpt-6.1-terra', 'gpt-5.6-terra']) add(id, rates(2.5, .25, 15), rates(5, .5, 22.5), true)
for (const id of ['gpt-6-luna', 'gpt-5.6-luna']) add(id, rates(.75, .075, 4.5), null, true)
add('gpt-5.5-pro', rates(30, 30, 180), rates(60, 60, 270))
add('gpt-5.5', rates(5, .5, 30), rates(10, 1, 45))
add('gpt-5.4-pro', rates(30, 30, 180), rates(60, 60, 270))
add('gpt-5.4', rates(2.5, .25, 15), rates(5, .5, 22.5))
add('gpt-5.4-mini', rates(.75, .075, 4.5))
add('gpt-5.4-nano', rates(.2, .02, 1.25))
add('gpt-5.3-codex', rates(1.75, .175, 14))
add('gpt-5.2-pro', rates(21, 21, 168))
add('gpt-5.2', rates(1.75, .175, 14))
add('gpt-5.1', rates(1.25, .125, 10))
add('gpt-5-pro', rates(15, 15, 120))
add('gpt-5', rates(1.25, .125, 10))
add('gpt-5-mini', rates(.25, .025, 2))
add('gpt-5-nano', rates(.05, .005, .4))
add('gpt-4.1', rates(2, .5, 8))
add('gpt-4.1-mini', rates(.4, .1, 1.6))
add('gpt-4.1-nano', rates(.1, .025, .4))
add('gpt-4o', rates(2.5, 1.25, 10))
add('gpt-4o-mini', rates(.15, .075, .6))
add('o4-mini', rates(1.1, .275, 4.4))
add('o3-pro', rates(20, 20, 80))
add('o3', rates(2, .5, 8))
add('o3-mini', rates(1.1, .55, 4.4))
add('codex-auto-review', rates(.25, .025, 2), null, true)

function cleanRates(value) {
  const result = {}
  for (const key of ['input', 'cachedInput', 'cacheWriteInput', 'output']) {
    const n = value?.[key]
    if (Number.isFinite(n) && n >= 0 && n <= 1e6) result[key] = n
  }
  return result
}

function cleanOverrides(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([id]) => /^[\w][\w./:-]{0,127}$/.test(id) && !Object.hasOwn(Object.prototype, id))
    .map(([id, entry]) => [id, cleanRates(entry)])
    .filter(([, entry]) => Object.keys(entry).length))
}

let cachedConfig = { file: null, mtimeMs: -1, size: -1, version: 'none', data: {} }

function readConfigState(ignoreConfig = false) {
  if (ignoreConfig) return { version: 'isolated', data: {} }
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const file = path.join(home, 'usage-monitor', 'config.json')
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  if (!stat) {
    cachedConfig = { file, mtimeMs: -1, size: -1, version: 'none', data: {} }
    return cachedConfig
  }
  if (cachedConfig.file === file && cachedConfig.mtimeMs === stat.mtimeMs && cachedConfig.size === stat.size) {
    return cachedConfig
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const data = cleanOverrides(parsed?.pricingOverrides ?? parsed?.pricing ?? parsed)
    cachedConfig = { file, mtimeMs: stat.mtimeMs, size: stat.size, version: `${file}:${stat.mtimeMs}:${stat.size}`, data }
    return cachedConfig
  } catch {
    return cachedConfig.file === file ? cachedConfig : { version: 'error', data: {} }
  }
}

function createPricingSnapshot(overrides = {}, { ignoreConfig = false } = {}) {
  const state = readConfigState(ignoreConfig)
  const cleaned = cleanOverrides(overrides)
  const fingerprint = `${state.version}|${JSON.stringify(cleaned)}`
  return { config: state.data, overrides: cleaned, fingerprint }
}

function getPricingFingerprint(overrides = {}, options) {
  return createPricingSnapshot(overrides, options).fingerprint
}

function resolveModelInfoFromSnapshot(id, snapshot) {
  const base = table.get(id)
  const custom = snapshot.overrides[id] || {}
  const cfg = snapshot.config[id] || {}
  const patch = { ...cfg, ...custom }
  const source = Object.keys(custom).length ? 'override' : Object.hasOwn(snapshot.config, id) ? 'config' :
    !base ? 'unknown' : base.estimated ? 'estimated' : 'builtin'
  const merge = original => ({ ...original, ...patch,
    cacheWriteInput: patch.cacheWriteInput ?? patch.input ?? original.cacheWriteInput })
  return { id, displayName: base?.displayName ?? id, known: source !== 'unknown', source,
    estimated: source === 'estimated', short: merge(base?.short ?? rates(0, 0, 0)),
    long: base?.long ? merge(base.long) : null }
}

function pricingSnapshot(overrides, options) {
  // "config" and "fingerprint" are also valid model IDs with rate objects.
  return typeof overrides?.fingerprint === 'string' && overrides.config && overrides.overrides
    ? overrides : createPricingSnapshot(overrides, options)
}

function resolveModelInfo(id, overrides = {}, options) {
  return resolveModelInfoFromSnapshot(id, pricingSnapshot(overrides, options))
}

function calculateCost(modelId, usage, overrides, options) {
  const model = resolveModelInfo(modelId, overrides, options)
  const input = usage.inputTokens ?? usage.input_tokens ?? 0
  const cached = usage.cachedInputTokens ?? usage.cached_input_tokens ?? 0
  const writes = usage.cacheWriteInputTokens ?? usage.cache_write_input_tokens ?? 0
  const output = usage.outputTokens ?? usage.output_tokens ?? 0
  const tier = input > 272000 && model.long ? 'long' : 'short'
  const r = model[tier]
  // Cached and cache-write tokens are subsets of input; reasoning is part of output.
  const usd = (Math.max(0, input - cached - writes) * r.input + cached * r.cachedInput +
    writes * r.cacheWriteInput + output * r.output) / 1e6
  const savedUsd = cached * Math.max(0, r.input - r.cachedInput) / 1e6
  return { usd, savedUsd, tier, source: model.source, known: model.known, rates: r }
}

function getPricingCatalog(overrides = {}, options) {
  const snapshot = pricingSnapshot(overrides, options)
  const ids = new Set([...table.keys(), ...Object.keys(snapshot.config), ...Object.keys(snapshot.overrides)])
  return Array.from(ids, id => resolveModelInfoFromSnapshot(id, snapshot))
}

module.exports = {
  resolveModelInfo, calculateCost, getPricingCatalog, cleanOverrides,
  createPricingSnapshot, getPricingFingerprint
}
