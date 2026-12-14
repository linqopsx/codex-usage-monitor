param(
    [long]$MonitorHwnd,
    [ValidateRange(340, 1600)][int]$LogicalWidth = 420,
    [switch]$Pin,
    [switch]$EdgeOnly,
    [string]$ReadyEvent
)

# Start.ps1 dot-sources this file so launch and follow use the same physical pixels.
function Initialize-MonitorWindow {
    if ('CodexMonitorWindow' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class CodexMonitorWindow {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left, Top, Right, Bottom;
        public RECT(int left, int top, int right, int bottom) {
            Left = left; Top = top; Right = right; Bottom = bottom;
        }
        public int Width { get { return Right - Left; } }
        public int Height { get { return Bottom - Top; } }
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
    delegate bool EnumProc(IntPtr hwnd, IntPtr data);
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, GW_OWNER = 4;
    const int GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, WS_EX_TOPMOST = 8;
    const uint MONITOR_DEFAULTTOPRIMARY = 1, MONITOR_DEFAULTTONEAREST = 2;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_USE_IMMERSIVE_DARK_MODE = 20, DWMWA_CAPTION_COLOR = 35, DWMWA_TEXT_COLOR = 36;
    const int SW_SHOWNOACTIVATE = 4, SW_MINIMIZE = 6, SW_RESTORE = 9;
    const uint SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOZORDER = 4, SWP_NOACTIVATE = 16, SWP_ASYNCWINDOWPOS = 0x4000;
    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1), HWND_NOTOPMOST = new IntPtr(-2);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int length);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT rect, int size);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);

    public static IntPtr EnableDpi() {
        IntPtr perMonitorV2 = new IntPtr(-4);
        try {
            if (!SetProcessDpiAwarenessContext(perMonitorV2)) SetProcessDPIAware();
            return SetThreadDpiAwarenessContext(perMonitorV2);
        } catch (EntryPointNotFoundException) {
            SetProcessDPIAware();
            return IntPtr.Zero;
        }
    }

    static IntPtr Display(IntPtr hwnd) {
        return MonitorFromWindow(hwnd, hwnd == IntPtr.Zero ? MONITOR_DEFAULTTOPRIMARY : MONITOR_DEFAULTTONEAREST);
    }

    static uint Dpi(IntPtr hwnd) {
        try {
            if (hwnd != IntPtr.Zero) {
                uint dpi = GetDpiForWindow(hwnd);
                if (dpi != 0) return dpi;
            }
            uint x, y;
            if (GetDpiForMonitor(Display(hwnd), 0, out x, out y) == 0 && x != 0) return x;
        } catch (EntryPointNotFoundException) { }
          catch (DllNotFoundException) { }
        return 96;
    }

    static RECT WorkArea(IntPtr hwnd) {
        MONITORINFO info = new MONITORINFO();
        info.Size = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(Display(hwnd), ref info)) throw new Win32Exception();
        return info.Work;
    }

    static string Image(IntPtr hwnd) {
        int pid;
        GetWindowThreadProcessId(hwnd, out pid);
        IntPtr handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (handle != IntPtr.Zero) {
            try {
                StringBuilder path = new StringBuilder(1024);
                int length = path.Capacity;
                if (QueryFullProcessImageName(handle, 0, path, ref length)) return path.ToString();
            } finally { CloseHandle(handle); }
        }
        try {
            using (Process p = Process.GetProcessById(pid)) { return p.ProcessName; }
        } catch (ArgumentException) { }
          catch (InvalidOperationException) { }
          catch (Win32Exception) { }
        return "";
    }

    public static bool IsCodexImage(string image) {
        switch (Path.GetFileNameWithoutExtension(image).ToLowerInvariant()) {
            case "msedge": case "chrome": case "firefox": case "antigravity": case "code": return false;
            case "codex": return true;
            default: return image.IndexOf("OpenAI.Codex", StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    public static IntPtr FindCodex() {
        IntPtr result = IntPtr.Zero;
        long largest = 0;
        EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
            RECT rect;
            if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) != IntPtr.Zero ||
                (GetWindowLong(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) != 0 ||
                !GetWindowRect(hwnd, out rect) || rect.Width <= 0 || rect.Height <= 0) return true;
            long area = (long)rect.Width * rect.Height;
            if (area > largest && IsCodexImage(Image(hwnd))) {
                result = hwnd;
                largest = area;
            }
            return true;
        }, IntPtr.Zero);
        return result;
    }

    public static IntPtr Find() {
        IntPtr result = IntPtr.Zero;
        StringBuilder title = new StringBuilder(256);
        EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
            if (!IsWindowVisible(hwnd) || GetWindowText(hwnd, title, title.Capacity) == 0 ||
                title.ToString().IndexOf("Codex Usage Monitor", StringComparison.Ordinal) < 0) return true;
            string name = Path.GetFileNameWithoutExtension(Image(hwnd)).ToLowerInvariant();
            if (name != "msedge" && name != "chrome") return true;
            result = hwnd;
            return false;
        }, IntPtr.Zero);
        return result;
    }

    static RECT Frame(IntPtr hwnd, RECT outer) {
        RECT frame;
        if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out frame, Marshal.SizeOf(typeof(RECT))) == 0
            && frame.Width > 0 && frame.Height > 0) return frame;
        return outer;
    }

    // Null anchor means the primary work area. Return the outer rect SetWindowPos needs.
    public static RECT DockRect(RECT work, RECT? anchor, int logicalWidth, uint dpi, RECT outer, RECT frame) {
        int width = (int)Math.Round(logicalWidth * (dpi / 96.0));
        RECT c = anchor ?? work;
        bool beside = anchor.HasValue && c.Right + width <= work.Right;
        int left = beside ? c.Right : work.Right - width;
        if (anchor.HasValue && !beside) left = Math.Max(work.Left, left);
        int right = beside ? left + width : work.Right;
        int top = Math.Max(work.Top, c.Top), bottom = Math.Min(work.Bottom, c.Bottom);
        int padL = frame.Left - outer.Left, padT = frame.Top - outer.Top;
        int padR = outer.Right - frame.Right, padB = outer.Bottom - frame.Bottom;
        return new RECT(left - padL, top - padT, right + padR, bottom + padB);
    }

    // Chromium startup hints are logical pixels; the measured snap is authoritative.
    public static string DockHints(int width) {
        RECT area = WorkArea(IntPtr.Zero);
        double scale = Dpi(IntPtr.Zero) / 96.0;
        return String.Format("--window-size={0},{1} --window-position={2},{3}", width,
            Math.Round(area.Height / scale), Math.Round(area.Right / scale) - width, Math.Round(area.Top / scale));
    }

    public static void ApplyCaptionTheme(IntPtr monitor, bool dark) {
        if (monitor == IntPtr.Zero) return;
        int darkFlag = dark ? 1 : 0;
        // COLORREF is 0x00BBGGRR: dark #0B0C0E -> 0x000E0C0B, light #FFFFFF -> 0x00FFFFFF
        int caption = dark ? 0x000E0C0B : 0x00FFFFFF;
        int text = dark ? 0x00FAF4F1 : 0x000D0D0D;
        try {
            DwmSetWindowAttribute(monitor, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkFlag, sizeof(int));
            DwmSetWindowAttribute(monitor, DWMWA_CAPTION_COLOR, ref caption, sizeof(int));
            DwmSetWindowAttribute(monitor, DWMWA_TEXT_COLOR, ref text, sizeof(int));
        } catch { }
    }

    static bool ResolveDarkTheme(string settingsFile) {
        string mode = "dark";
        try {
            if (!String.IsNullOrEmpty(settingsFile) && File.Exists(settingsFile)) {
                string raw = File.ReadAllText(settingsFile, Encoding.UTF8);
                int idx = raw.IndexOf("\"theme\"", StringComparison.Ordinal);
                if (idx >= 0) {
                    int q1 = raw.IndexOf('"', raw.IndexOf(':', idx) + 1);
                    int q2 = q1 >= 0 ? raw.IndexOf('"', q1 + 1) : -1;
                    if (q1 >= 0 && q2 > q1) mode = raw.Substring(q1 + 1, q2 - q1 - 1).Trim().ToLowerInvariant();
                }
            }
        } catch { }
        if (mode == "light") return false;
        if (mode == "dark") return true;
        try {
            object v = Microsoft.Win32.Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 0);
            if (v is int && (int)v == 1) return false;
        } catch { }
        return true;
    }

    static void Snap(IntPtr monitor, IntPtr codex, int width, bool raise, bool launching = false, bool fastDrag = false) {
        RECT outer, bounds;
        RECT? anchor = null;
        if (codex != IntPtr.Zero) {
            if (IsIconic(codex) || !GetWindowRect(codex, out bounds)) return;
            anchor = Frame(codex, bounds);
        }
        if (IsIconic(monitor) || !GetWindowRect(monitor, out outer)) return;
        RECT frame = Frame(monitor, outer);
        RECT target = DockRect(WorkArea(codex), anchor, width, Dpi(codex), outer, frame);
        if (target.Width <= 0 || target.Height <= 0) return;
        bool moved = target.Left != outer.Left || target.Top != outer.Top;
        bool sized = target.Width != outer.Width || target.Height != outer.Height;
        bool overlaps = anchor.HasValue && target.Left + (frame.Left - outer.Left) < anchor.Value.Right;
        bool foreground = anchor.HasValue && GetForegroundWindow() == codex;
        bool reorder = !fastDrag && (launching || (foreground && (raise || ((moved || sized) && overlaps))));
        if (!moved && !sized && !reorder) return;

        uint flags = SWP_NOACTIVATE;
        if (!moved) flags |= SWP_NOMOVE;
        if (!sized) flags |= SWP_NOSIZE;
        if (!reorder) flags |= SWP_NOZORDER;
        if (fastDrag && !sized) flags |= SWP_ASYNCWINDOWPOS;
        IntPtr after = IntPtr.Zero; // HWND_TOP if behind Codex would hide the monitor
        if (reorder && foreground && !overlaps && (GetWindowLong(monitor, GWL_EXSTYLE) & WS_EX_TOPMOST) == 0)
            after = codex;
        if (!SetWindowPos(monitor, after, target.Left, target.Top, target.Width, target.Height, flags) && !fastDrag)
            throw new Win32Exception();
    }

    static void Pin(IntPtr hwnd, bool top) {
        if (!SetWindowPos(hwnd, top ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)) throw new Win32Exception();
    }

    public static void Dock(IntPtr hwnd, int width, bool edgeOnly, bool top, bool unpin, bool retry, string settingsFile = null) {
        if (IsIconic(hwnd) || IsZoomed(hwnd)) ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        ApplyCaptionTheme(hwnd, ResolveDarkTheme(settingsFile));
        if (top || unpin) Pin(hwnd, top);
        IntPtr codex = edgeOnly ? IntPtr.Zero : FindCodex();
        Snap(hwnd, IsIconic(codex) ? IntPtr.Zero : codex, width, false, !retry);
    }

    public static void Focus(IntPtr hwnd, int width, int height, bool top, bool unpin) {
        if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        if (top || unpin) Pin(hwnd, top);
        if (width != 0) {
            double scale = Dpi(hwnd) / 96.0;
            if (!SetWindowPos(hwnd, IntPtr.Zero, 0, 0, (int)Math.Round(width * scale),
                (int)Math.Round(height * scale), SWP_NOMOVE | SWP_NOZORDER)) throw new Win32Exception();
        }
        SetForegroundWindow(hwnd);
    }

    // Out-of-context WinEvents run on the thread that installed the hooks.
    const uint EVENT_SYSTEM_FOREGROUND = 3, EVENT_SYSTEM_MOVESIZEEND = 11;
    const uint EVENT_SYSTEM_MINIMIZESTART = 16, EVENT_SYSTEM_MINIMIZEEND = 17;
    const uint EVENT_OBJECT_DESTROY = 0x8001, EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
    const uint WM_QUIT = 0x12, WM_TIMER = 0x113;
    delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [StructLayout(LayoutKind.Sequential)]
    struct MSG {
        public IntPtr Hwnd;
        public uint Message;
        public UIntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public int X, Y;
        public uint Private;
    }
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WinEventProc callback, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll", SetLastError=true)] static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint ms, IntPtr callback);
    [DllImport("user32.dll")] static extern bool KillTimer(IntPtr hwnd, UIntPtr id);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint first, uint last);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG msg);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, UIntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    sealed class Follower {
        readonly IntPtr monitor;
        readonly int width;
        readonly bool edgeOnly;
        readonly string settingsFile;
        readonly WinEventProc callback;
        readonly List<IntPtr> hooks = new List<IntPtr>();
        IntPtr codex, locationHook;
        UIntPtr pending;
        bool minimized;
        bool? lastDark;

        public Follower(IntPtr hwnd, int logicalWidth, bool screenEdge, string settingsPath) {
            monitor = hwnd;
            width = logicalWidth;
            edgeOnly = screenEdge;
            settingsFile = settingsPath;
            callback = OnEvent;
        }

        void SyncTheme() {
            bool dark = ResolveDarkTheme(settingsFile);
            if (lastDark == dark) return;
            lastDark = dark;
            ApplyCaptionTheme(monitor, dark);
        }

        IntPtr Hook(uint first, uint last, uint pid) {
            IntPtr hook = SetWinEventHook(first, last, IntPtr.Zero, callback, pid, 0, 0);
            if (hook == IntPtr.Zero) throw new Win32Exception();
            return hook;
        }

        void Minimize() {
            if (!IsIconic(monitor)) ShowWindow(monitor, SW_MINIMIZE);
            minimized = true;
        }

        void Align(bool raise, bool fastDrag = false) {
            if (codex != IntPtr.Zero && IsIconic(codex)) return;
            if (!fastDrag && pending != UIntPtr.Zero) {
                KillTimer(IntPtr.Zero, pending);
                pending = UIntPtr.Zero;
            }
            if (minimized) {
                ShowWindow(monitor, SW_SHOWNOACTIVATE);
                minimized = false;
                raise = true;
                fastDrag = false;
            }
            // A window or display may disappear between an event and the snap.
            try { Snap(monitor, codex, width, raise, false, fastDrag); }
            catch (Win32Exception) { } // Retry on the next discovery tick.
        }

        void Refresh() {
            SyncTheme();
            IntPtr previous = codex;
            if (!edgeOnly && !IsWindowVisible(codex)) {
                if (locationHook != IntPtr.Zero) UnhookWinEvent(locationHook);
                locationHook = IntPtr.Zero;
                codex = FindCodex();
                if (codex != IntPtr.Zero) {
                    int pid;
                    GetWindowThreadProcessId(codex, out pid);
                    // Don't subscribe to every accessibility location change on the desktop.
                    if (pid != 0) locationHook = Hook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, (uint)pid);
                }
            }
            if (codex != IntPtr.Zero && IsIconic(codex)) Minimize();
            else Align(previous != codex, false);
        }

        void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time) {
            if (obj != 0 || child != 0 || hwnd == IntPtr.Zero) return;
            if (ev == EVENT_OBJECT_DESTROY && hwnd == monitor) {
                PostThreadMessage(GetCurrentThreadId(), WM_QUIT, UIntPtr.Zero, IntPtr.Zero);
                return;
            }
            if (hwnd != codex) return;
            switch (ev) {
                case EVENT_SYSTEM_MINIMIZESTART: Minimize(); break;
                case EVENT_SYSTEM_MINIMIZEEND:
                case EVENT_SYSTEM_FOREGROUND:
                case EVENT_SYSTEM_MOVESIZEEND: Align(true, false); break;
                case EVENT_OBJECT_LOCATIONCHANGE:
                    if (minimized || IsIconic(codex)) return;
                    // Move immediately without blocking on Chromium layout, then settle synchronously once drag pauses.
                    Align(false, true);
                    if (pending != UIntPtr.Zero) KillTimer(IntPtr.Zero, pending);
                    pending = SetTimer(IntPtr.Zero, UIntPtr.Zero, 40, IntPtr.Zero);
                    break;
            }
        }

        public void Run(EventWaitHandle stop, string readyName) {
            UIntPtr tick = SetTimer(IntPtr.Zero, UIntPtr.Zero, 1500, IntPtr.Zero);
            if (tick == UIntPtr.Zero) throw new Win32Exception();
            uint thread = GetCurrentThreadId();
            RegisteredWaitHandle waiter = ThreadPool.RegisterWaitForSingleObject(stop, delegate {
                PostThreadMessage(thread, WM_QUIT, UIntPtr.Zero, IntPtr.Zero);
            }, null, Timeout.Infinite, true);
            try {
                int monitorPid;
                GetWindowThreadProcessId(monitor, out monitorPid);
                if (monitorPid == 0) return;
                hooks.Add(Hook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY, (uint)monitorPid));
                if (!edgeOnly) {
                    hooks.Add(Hook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, 0));
                    hooks.Add(Hook(EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND, 0));
                    hooks.Add(Hook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, 0));
                }
                Refresh();
                if (!String.IsNullOrEmpty(readyName)) {
                    using (EventWaitHandle ready = EventWaitHandle.OpenExisting(readyName)) ready.Set();
                }
                MSG msg;
                while (IsWindow(monitor) && !stop.WaitOne(0) && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
                    if (msg.Message == WM_TIMER && msg.Hwnd == IntPtr.Zero && msg.WParam == tick) Refresh();
                    else if (msg.Message == WM_TIMER && msg.Hwnd == IntPtr.Zero && msg.WParam == pending) {
                        KillTimer(IntPtr.Zero, pending);
                        pending = UIntPtr.Zero;
                        Align(false);
                    } else {
                        TranslateMessage(ref msg);
                        DispatchMessage(ref msg);
                    }
                }
            } finally {
                waiter.Unregister(null);
                KillTimer(IntPtr.Zero, tick);
                if (pending != UIntPtr.Zero) KillTimer(IntPtr.Zero, pending);
                if (locationHook != IntPtr.Zero) UnhookWinEvent(locationHook);
                foreach (IntPtr hook in hooks) UnhookWinEvent(hook);
                GC.KeepAlive(callback);
            }
        }
    }

    public static void Follow(IntPtr hwnd, int width, bool top, bool edgeOnly, EventWaitHandle stop, string readyName, string settingsFile = null) {
        if (!IsWindow(hwnd)) return;
        ApplyCaptionTheme(hwnd, ResolveDarkTheme(settingsFile));
        if (top) Pin(hwnd, true);
        new Follower(hwnd, width, edgeOnly, settingsFile).Run(stop, readyName);
    }
}
'@
}

