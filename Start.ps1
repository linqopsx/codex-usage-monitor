param(
    [switch]$ServiceOnly,
    [switch]$Browser,
    [switch]$Compact,
    [switch]$Stop,
    [switch]$Restart,
    [ValidateRange(1, 65535)][int]$Port = 48731,
    [switch]$DockRight,
    [switch]$NoFollow,
    [switch]$ScreenEdge,
    [ValidateRange(340, 1600)][int]$Width = 1140,
    [switch]$TopMost,
    [switch]$NoTopMost,
    [switch]$CreateShortcut,
    [switch]$Desktop,
    [ValidateNotNullOrEmpty()][string]$ShortcutDir
)
$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port"

if ($TopMost -and $NoTopMost) { throw 'Choose either -TopMost or -NoTopMost.' }
$customWidth = $PSBoundParameters.ContainsKey('Width')
if ($ScreenEdge) { $DockRight = $true }
if (!$customWidth -and ($DockRight -or $Compact)) { $Width = 420 }
$follower = Join-Path $PSScriptRoot 'scripts\dock-follower.ps1'
. $follower

function Test-UsageMonitor {
    try { return (Invoke-RestMethod "$url/health" -TimeoutSec 2) -eq 'usage-monitor' }
    catch { return $false }
}

function Get-AppBrowser {
    # Prefer Chrome first so --app honors theme-color & light titlebar even when Windows is in Dark Mode.
    foreach ($app in @('Google\Chrome\Application\chrome.exe', 'Microsoft\Edge\Application\msedge.exe')) {
        foreach ($root in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
            if (!$root) { continue }
            $file = Join-Path $root $app
            if (Test-Path -LiteralPath $file -PathType Leaf) { return $file }
        }
        $cmd = Get-Command (Split-Path $app -Leaf) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { return $cmd.Source }
    }
}

function Initialize-AppProfile([string]$settingsFile) {
    $profileRoot = Join-Path $PSScriptRoot 'data\app-profile'
    $defaultDir = Join-Path $profileRoot 'Default'
    [void][IO.Directory]::CreateDirectory($defaultDir)
    $scheme = 2 # dark
    if (Test-Path -LiteralPath $settingsFile) {
        try {
            $cfg = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
            if ($cfg.theme -eq 'light') { $scheme = 1 }
            elseif ($cfg.theme -eq 'system') { $scheme = 0 }
        } catch { }
    }
    $prefPath = Join-Path $defaultDir 'Preferences'
    $prefs = @{}
    if (Test-Path -LiteralPath $prefPath) {
        try { $prefs = Get-Content -LiteralPath $prefPath -Raw | ConvertFrom-Json -ErrorAction Stop } catch { $prefs = @{} }
    }
    $browserObj = if ($prefs.PSObject.Properties['browser']) { $prefs.browser } else { [PSCustomObject]@{} }
    $themeObj = [PSCustomObject]@{ color_scheme2 = $scheme; follows_system_colors = ($scheme -eq 0) }
    $browserObj | Add-Member -NotePropertyName theme -NotePropertyValue $themeObj -Force
    if ($prefs -is [hashtable]) { $prefs = [PSCustomObject]@{} }
    $prefs | Add-Member -NotePropertyName browser -NotePropertyValue $browserObj -Force
    [IO.File]::WriteAllText($prefPath, ($prefs | ConvertTo-Json -Depth 16 -Compress), [Text.UTF8Encoding]::new($false))
    return $profileRoot
}

