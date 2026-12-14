#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

const root = path.resolve(import.meta.dirname, '..')
const manifest = '.codex-plugin/plugin.json'
const bundles = ['app.js', 'app.css']
const files = [manifest, 'assets/logo.svg', 'hooks/hooks.json', 'skills/codex-usage-monitor/SKILL.md',
  'bin/ensure-server.js', 'bin/codex-usage-monitor.js', 'backend/pricing.js', 'backend/session-parser.js',
  'backend/settings-store.js', 'backend/quota-pace.js', 'backend/demo-fixture.js', 'backend/format.mjs', 'backend/consumption.mjs',
  'server.js', 'index.html', ...bundles, 'Start.ps1', 'scripts/dock-follower.ps1', 'LICENSE', 'README.md', 'package.json']

function checkBundles(options) {
  const built = () => bundles.every(file => fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile())
  if (built()) return
  if (!options['no-build']) {
    console.log('Building app.js and app.css: pnpm run build')
    if (options['dry-run']) return
    execFileSync('pnpm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  }
  if (!built()) throw new Error('Missing app.js or app.css. Run pnpm install && pnpm run build first.')
}

function marketplaceUpdate(file, dest, name) {
  const dir = path.dirname(file)
  // Codex resolves .agents/plugins/marketplace.json paths from the containing home/repo.
  const rootDir = path.basename(dir) === 'plugins' && path.basename(path.dirname(dir)) === '.agents'
    ? path.resolve(dir, '../..') : dir
  const relative = path.relative(rootDir, dest)
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    throw new Error(`For --register, place --dir under the marketplace root: ${rootDir}`)
  }
  const catalog = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { name: 'local', plugins: [] }
  if (!Array.isArray(catalog?.plugins)) throw new Error('Invalid marketplace: expected a plugins array')
  catalog.name ??= 'local'
  const existing = catalog.plugins.find(entry => entry?.name === name)
  const entry = existing ?? { name }
  entry.source = { source: 'local', path: './' + relative.split(path.sep).join('/') }
  entry.category ??= 'Developer Tools'
  entry.policy ??= { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }
  if (!existing) catalog.plugins.push(entry)
  return catalog
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', flush: true })
    fs.renameSync(tmp, file)
  } finally { fs.rmSync(tmp, { force: true }) }
}

function install() {
  const { values } = parseArgs({ options: {
    dir: { type: 'string' }, name: { type: 'string', default: 'codex-usage-monitor' },
    marketplace: { type: 'string' }, register: { type: 'boolean' },
    'no-build': { type: 'boolean' }, 'dry-run': { type: 'boolean' }
  } })
  const { name } = values
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('Use a kebab-case plugin name')
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const dest = path.resolve(values.dir ?? path.join(home, 'plugins', name))
  const marketplace = path.resolve(values.marketplace ?? path.join(os.homedir(), '.agents/plugins/marketplace.json'))
  const catalog = values.register && marketplaceUpdate(marketplace, dest, name)
  if (dest === root) throw new Error('Choose an installation directory separate from the source')
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    const prior = path.join(dest, manifest)
    if (!fs.existsSync(prior) || JSON.parse(fs.readFileSync(prior, 'utf8')).name !== name) {
      throw new Error(`Refusing to overwrite an unrelated directory: ${dest}`)
    }
  }
  checkBundles(values)
  if (values['dry-run']) {
    console.log(JSON.stringify({ dest, name, files, marketplace: catalog ? marketplace : null }, null, 2))
    return
  }
  for (const file of files) {
    const source = path.join(root, file), target = path.join(dest, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (file === manifest) writeJson(target, { ...JSON.parse(fs.readFileSync(source, 'utf8')), name })
    else fs.copyFileSync(source, target)
    if (file.startsWith('bin/')) fs.chmodSync(target, 0o755)
  }
  console.log(`Installed ${name} at ${dest}`)
  if (!values.dir) {
    const cacheRoot = path.join(home, 'plugins', 'cache')
    if (fs.existsSync(cacheRoot)) {
      for (const market of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
        if (!market.isDirectory()) continue
        const pluginCache = path.join(cacheRoot, market.name, name)
        if (!fs.existsSync(pluginCache)) continue
        for (const ver of fs.readdirSync(pluginCache, { withFileTypes: true })) {
          if (!ver.isDirectory()) continue
          const verDir = path.join(pluginCache, ver.name)
          if (!fs.existsSync(path.join(verDir, manifest))) continue
          for (const file of files) {
            if (file === manifest) continue
            const source = path.join(root, file), target = path.join(verDir, file)
            fs.mkdirSync(path.dirname(target), { recursive: true })
            fs.copyFileSync(source, target)
            if (file.startsWith('bin/')) fs.chmodSync(target, 0o755)
          }
          console.log(`Synced cached plugin copy at ${verDir}`)
        }
      }
    }
  }
  if (catalog) {
    writeJson(marketplace, catalog)
    console.log(`Registered in ${marketplace}. Enable ${name} in Codex /plugins and start a new session.`)
  }
}

try { install() } catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