function Stop-DockFollower {
    $event = $null
    if ([Threading.EventWaitHandle]::TryOpenExisting('Local\CodexUsageMonitor.DockStop', [ref]$event)) {
        try { [void]$event.Set() } finally { $event.Dispose() }
    }
}

if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
if (!$MonitorHwnd) { throw 'Specify -MonitorHwnd.' }
Initialize-MonitorWindow
[void][CodexMonitorWindow]::EnableDpi()
$owner = [Threading.Mutex]::new($false, 'Local\CodexUsageMonitor.DockFollower')
$locked = $false
try {
    Stop-DockFollower
    try { $locked = $owner.WaitOne(5000) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Previous dock follower did not exit.' }
    $signal = [Threading.EventWaitHandle]::new($false, 'ManualReset', 'Local\CodexUsageMonitor.DockStop')
    try {
        [void]$signal.Reset()
        $codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
        $primarySettings = Join-Path $codexHome 'usage-monitor\settings.json'
        $legacySettings = Join-Path (Split-Path $PSScriptRoot -Parent) 'data\settings.json'
        $settingsFile = if (Test-Path -LiteralPath $primarySettings -PathType Leaf) { $primarySettings } elseif (Test-Path -LiteralPath $legacySettings -PathType Leaf) { $legacySettings } else { $primarySettings }
        [CodexMonitorWindow]::Follow([IntPtr]::new($MonitorHwnd), $LogicalWidth, $Pin, $EdgeOnly, $signal, $ReadyEvent, $settingsFile)
    } finally { $signal.Dispose() }
} finally {
    if ($locked) { $owner.ReleaseMutex() }
    $owner.Dispose()
}
