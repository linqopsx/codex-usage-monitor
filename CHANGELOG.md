# Changelog

All notable changes to **Codex Usage Monitor** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-12-14

### Added
- **Opt-In Tibo Reset Radar (`codex-reset.com` CC BY 4.0 + Local Cross-Verification)**:
  - Off by default with explicit opt-in consent bound to the displayed feed URL in Settings (custom feed URLs supported under collapsed Advanced disclosure).
  - Aggregates the documented public `codex-reset.com` REST APIs (`/api/forecast`, `/api/feed?locale=zh`, `/api/status-history`) through a backend adapter (`backend/reset-radar.js`) with descriptive `User-Agent`, isolated optional-endpoint timeouts, strict schema validation, and `Retry-After` backoff — plus full compatibility with custom single-file `reset-radar.json` feeds.
  - Cross-checks global reset announcements and service incidents against **local unexpected quota drops** detected directly from your Codex `.jsonl` logs (`backend/session-parser.js`) across accounts and `limit_id` pools.
  - Apple HIG circular probability ring (`24h` / `48h` horizons), live-ticking elapsed clock, local peak-hour window, service degradation tags, segmented `All | Confirmed` signal cards, and visible CC BY 4.0 attribution (`Data: codex-reset.com`).
- **Zero-Telemetry Manual Update Checker (`POST /api/check-update`)**:
  - New **Version & Updates** card in Settings (`backend/update-checker.js`) that never phones home in the background or in Demo mode.
  - On explicit user click, checks GitHub Releases with `If-None-Match` (`ETag 304`), validates release assets and URLs, and falls back to the public `/releases/latest` 302 tag redirect if unauthenticated `api.github.com` hits IP rate limits.

### Fixed
- Hardened cross-process `settings.json` persistence (`backend/settings-store.js`) with atomic hardlink lockfiles and stale-lock recovery so concurrent writers cannot drop consent revocations.
- Preserved first-observation timestamps (`observedAt`) across HTTP `304` and key-reordered `200` responses so status-only confirmations expire cleanly after 24 hours.
- Prevented fallback `mtimeMs`-only log samples without explicit timestamps from triggering false local reset detections.

## [1.3.0] - 2026-12-14

### Added
- **Built-in Demo Mode (`--demo`)**: Run `codex-usage-monitor --demo` or `start --demo` on an isolated default port (`48732`) with in-memory settings/pricing and `X-Monitor-Mode: demo|live` guard to explore a full multi-account, multi-model interactive dashboard with zero local logs required.
- **Single-Line `statusline` (`--plain` & `--json`) & Terminal Integrations**: Added `codex-usage-monitor statusline [--demo] [--plain] [--json] [--lang en|zh-CN]` with warm-server fast-path, zero-argument default launch (`npx codex-usage-monitor`), bilingual CLI progress-bar tables, and copy-paste recipes in `docs/statusline-integrations.md` (tmux, Starship, Waybar, SketchyBar, PowerShell).
- **52-Week Activity Heatmap & 2× PNG Share Card**: Added a GitHub-style Monday-aligned 52-week coding activity heatmap with fixed weekday axes (`Mon/Wed/Fri`, `一/三/五`), non-overlapping month labels, click/keyboard day filtering (`aria-pressed`), smart `ResizeObserver` right-pinning on narrow viewports, and one-click `1920×960` 2× Retina PNG Share Card export (with SVG 1.1 fallback).
- **Smart Multi-Account Quota Switcher & Low-Quota Alert**: Automatically reveals an account selector inside Quota Pools when multiple hashed Codex accounts are present (click again to unpin and auto-follow), plus unified configurable low-quota alert thresholds (`Off / 10% / 20% / 30%`) across Header, Overview, `document.title`, and CLI `statusline --json`.
- **Streaming Byte-Offset Incremental Append Parser**: Appended active `.jsonl` logs now stream chunk-by-chunk in `O(N)` without full-file re-reads, preserving split UTF-8 sequences, 64-bit Windows NTFS `bigint` `ino` precision, 64-byte tail continuity checks, cold-file parser eviction, and mid-write partial-line safety.
- **Complete ETag / `304 Not Modified` Caching**: `/api/overview` drops duplicate legacy `rows` payload and hashes all observable session metadata, multi-account quota windows, pricing fingerprints, and settings.
- **Built-in EN / 简体中文 Bilingual UI**: Auto-detects browser locale with persisted `locale` setting, adaptive dark/light SVG architecture diagrams, and English UI previews.
- **Zero-Runtime-Dependency Packaging & Cross-Platform CI**: Moved frontend build libraries to `devDependencies` (`0` runtime dependencies), added hermetic `pnpm run verify:pack` tarball smoke testing without `node_modules`, and verified 4-job GitHub Actions CI across `ubuntu-latest` (`Node 22.12.0` exact lower bound & `Node 24`), `macos-latest`, and `windows-latest`.

### Fixed
- Persist settings to `${CODEX_HOME}/usage-monitor/settings.json` (with legacy `data/settings.json` fallback and multi-writer read-merge-write protection) so `npx` / global installs never write into read-only package directories.
- Hot-reload `${CODEX_HOME}/usage-monitor/config.json` pricing overrides via pricing fingerprint invalidation without restarting the server, and attribute multi-model turns accurately per model slice.
- Allow same-origin `blob:` images in `Content-Security-Policy` (`img-src 'self' data: blob:`) for 2× PNG Share Card canvas rasterization.
- Keep `"Codex Usage Monitor"` prefix in alert window titles and update `Start.ps1` / `scripts/dock-follower.ps1` to resolve the new `${CODEX_HOME}\usage-monitor\settings.json` path.
- Replace experimental `fs.globSync` and Node 22.14+ `t.waitFor` for clean, zero-warning compatibility on Node `22.12.0`, normalize Windows 8.3 short paths in shortcut tests, and fix system-theme dark-mode first-paint flash.
- Sync updated runtime files only into matching-version Codex plugin cache copies during plugin installation (`install-codex-plugin.mjs`).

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