function New-MonitorShortcut {
    $shell = New-Object -ComObject WScript.Shell
    $icon = Get-AppBrowser
    if (!$icon) { $icon = "$env:SystemRoot\System32\shell32.dll" }
    $folders = if ($ShortcutDir) {
        $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ShortcutDir)
    } else {
        [Environment]::GetFolderPath('Programs')
        if ($Desktop) { [Environment]::GetFolderPath('DesktopDirectory') }
    }
    foreach ($folder in $folders) {
        [void][IO.Directory]::CreateDirectory($folder)
        $link = $shell.CreateShortcut((Join-Path $folder 'Codex Usage Monitor.lnk'))
        $link.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $link.Arguments = "-NoProfile -WindowStyle Hidden -File `"$PSCommandPath`" -DockRight"
        $link.WorkingDirectory = $PSScriptRoot
        $link.Description = 'Codex Usage Monitor'
        $link.Hotkey = 'CTRL+ALT+U'
        $link.IconLocation = "$icon,0"
        $link.Save()
    }
}

function Start-DockFollower([IntPtr]$hwnd) {
    # Hold the launcher mutex until a subsequent -NoFollow or relaunch can signal this child.
    $name = 'Local\CodexUsageMonitor.Ready.' + [Guid]::NewGuid().ToString('N')
    $ready = [Threading.EventWaitHandle]::new($false, 'ManualReset', $name)
    try {
        $options = "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$follower`" -MonitorHwnd $($hwnd.ToInt64()) -LogicalWidth $Width -ReadyEvent $name"
        if ($TopMost) { $options += ' -Pin' }
        if ($ScreenEdge) { $options += ' -EdgeOnly' }
        Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
            -ArgumentList $options -WindowStyle Hidden -WorkingDirectory $PSScriptRoot
        if (!$ready.WaitOne(5000)) { Write-Warning 'Dock follower did not report ready.' }
    } finally { $ready.Dispose() }
}

function Resolve-SettingsPath {
    $codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
    $primary = Join-Path $codexHome 'usage-monitor\settings.json'
    if (Test-Path -LiteralPath $primary -PathType Leaf) { return $primary }
    $legacy = Join-Path $PSScriptRoot 'data\settings.json'
    if (Test-Path -LiteralPath $legacy -PathType Leaf) { return $legacy }
    return $primary
}

function Open-MonitorWindow {
    $height = if ($Compact) { 860 } else { 780 }
    $hwnd = [CodexMonitorWindow]::Find()
    $fresh = $hwnd -eq [IntPtr]::Zero
    $settingsFile = Resolve-SettingsPath
    if ($fresh) {
        $exe = Get-AppBrowser
        if (!$exe) { Start-Process "$url/"; return }
        $profileDir = Initialize-AppProfile $settingsFile
        $hints = if ($DockRight) { [CodexMonitorWindow]::DockHints($Width) } else { "--window-size=$Width,$height" }
        Start-Process -FilePath $exe -ArgumentList "--user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check --app=`"$url/`" $hints"
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 100
            $hwnd = [CodexMonitorWindow]::Find()
        } while ($hwnd -eq [IntPtr]::Zero -and $timer.ElapsedMilliseconds -lt 8000)
        if ($hwnd -eq [IntPtr]::Zero) { Write-Warning 'Monitor window not found after launch.'; return }
    } elseif (!$DockRight -and !$customWidth) {
        $Width = 0 # Preserve size when just refocusing or changing the pin state.
    }
    if (!$DockRight) {
        [CodexMonitorWindow]::Focus($hwnd, $Width, $height, $TopMost, $NoTopMost)
        return
    }
    Stop-DockFollower
    [CodexMonitorWindow]::Dock($hwnd, $Width, $ScreenEdge, $TopMost, $NoTopMost, $false, $settingsFile)
    if ($fresh) {
        # Chromium may restore saved bounds just after publishing the title.
        Start-Sleep -Milliseconds 400
        [CodexMonitorWindow]::Dock($hwnd, $Width, $ScreenEdge, $false, $false, $true, $settingsFile)
    }
    if (!$NoFollow) { Start-DockFollower $hwnd }
}

if ($CreateShortcut) { New-MonitorShortcut; return }
if ($Stop -or $Restart) { Stop-DockFollower }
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
if ($Browser) { Start-Process "$url/"; return }

Initialize-MonitorWindow
$mutex = [Threading.Mutex]::new($false, 'Local\CodexUsageMonitor.AppWindow')
$locked = $false
$previousDpi = [IntPtr]::Zero
try {
    # Serialize the check and launch until Chromium has published its window title.
    try { $locked = $mutex.WaitOne(8000) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Timed out waiting for the monitor window launcher.' }
    $previousDpi = [CodexMonitorWindow]::EnableDpi()
    Open-MonitorWindow
} finally {
    if ($previousDpi -ne [IntPtr]::Zero) { [void][CodexMonitorWindow]::SetThreadDpiAwarenessContext($previousDpi) }
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
