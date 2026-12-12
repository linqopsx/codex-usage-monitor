param(
    [switch]$ServiceOnly,
    [switch]$Browser,
    [switch]$Compact,
    [switch]$Stop,
    [switch]$Restart,
    [ValidateRange(1, 65535)][int]$Port = 48731
)
$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port"

function Test-UsageMonitor {
    try { return (Invoke-RestMethod "$url/health" -TimeoutSec 2) -eq 'usage-monitor' }
    catch { return $false }
}

function Get-AppBrowser {
    foreach ($app in @('Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe')) {
        foreach ($root in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
            if (!$root) { continue }
            $file = Join-Path $root $app
            if (Test-Path -LiteralPath $file -PathType Leaf) { return $file }
        }
        $cmd = Get-Command (Split-Path $app -Leaf) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { return $cmd.Source }
    }
}

$running = Test-UsageMonitor
if (($Stop -or $Restart) -and $running) {
    # Invoke-RestMethod sets Host from the exact loopback URL (including port).
    $reply = Invoke-RestMethod "$url/api/shutdown" -Method Post -TimeoutSec 5
    if (!$reply.ok) { throw 'Shutdown request failed.' }
    for ($i = 0; $i -lt 30 -and $running; $i++) {
        Start-Sleep -Milliseconds 150
        $running = Test-UsageMonitor
    }
    if ($running) { throw "Usage Monitor is still running on port $Port." }
}
if ($Stop) { return }

if (!$running) {
    $previous = $env:USAGE_PORT
    try {
        $env:USAGE_PORT = $Port
        $process = Start-Process -FilePath (Get-Command node.exe).Source -WorkingDirectory $PSScriptRoot `
            -ArgumentList 'server.js' -WindowStyle Hidden -RedirectStandardError "$PSScriptRoot\error-$Port.log" -PassThru
    } finally {
        $env:USAGE_PORT = $previous
    }
    for ($i = 0; $i -lt 30 -and !$running -and !$process.HasExited; $i++) {
        Start-Sleep -Milliseconds 150
        $running = Test-UsageMonitor
    }
    if (!$running) { throw "Cannot start Usage Monitor. See $PSScriptRoot\error-$Port.log" }
}
if ($ServiceOnly) { return }
$exe = if (!$Browser) { Get-AppBrowser }
if ($exe) {
    $size = if ($Compact) { '420,860' } else { '1140,780' }
    Start-Process -FilePath $exe -ArgumentList "--app=`"$url/`" --window-size=$size"
} else {
    Start-Process "$url/"
}
