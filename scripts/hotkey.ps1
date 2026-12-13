param(
    [string]$Mode = "any"
)

Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public class ShiftListener {
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const uint VK_SHIFT = 0x10;
    private const uint VK_LSHIFT = 0xA0;
    private const uint VK_RSHIFT = 0xA1;

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);
    private static LowLevelKeyboardProc _proc = HookCallback;
    private static IntPtr _hookID = IntPtr.Zero;

    private static int _mode = 0; // 0 = any, 1 = right only, 2 = left only
    private static bool _isDown = false;
    private static uint _downVk = 0;
    private static bool _otherKeyPressed = false;
    private static long _downTick = 0;
    private static long _firstTapUpTick = 0;
    private static bool _secondTapCandidate = false;

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    public static void Run(int mode) {
        _mode = mode;
        _hookID = SetHook(_proc);
        if (_hookID == IntPtr.Zero) {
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
        UnhookWindowsHookEx(_hookID);
    }

    private static bool IsTargetShift(uint vk) {
        if (_mode == 1) return vk == VK_RSHIFT;
        if (_mode == 2) return vk == VK_LSHIFT;
        return vk == VK_LSHIFT || vk == VK_RSHIFT || vk == VK_SHIFT;
    }

    private static IntPtr SetHook(LowLevelKeyboardProc proc) {
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            return SetWindowsHookEx(WH_KEYBOARD_LL, proc, GetModuleHandle(curModule.ModuleName), 0);
        }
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
                }
            }
        }
        return CallNextHookEx(_hookID, nCode, wParam, lParam);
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
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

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
}
"@

$modeInt = if ($Mode -eq "right") { 1 } elseif ($Mode -eq "left") { 2 } else { 0 }
[ShiftListener]::Run($modeInt)
