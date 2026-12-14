'use strict'

const defaultRadarUrl = 'https://codex-reset.com'

function validRadarUrl(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^https?:\/\//i.test(value) || /\s/.test(value)) return false
  const url = URL.parse(value)
  return !!url && !url.username && !url.password
}

function isCodexResetUrl(value) {
  if (!validRadarUrl(value)) return false
  const url = URL.parse(value)
  return url.protocol === 'https:' && url.hostname.toLowerCase() === 'codex-reset.com' &&
    (url.pathname === '' || url.pathname === '/')
}

module.exports = { defaultRadarUrl, validRadarUrl, isCodexResetUrl }
