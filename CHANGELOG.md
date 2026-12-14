# Changelog

All notable changes to **Codex Usage Monitor** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-14

### Added
- **Built-in Demo Mode (`--demo`)**: Run `codex-usage-monitor --demo` or `start --demo` to explore a full multi-account, multi-model interactive dashboard with zero local logs required.
- **Single-Line `statusline` & Polished Bilingual CLI**: Added `codex-usage-monitor statusline [--plain] [--json]` for tmux / Starship / Codex CLI integration, zero-argument default dashboard launch (`npx codex-usage-monitor`), and Unicode progress-bar CLI tables in English & Chinese.
- **52-Week Activity Heatmap & Share Card Export**: Added a GitHub-style daily coding activity heatmap (active days, streak, peak day) and one-click Apple-style SVG Share Card export in the Usage view.
- **Smart Multi-Account Quota Switcher & Low-Quota Alert**: Automatically reveals an account selector inside Quota Pools when multiple hashed Codex accounts are present, plus configurable low-quota alert thresholds (`Off / 10% / 20% / 30%`).
- **Byte-Offset Incremental Append Parser**: Appended active `.jsonl` logs now stream only newly written bytes (with safe mid-write partial line handling), cutting live-session scan overhead dramatically.
- **ETag / `304 Not Modified` Caching**: `/api/overview` now drops duplicate legacy `rows` payload and serves `304 Not Modified` when logs and settings are unchanged.
- **Built-in EN / 简体中文 Bilingual UI**: Auto-detects browser locale with persisted `locale` setting, adaptive dark/light SVG architecture diagrams, and English UI previews.
- **Cross-Platform CI & Node.js >= 22.12**: Verified 3-OS GitHub Actions matrix (`ubuntu-latest`, `windows-latest`, `macos-latest`) on Node 22 LTS & Node 24, plus npm `files` packaging whitelist.

### Fixed
- Persist settings to `${CODEX_HOME}/usage-monitor/settings.json` (with automatic legacy `data/settings.json` fallback) so `npx` / global installs never write into read-only package directories.
- Hot-reload `${CODEX_HOME}/usage-monitor/config.json` pricing overrides by `mtimeMs` without restarting the server.
- Normalize Windows 8.3 short paths (`fs.realpathSync.native`) in shortcut integration tests and eliminate system-theme dark-mode first-paint flash.
- Sync updated runtime files into existing Codex plugin cache copies during plugin installation (`install-codex-plugin.mjs`).

## [1.2.0] - 2026-12-13

### Added
- Recommended default workflow targeting the Codex Desktop built-in right-side browser via Skill + silent `SessionStart` keepalive.
- Optional DPI-aware magnetic right-docking companion window on Windows (`-DockRight`, `-TopMost`, `-CreateShortcut`) with 0px DWM border alignment and live window following.
- Isolated pure-white Chrome/Edge app titlebar styling and web manifest matching Codex Desktop light chrome.

### Fixed
- Clip `GlassTabs` vertical WebGL canvas bleed below sticky header.
- Extend fresh Chrome app profile launch wait timeout to 8s.
- Anchor root bundle ignores in `.gitignore` and track `src/styles/app.css`.

## [1.1.0] - 2026-12-11

### Added
- Official Codex plugin packaging (`.codex-plugin/plugin.json`), `SessionStart` fail-open keepalive hook, bundled Skill, and cross-platform CLI (`ensure`, `status`, `summary`, `open`, `stop`).
- Atomic plugin installer (`scripts/install-codex-plugin.mjs`) supporting local marketplace registration and `--dry-run`.
- Plugin integration test suite (`tests/plugin.test.mjs`).

## [1.0.0] - 2026-12-10

### Added
- Initial open-source release of Codex Usage Monitor.
- Local-first incremental `(mtimeMs, size)` JSONL log scanner, pricing engine, 5-hour/weekly quota pace forecasting, Guardian safety-review deduplication, loopback HTTP server, and responsive React 19 + `@lec-space/ui` dashboard.
