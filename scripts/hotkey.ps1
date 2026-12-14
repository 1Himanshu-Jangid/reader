param(
    [string]$Mode = "any"
)

Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;

public class ShiftListener {
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_MOUSEHWHEEL = 0x020E;
    private const uint VK_SHIFT = 0x10;
    private const uint VK_LSHIFT = 0xA0;
    private const uint VK_RSHIFT = 0xA1;
    private const uint VK_PRIOR = 0x21;
    private const uint VK_NEXT = 0x22;
    private const uint VK_UP = 0x26;
    private const uint VK_DOWN = 0x28;

    private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);
    private static LowLevelProc _kbProc = HookCallback;
    private static LowLevelProc _msProc = MouseCallback;
    private static IntPtr _kbHookID = IntPtr.Zero;
    private static IntPtr _msHookID = IntPtr.Zero;

    private static int _mode = 0; // 0 = any, 1 = right only, 2 = left only
    private static bool _isDown = false;
    private static uint _downVk = 0;
    private static bool _otherKeyPressed = false;
    private static long _downTick = 0;
    private static long _firstTapUpTick = 0;
    private static bool _secondTapCandidate = false;
    private static long _lastScrollEmitTick = 0;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    private static void EmitForegroundJson() {
        try {
            IntPtr hwnd = GetForegroundWindow();
            RECT r = new RECT();
            bool ok = false;
            if (hwnd != IntPtr.Zero) {
                int hr = DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(RECT)));
                if (hr == 0) ok = true;
                else ok = GetWindowRect(hwnd, out r);
            }
            StringBuilder sb = new StringBuilder(256);
            if (hwnd != IntPtr.Zero) GetWindowText(hwnd, sb, 256);
            string title = sb.ToString().Replace("\\", "\\\\").Replace("\"", "\\\"");
            long hwndVal = hwnd.ToInt64();
            int sw = GetSystemMetrics(0);
            int sh = GetSystemMetrics(1);
            if (!ok || (r.Right - r.Left) < 200 || (r.Bottom - r.Top) < 150) {
                Console.WriteLine("FG:{\"width\":" + sw + ",\"height\":" + sh + ",\"fgX\":0,\"fgY\":0,\"fgW\":" + sw + ",\"fgH\":" + sh + ",\"fgHwnd\":" + hwndVal + ",\"fgTitle\":\"" + title + "\"}");
            } else {
                int x = Math.Max(0, r.Left);
                int y = Math.Max(0, r.Top);
                int right = Math.Min(sw, r.Right);
                int bottom = Math.Min(sh, r.Bottom);
                Console.WriteLine("FG:{\"width\":" + sw + ",\"height\":" + sh + ",\"fgX\":" + x + ",\"fgY\":" + y + ",\"fgW\":" + Math.Max(200, right - x) + ",\"fgH\":" + Math.Max(150, bottom - y) + ",\"fgHwnd\":" + hwndVal + ",\"fgTitle\":\"" + title + "\"}");
            }
            Console.Out.Flush();
        } catch {}
    }

    public static void Run(int mode) {
        _mode = mode;
        _kbHookID = SetHook(WH_KEYBOARD_LL, _kbProc);
        _msHookID = SetHook(WH_MOUSE_LL, _msProc);
        if (_kbHookID == IntPtr.Zero) {
            Console.Error.WriteLine("HOOK_FAILED:" + Marshal.GetLastWin32Error());
            return;
        }
        Console.WriteLine("LISTENING");
        Console.Out.Flush();
        MSG msg;
        while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
            TranslateMessage(ref msg);
            DispatchMessage(ref msg);
        }
        if (_kbHookID != IntPtr.Zero) UnhookWindowsHookEx(_kbHookID);
        if (_msHookID != IntPtr.Zero) UnhookWindowsHookEx(_msHookID);
    }

    private static void EmitScrolled() {
        long now = Environment.TickCount & 0x7FFFFFFF;
        if (Math.Abs(now - _lastScrollEmitTick) >= 250) {
            _lastScrollEmitTick = now;
            Console.WriteLine("USER_SCROLLED");
            Console.Out.Flush();
        }
    }

    private static bool IsTargetShift(uint vk) {
        if (_mode == 1) return vk == VK_RSHIFT;
        if (_mode == 2) return vk == VK_LSHIFT;
        return vk == VK_LSHIFT || vk == VK_RSHIFT || vk == VK_SHIFT;
    }

    private static IntPtr SetHook(int idHook, LowLevelProc proc) {
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            return SetWindowsHookEx(idHook, proc, GetModuleHandle(curModule.ModuleName), 0);
        }
    }

    private static IntPtr MouseCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int msg = wParam.ToInt32();
            if (msg == WM_MOUSEWHEEL || msg == WM_MOUSEHWHEEL) {
                EmitScrolled();
            }
        }
        return CallNextHookEx(_msHookID, nCode, wParam, lParam);
    }

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int msg = wParam.ToInt32();
            KBDLLHOOKSTRUCT kbd = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
            long now = Environment.TickCount & 0x7FFFFFFF;

            if (IsTargetShift(kbd.vkCode)) {
                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
                    if (!_isDown) {
                        _isDown = true;
                        _downVk = kbd.vkCode;
                        _otherKeyPressed = false;
                        _downTick = now;

                        long gap = now - _firstTapUpTick;
                        _secondTapCandidate = (_firstTapUpTick > 0 && gap >= 20 && gap <= 800);
                    }
                } else if (msg == WM_KEYUP || msg == WM_SYSKEYUP) {
                    if (_isDown && kbd.vkCode == _downVk) {
                        _isDown = false;
                        long heldMs = now - _downTick;
                        if (!_otherKeyPressed && heldMs >= 0 && heldMs <= 700) {
                            if (_secondTapCandidate) {
                                _firstTapUpTick = 0;
                                _secondTapCandidate = false;
                                EmitForegroundJson();
                                Console.WriteLine("DOUBLE_SHIFT");
                                Console.Out.Flush();
                            } else {
                                _firstTapUpTick = now;
                                Console.WriteLine("SINGLE_SHIFT");
                                Console.Out.Flush();
                            }
                        } else {
                            _firstTapUpTick = 0;
                            _secondTapCandidate = false;
                        }
                    }
                }
            } else {
                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
                    _otherKeyPressed = true;
                    _firstTapUpTick = 0;
                    _secondTapCandidate = false;
                    if (kbd.vkCode == VK_PRIOR || kbd.vkCode == VK_NEXT || kbd.vkCode == VK_UP || kbd.vkCode == VK_DOWN) {
                        EmitScrolled();
                    }
                }
            }
        }
        return CallNextHookEx(_kbHookID, nCode, wParam, lParam);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int pt_x;
        public int pt_y;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage([In] ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage([In] ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
}
"@

$modeInt = if ($Mode -eq "right") { 1 } elseif ($Mode -eq "left") { 2 } else { 0 }
[ShiftListener]::Run($modeInt)
