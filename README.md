# Codex Usage Monitor

<p align="left">
  <a href="https://github.com/linqopsx/codex-usage-monitor/releases"><img alt="Release" src="https://img.shields.io/github/v/release/linqopsx/codex-usage-monitor?style=flat-square&color=10B981" /></a>
  <img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="UI @lec-space/ui" src="https://img.shields.io/badge/UI-%40lec--space%2Fui-0071E3?style=flat-square" />
  <a href="./LICENSE"><img alt="License GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" /></a>
</p>

<p align="left">
  <strong>English</strong> &nbsp;·&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

A **local-first**, zero-telemetry observability dashboard and official-style plugin for **OpenAI Codex (Desktop & CLI)** — tracking real-time throughput (TPS), time-to-first-token (TTFT), 5-segment context window composition, cache savings, and 5-hour / weekly quota depletion pace.

Built to adapt seamlessly between the **Codex Desktop built-in right side panel (`360–420px`)** and **full-width standalone desktop windows (`1140px+`)**, powered by [`@lec-space/ui`](https://github.com/lec-org/lec-ui) (dual-layer Apple HIG macOS 27 design system) and [`@lec-space/icons`](https://github.com/lec-org/lec-icons).

---

## Preview

<table>
  <tr>
    <td width="68%" valign="top">
      <p align="center"><b>Desktop Wide Mode (Dark · 1140×780)</b></p>
      <img src="docs/preview-desktop-dark.png" alt="Desktop Dark Dashboard" />
    </td>
    <td width="32%" valign="top">
      <p align="center"><b>Compact Side Panel Mode (Light · 400×800)</b></p>
      <img src="docs/preview-sidepanel-light.png" alt="Side Panel Light Dashboard" />
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart LR
  Logs["Local Codex Logs\n~/.codex/sessions/*.jsonl"] --> Scanner["Incremental Scanner\n(mtimeMs, size) cache · <10ms hot scan"]
  Scanner --> Pricing["Pricing Engine\nTiered models, cache savings & overrides"]
  Scanner --> Pace["Quota Pace Engine\n5h / weekly depletion forecast"]
  Scanner --> Guardian["Guardian Deduplicator\nresponse_id isolated safety ledger"]
  Pricing & Pace & Guardian --> Server["Loopback HTTP Server\n127.0.0.1:48731 · Zero framework"]
  Pricing & Pace & Guardian --> CLI["Cross-Platform CLI\nstatus · summary · open · stop"]
  Server --> UI["React 19 Dashboard\nOverview · Consumption · Details · Settings"]
  Hook["Codex SessionStart Hook\n& Built-in Skill"] --> Server
  Hook --> CLI
```

---

## Key Features

### 1. Real-Time Monitoring (`Overview`)
- **Compact 4-Column Live Telemetry**: Output throughput (`TPS` + valid-turn average), Time-to-First-Token (`TTFT` + average), prompt cache hit rate & saved cost, and per-turn / cumulative session cost (`USD $` / `CNY ¥`).
- **5-Segment Context Window Breakdown**: Real-time token attribution across *Tool Calls & Results / Reasoning / System & Other / User Input / Assistant Output*, alongside active model, reasoning effort (`low` / `medium` / `high`), workspace `cwd`, and remaining headroom.
- **5-Hour & Weekly Quota Pace Forecasting**: Toggle between *Remaining* and *Used* views with inline elapsed-time markers and linear depletion forecasts (projected end-of-window balance or early exhaustion countdown).
- **Searchable Session Selector & Source Filtering**: Filter by **All / Desktop / CLI** or search by title, workspace directory, and model. Automatically extracts clean task titles for unindexed `codex exec` / CLI sessions by skipping injected system prompts.

### 2. Consumption Analytics (`Consumption`)
- Filter by **Current 5h / Current Week / Today / 7d / 14d / 30d / All / Custom Date Range** combined with **All / Desktop / CLI / Subagent** sources.
- Interactive token & cost trend charts, model breakdown donut, per-model summary table, workspace (`cwd`) leaderboard, and session rankings.
- **Dedicated Guardian / `codex-auto-review` Observability**: Deduplicates background safety-review calls by `response_id` and reports them separately so normal session ledgers stay unpolluted.
- One-click **CSV / JSON** export with built-in CSV formula-injection protection.

### 3. Per-Turn & Step Drilldown (`Details`)
- Switch between per-turn inspection and model-level aggregation.
- Multi-metric session trendline (Total Tokens / Input / TPS / TTFT / Cache Rate / Cost).
- Sortable turn table: expand any turn to inspect aggregated tool-call counts and individual underlying API `steps`.

### 4. Control Center (`Settings`)
- **Appearance & Behavior**: Dark / Light / System theme, custom accent color, font scale, default quota view, and visibility-aware auto-refresh (pauses polling in hidden tabs).
- **Pricing & Currency**: Configurable currency (`USD` / `CNY`), exchange rate, built-in pricing catalog across OpenAI/Codex models (including long-context tiers), and per-model custom overrides.
- **Scanner Diagnostics**: Incremental `(mtimeMs, size)` cache metrics (`<10ms` warm scans), forced full rescan, and graceful server shutdown.

---

## Quick Start

### Prerequisites
- **Node.js >= 24**
- **pnpm** (for installing dependencies and bundling the frontend)
- Existing local OpenAI Codex session logs (`$CODEX_HOME/sessions` or `~/.codex/sessions`)

### Clone & Build

```bash
git clone https://github.com/linqopsx/codex-usage-monitor.git
cd codex-usage-monitor
pnpm install --frozen-lockfile
pnpm run build
```

### Run Standalone (macOS / Linux / Windows)

```bash
node server.js
# or
pnpm start
```

Then open <http://127.0.0.1:48731/>.

---

## Install as a Codex Plugin (Auto-Keepalive Hook + Skill)

### One-Command Installation

From the cloned repository:

```bash
pnpm run install:plugin
```

The installer builds `app.js` and `app.css` if missing, copies only runtime assets to `${CODEX_HOME}/plugins/codex-usage-monitor` (default `~/.codex/plugins/codex-usage-monitor`), and atomically registers the plugin in `~/.agents/plugins/marketplace.json` without overwriting other plugins. The installed plugin runs directly on Node.js 24+ with zero `node_modules` required.

Then enable **Codex Usage Monitor** in Codex Desktop's Plugins panel or via `/plugins` in Codex CLI, review/trust the `SessionStart` hook in `/hooks` if prompted, and start a new session.

### Recommended Workflow: Codex Built-In Side Browser
1. Once enabled, `SessionStart` silently keeps `http://127.0.0.1:48731/` warm in the background without popping external windows.
2. Ask Codex to open the usage monitor (or open `http://127.0.0.1:48731/` directly in Codex Desktop's right-side built-in browser).
3. Ask quick questions like *"How long will my weekly quota last?"* or *"How much did I spend in the last 7 days?"* — the bundled Skill invokes the local CLI directly inside the chat.

### Optional: Windows Magnetic Side-Dock Window

For a persistent companion window across chat switches on Windows:

```powershell
# Dock magnetically to the right edge of Codex Desktop (DPI-aware, live-following)
.\Start.ps1 -DockRight -TopMost

# Compact standalone app window (420×860)
.\Start.ps1 -Compact

# Create a Start Menu shortcut bound to Ctrl+Alt+U
.\Start.ps1 -CreateShortcut

# Service-only / restart / graceful shutdown
.\Start.ps1 -ServiceOnly
.\Start.ps1 -Restart
.\Start.ps1 -Stop
```

### Cross-Platform CLI

```bash
node bin/codex-usage-monitor.js ensure
node bin/codex-usage-monitor.js status --json
node bin/codex-usage-monitor.js summary --range 7d --source terminal --json
node bin/codex-usage-monitor.js open --compact
node bin/codex-usage-monitor.js open --dock-right --top-most
node bin/codex-usage-monitor.js stop
node bin/codex-usage-monitor.js --help
```

- Supported `--range`: `today | cycle5h | cycle7d | 7d | 14d | 30d | all`
- Supported `--source`: `all | vscode | cli | exec | terminal | subagent`
- Custom port via `USAGE_PORT` or `--port`

---

## Testing

```bash
pnpm run build
pnpm test
# Runs: node --test tests/*.test.mjs
```

The test suite verifies pricing tiers & overrides, quota pace math, incremental log parsing & Guardian deduplication, loopback HTTP security & endpoints, plugin packaging/marketplace merge, `SessionStart` hook fail-open behavior, and Windows launcher/docking helpers.

---

## Security & Privacy

- **100% Local-First**: Reads only local `CODEX_HOME` (`~/.codex`) session logs; sends zero telemetry or external network requests.
- **Loopback-Only Isolation**: Binds strictly to `127.0.0.1` and validates `Host`, `Origin`, and `Sec-Fetch-Site` on `/api/*` endpoints to block cross-site requests.
- **Minimal Metadata Exposure**: Account identifiers are hashed and truncated to 8-character anonymous tags. Full conversation bodies and tool payloads are never cached in memory or exposed via API responses.

See [SECURITY.md](./SECURITY.md) for the full threat model and vulnerability reporting instructions.

---

## Contributing & License

Contributions, bug reports, and feature ideas are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md).

- Quota time-marker and pace-forecasting concepts are adapted from [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor) (`QuotaPoolsWidget.js`, GPL-3.0), independently implemented for Codex windows in `backend/quota-pace.js`.
- UI components and icons are powered by [`@lec-space/ui`](https://github.com/lec-org/lec-ui) and [`@lec-space/icons`](https://github.com/lec-org/lec-icons).
- Licensed under **GNU General Public License v3.0** — see [LICENSE](./LICENSE).
