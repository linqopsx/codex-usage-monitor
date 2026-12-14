# Statusline & Bar Integrations

`codex-usage-monitor statusline` outputs live OpenAI Codex quota pace, active model, and today's usage in a single fast call. When the local monitor server is already warm (`127.0.0.1:48731`), it reads `/api/overview` directly; otherwise it falls back to a local incremental scan.

## Output Modes

### 1. Plain single-line text (`--plain`)

```bash
codex-usage-monitor statusline --plain --lang en
# Codex 5h 68.6% · 7d 57.2% · 147.8 tok/s · ctx 42.1% · $0.55
```

Try it without local Codex logs using `--demo`:

```bash
codex-usage-monitor statusline --demo --plain --lang en
```

### 2. Machine-readable compact JSON (`--json`)

```bash
codex-usage-monitor statusline --json
```

Example output (single line):

```json
{
  "mode": "live",
  "accountTag": "pro-a1b2",
  "plan": "pro",
  "fiveHour": { "usedPercent": 31.4, "remainingPercent": 68.6, "resetsInMs": 9720000, "status": "safe" },
  "weekly": { "usedPercent": 42.8, "remainingPercent": 57.2, "resetsInMs": 311040000, "status": "safe" },
  "today": { "tokens": 695750, "costUsd": 0.55, "currency": "USD" },
  "activeModel": "gpt-5.4",
  "lowQuota": false
}
```

> Use `--port <port>` if your local server runs on a custom port, and `--lang en|zh-CN` to control text formatting.

---

## Recipes

### tmux (`~/.tmux.conf`)

```tmux
set -g status-interval 15
set -g status-right '#(codex-usage-monitor statusline --plain --lang en) | %H:%M'
```

### Starship (`~/.config/starship.toml`)

```toml
[custom.codex_quota]
command = "codex-usage-monitor statusline --plain --lang en"
when = "command -v codex-usage-monitor >/dev/null 2>&1"
shell = ["sh", "-c"]
format = "[$output]($style) "
style = "dimmed cyan"
```

### Waybar (`~/.config/waybar/config.jsonc`)

```jsonc
"custom/codex": {
  "exec": "codex-usage-monitor statusline --json | jq -c '{text: (\"Codex \" + (.fiveHour.remainingPercent|tostring) + \"% · 7d \" + (.weekly.remainingPercent|tostring) + \"%\"), tooltip: (\"Model: \" + (.activeModel // \"idle\") + \"\\nToday: \" + (.today.tokens|tostring) + \" tok ($ \" + (.today.costUsd|tostring) + \")\"), class: (if .lowQuota then \"warning\" else \"normal\" end)}'",
  "return-type": "json",
  "interval": 15
}
```

### SketchyBar (macOS · `~/.config/sketchybar/plugins/codex.sh`)

```bash
#!/usr/bin/env bash
DATA="$(codex-usage-monitor statusline --json 2>/dev/null)" || exit 0
FIVE_H="$(printf '%s' "$DATA" | jq -r '.fiveHour.remainingPercent // "--"')"
WEEKLY="$(printf '%s' "$DATA" | jq -r '.weekly.remainingPercent // "--"')"
LOW="$(printf '%s' "$DATA" | jq -r '.lowQuota')"

COLOR="0xff38bdf8"
[ "$LOW" = "true" ] && COLOR="0xfff59e0b"

sketchybar --set "$NAME" label="Codex ${FIVE_H}% · 7d ${WEEKLY}%" icon.color="$COLOR"
```

Register in `sketchybarrc`:

```bash
sketchybar --add item codex right \
           --set codex update_freq=15 icon="⚡" script="$PLUGIN_DIR/codex.sh"
```

### PowerShell Prompt (`$PROFILE`)

```powershell
function global:Get-CodexStatus {
  $raw = codex-usage-monitor statusline --json 2>$null
  if (-not $raw) { return '' }
  $d = $raw | ConvertFrom-Json
  $tag = if ($d.lowQuota) { '!' } else { '' }
  return " [Codex${tag} 5h $($d.fiveHour.remainingPercent)% · 7d $($d.weekly.remainingPercent)%]"
}
```
