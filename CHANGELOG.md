# Changelog

All notable changes to **Codex Usage Monitor** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Built-in **English / 简体中文** bilingual UI with browser locale auto-detection, `?lang=` override, and persisted `locale` setting in Control Center.
- Cross-platform GitHub Actions CI matrix (`ubuntu-latest`, `windows-latest`, `macos-latest`) verifying build and test suites.
- Adaptive dark/light SVG architecture diagrams (`docs/architecture-*.svg`) and English UI preview screenshots.
- Bilingual documentation (`README.md` in English + `README.zh-CN.md` in Simplified Chinese) and open-source maintainer governance files (`CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, GitHub issue & PR templates).
- npm packaging whitelist (`files`) and `prepublishOnly` build hook for `npx codex-usage-monitor` readiness.

### Fixed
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
