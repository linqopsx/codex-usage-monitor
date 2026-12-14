# Contributing to Codex Usage Monitor

Thank you for your interest in contributing to **Codex Usage Monitor**.

## Development Setup

### Prerequisites
- Node.js `>= 24`
- `pnpm`

### Local Workflow

```bash
git clone https://github.com/linqopsx/codex-usage-monitor.git
cd codex-usage-monitor
pnpm install --frozen-lockfile
pnpm run build
pnpm test
```

Start the local server during development:

```bash
node server.js
# Visit http://127.0.0.1:48731/
```

## Guidelines

1. **Keep it local-first & zero-telemetry**: Never introduce external network calls, analytics, or remote asset fetches that break offline execution.
2. **Preserve loopback security boundaries**: Changes touching `server.js` or `/api/*` must preserve `127.0.0.1` binding and `Host` / `Origin` / `Sec-Fetch-Site` validation.
3. **Add regression tests**: Bug fixes and behavior changes should include focused tests in `tests/backend.test.mjs` or `tests/plugin.test.mjs` using synthetic fixtures (never commit personal `.jsonl` logs).
4. **Keep PRs focused**: One clear problem or feature per pull request. For substantial UX or architectural changes, please open an issue first to align on direction.

## Submitting a Pull Request

1. Fork the repository and create a descriptive branch (`fix/...`, `feat/...`, `docs/...`).
2. Run `pnpm run build` and `pnpm test` and verify all tests pass.
3. Fill out the pull request template clearly with reproduction steps and verification results.
