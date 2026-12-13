param(
    [switch]$ServiceOnly,
    [switch]$Browser,
    [switch]$Compact,
    [switch]$Stop,
    [switch]$Restart,
    [ValidateRange(1, 65535)][int]$Port = 48731,
    [switch]$DockRight,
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
if (!$customWidth -and ($DockRight -or $Compact)) { $Width = 420 }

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

function Initialize-MonitorWindow {
    if ('CodexMonitorWindow' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class CodexMonitorWindow {
    private delegate bool EnumProc(IntPtr hwnd, IntPtr data);
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }
    private const uint SPI_GETWORKAREA = 0x30;
    private const int SW_RESTORE = 9;
    private const uint SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOZORDER = 4;
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1), HWND_NOTOPMOST = new IntPtr(-2);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SystemParametersInfo(uint action, uint param, out RECT rect, uint flags);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);

    public static IntPtr EnableDpi() {
        IntPtr perMonitorV2 = new IntPtr(-4);
        try {
            if (!SetProcessDpiAwarenessContext(perMonitorV2)) SetProcessDPIAware();
            // PowerShell hosts may already have set process awareness.
            return SetThreadDpiAwarenessContext(perMonitorV2);
        } catch (EntryPointNotFoundException) {
            SetProcessDPIAware();
            return IntPtr.Zero;
        }
    }

    static uint Dpi(IntPtr hwnd) {
        try {
            if (hwnd != IntPtr.Zero) {
                uint dpi = GetDpiForWindow(hwnd);
                if (dpi != 0) return dpi;
            }
            uint x, y;
            IntPtr primary = MonitorFromWindow(IntPtr.Zero, 1); // MONITOR_DEFAULTTOPRIMARY
            if (GetDpiForMonitor(primary, 0, out x, out y) == 0 && x != 0) return x;
        } catch (EntryPointNotFoundException) { }
          catch (DllNotFoundException) { }
        return 96;
    }

    static RECT WorkArea() {
        RECT area;
        if (!SystemParametersInfo(SPI_GETWORKAREA, 0, out area, 0)) throw new Win32Exception();
        return area;
    }

    public static IntPtr Find() {
        IntPtr result = IntPtr.Zero;
        StringBuilder title = new StringBuilder(256);
        EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
            if (!IsWindowVisible(hwnd) || GetWindowText(hwnd, title, title.Capacity) == 0 ||
                !title.ToString().StartsWith("Codex Usage Monitor", StringComparison.Ordinal)) return true;
            int pid;
            GetWindowThreadProcessId(hwnd, out pid);
            try {
                using (Process process = Process.GetProcessById(pid)) {
                    string name = process.ProcessName;
                    if (name != "msedge" && name != "chrome") return true;
                }
            } catch (ArgumentException) { return true; } // Window closed during enumeration.
              catch (InvalidOperationException) { return true; }
              catch (Win32Exception) { return true; }
            result = hwnd;
            return false;
        }, IntPtr.Zero);
        return result;
    }

    // Chromium launch hints are logical; SetWindowPos below uses physical pixels.
    public static string DockHints(int width) {
        RECT area = WorkArea();
        double scale = Dpi(IntPtr.Zero) / 96.0;
        return String.Format("--window-size={0},{1} --window-position={2},{3}", width,
            Math.Round((area.Bottom - area.Top) / scale), Math.Round(area.Right / scale) - width,
            Math.Round(area.Top / scale));
    }

    public static void Focus(IntPtr hwnd, bool dock, int width, int height, bool top, bool unpin) {
        if (IsIconic(hwnd) || (dock && IsZoomed(hwnd))) ShowWindow(hwnd, SW_RESTORE);
        if (dock || width != 0 || top || unpin) {
            IntPtr order = top ? HWND_TOPMOST : HWND_NOTOPMOST;
            uint flags = top || unpin ? 0u : SWP_NOZORDER;
            int x = 0, y = 0;
            if (dock) {
                // Use the destination DPI even if the window was on a different monitor.
                RECT area = WorkArea();
                width = (int)Math.Round(width * Dpi(IntPtr.Zero) / 96.0);
                x = area.Right - width;
                y = area.Top;
                height = area.Bottom - area.Top;
            } else {
                flags |= SWP_NOMOVE;
                if (width == 0) flags |= SWP_NOSIZE;
                else {
                    double scale = Dpi(hwnd) / 96.0;
                    width = (int)Math.Round(width * scale);
                    height = (int)Math.Round(height * scale);
                }
            }
            if (!SetWindowPos(hwnd, order, x, y, width, height, flags)) throw new Win32Exception();
        }
        SetForegroundWindow(hwnd);
    }
}
'@
}

function Open-MonitorWindow {
    $height = if ($Compact) { 860 } else { 780 }
    $hwnd = [CodexMonitorWindow]::Find()
    if ($hwnd -eq [IntPtr]::Zero) {
        $exe = Get-AppBrowser
        if (!$exe) { Start-Process "$url/"; return }
        $hints = if ($DockRight) { [CodexMonitorWindow]::DockHints($Width) } else { "--window-size=$Width,$height" }
        Start-Process -FilePath $exe -ArgumentList "--app=`"$url/`" $hints"
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 100
            $hwnd = [CodexMonitorWindow]::Find()
        } while ($hwnd -eq [IntPtr]::Zero -and $timer.ElapsedMilliseconds -lt 3500)
        if ($hwnd -eq [IntPtr]::Zero) { Write-Warning 'Monitor window not found after launch.'; return }
    } elseif (!$DockRight -and !$customWidth) {
        $Width = 0 # Preserve size when just refocusing or changing the pin state.
    }
    [CodexMonitorWindow]::Focus($hwnd, $DockRight, $Width, $height, $TopMost, $NoTopMost)
}

if ($CreateShortcut) { New-MonitorShortcut; return }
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
