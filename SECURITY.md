# Security Policy

## Security Model

Codex Usage Monitor is designed as a **100% local-first** observability tool:

- **Loopback-Only Binding**: The HTTP server binds exclusively to `127.0.0.1` and never listens on public network interfaces.
- **Cross-Site Request Protection**: All `/api/*` endpoints enforce strict `Host`, `Origin`, and `Sec-Fetch-Site` validation to prevent DNS rebinding and cross-site browser access.
- **Zero Telemetry**: No session logs, usage statistics, or diagnostics are ever transmitted to external servers.
- **Data Minimization**: Account identifiers are hashed and truncated to 8-character anonymous labels. Full conversation contents and tool payloads are excluded from in-memory caches and API responses.
- **CSV Export Hardening**: Exported CSV fields neutralize spreadsheet formula injection prefixes.

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.2.x` | Yes |
| `< 1.2.0` | Upgrade to latest release |

## Reporting a Vulnerability

If you discover a security vulnerability (such as loopback/CSRF bypass, local privilege escalation, path traversal, or unintended log exposure):

1. **Please do not open a public GitHub issue** with exploit details.
2. Use GitHub's **Private Vulnerability Reporting** ("Security" tab → "Report a vulnerability") on this repository, or open a minimal contact issue requesting a private channel.
3. Include a clear description, affected component/version, and minimal reproduction steps.

Reports are reviewed promptly, and confirmed fixes will be credited in the release notes unless you prefer to remain anonymous.
