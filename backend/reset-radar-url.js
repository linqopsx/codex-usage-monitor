'use strict'

const defaultRadarUrl = 'https://linqopsx.github.io/assets/ai-news/reset-radar.json'

function validRadarUrl(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^https?:\/\//i.test(value) || /\s/.test(value)) return false
  const url = URL.parse(value)
  return !!url && !url.username && !url.password
}

module.exports = { defaultRadarUrl, validRadarUrl }
