#!/usr/bin/env node
'use strict'
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const http = require('node:http')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')

function dashboardUrl(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected port 1–65535')
  return `http://127.0.0.1:${port}/`
}

// Bound the entire probe, including a listener that accepts but never finishes its reply.
function probeServer(port, timeout = 500) {
  const url = dashboardUrl(port) + 'health'
  return new Promise(resolve => {
    const req = http.get(url, { agent: false, signal: AbortSignal.timeout(timeout) }, res => {
      let body = ''
      res.on('data', chunk => {
        body += chunk
        if (body.length > 64) res.destroy()
      })
      res.on('end', () => {
        if (res.statusCode === 200 && body === 'usage-monitor') {
          const headerMode = String(res.headers['x-monitor-mode'] || 'live').toLowerCase()
          resolve({ running: true, mode: headerMode === 'demo' ? 'demo' : 'live' })
        } else {
          resolve({ running: false, mode: null })
        }
      })
      res.on('close', () => resolve({ running: false, mode: null }))
      res.on('error', () => resolve({ running: false, mode: null }))
    })
    req.on('error', () => resolve({ running: false, mode: null }))
  })
}

async function isRunning(port, timeout = 500) {
  return (await probeServer(port, timeout)).running
}

async function ensureServer({ port = Number(process.env.USAGE_PORT || 48731),
  pluginRoot = path.resolve(__dirname, '..'), waitMs = 1200, demo = false } = {}) {
  const url = dashboardUrl(port)
  const expectedMode = demo ? 'demo' : 'live'
  const existing = await probeServer(port)
  if (existing.running) {
    if (existing.mode !== expectedMode) {
      return { ok: false, url, port, started: false, error: 'mode-mismatch', runningMode: existing.mode }
    }
    return { ok: true, url, port, started: false }
  }

  const root = path.resolve(pluginRoot)
  const env = { ...process.env, USAGE_PORT: String(port) }
  if (demo) env.CODEX_USAGE_MONITOR_DEMO = '1'
  else delete env.CODEX_USAGE_MONITOR_DEMO
  const child = spawn(process.execPath, [path.join(root, 'server.js')], {
    cwd: root, env, detached: true, windowsHide: true, stdio: 'ignore'
  })
  await once(child, 'spawn')
  child.unref()
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    await sleep(Math.min(150, deadline - Date.now()))
    const remaining = deadline - Date.now()
    if (remaining > 0) {
      const probe = await probeServer(port, Math.min(500, remaining))
      if (probe.running) {
        if (probe.mode !== expectedMode) {
          return { ok: false, url, port, started: false, error: 'mode-mismatch', runningMode: probe.mode }
        }
        return { ok: true, url, port, started: true }
      }
    }
    if (child.exitCode !== null) break
  }
  return { ok: false, url, port, started: false }
}

async function warmDashboard() {
  const result = await ensureServer()
  if (!result.started || process.env.CODEX_USAGE_MONITOR_NO_AUTO_OPEN === '1') return
  const { createSettingsStore } = require('../backend/settings-store')
  if (createSettingsStore().get().autoOpenDocked !== true) return
  const child = spawn(process.execPath, [path.join(__dirname, 'codex-usage-monitor.js'), 'open', '--dock-right', '--port', String(result.port)], {
    detached: true, windowsHide: true, stdio: 'ignore'
  })
  child.on('error', () => {}) // Opening a window is best-effort; always let the session start.
  child.unref()
}

function drainInput() {
  return new Promise(resolve => {
    const timer = setTimeout(done, 300).unref()
    function done() {
      clearTimeout(timer)
      process.stdin.pause()
      resolve()
    }
    process.stdin.once('error', done).once('end', done).once('close', done).resume()
  })
}

if (require.main === module) {
  // The SessionStart contract is fail-open, even with invalid settings or a busy port.
  let finished = false
  function finish() {
    if (finished) return
    finished = true
    process.stdout.write('{"continue":true}\n', () => process.exit(0))
  }
  // Leave headroom for process startup and stdout before Codex's five-second deadline.
  setTimeout(finish, 3500)
  Promise.allSettled([drainInput(), warmDashboard()]).then(finish)
}

module.exports = { dashboardUrl, probeServer, isRunning, ensureServer }
