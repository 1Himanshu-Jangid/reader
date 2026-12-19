param(
    [string]$Mode = "left"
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

    private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);
    private static LowLevelProc _kbProc = HookCallback;
    private static IntPtr _kbHookID = IntPtr.Zero;

    private class ShiftSideState {
        public bool IsDown = false;
        public bool OtherKeyPressed = false;
        public long DownTick = 0;
        public long FirstTapUpTick = 0;
        public bool SecondTapCandidate = false;
    }

    private static int _mode = 2; // 0 = any, 1 = right only, 2 = left only
    private static ShiftSideState _leftState = new ShiftSideState();
    private static ShiftSideState _rightState = new ShiftSideState();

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
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            _kbHookID = SetWindowsHookEx(WH_KEYBOARD_LL, _kbProc, GetModuleHandle(curModule.ModuleName), 0);
        }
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
    }

    private static void HandleShiftSide(ShiftSideState st, string doubleEventName, int msg, long now) {
        if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
            if (!st.IsDown) {
                st.IsDown = true;
                st.OtherKeyPressed = false;
                st.DownTick = now;

                long gap = now - st.FirstTapUpTick;
                st.SecondTapCandidate = (st.FirstTapUpTick > 0 && gap >= 20 && gap <= 800);
            }
        } else if (msg == WM_KEYUP || msg == WM_SYSKEYUP) {
            if (st.IsDown) {
                st.IsDown = false;
                long heldMs = now - st.DownTick;
                if (!st.OtherKeyPressed && heldMs >= 0 && heldMs <= 700) {
                    if (st.SecondTapCandidate) {
                        st.FirstTapUpTick = 0;
                        st.SecondTapCandidate = false;
                        Console.WriteLine(doubleEventName);
                        Console.Out.Flush();
                    } else {
                        st.FirstTapUpTick = now;
                    }
                } else {
                    st.FirstTapUpTick = 0;
                    st.SecondTapCandidate = false;
                }
            }
        }
    }

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int msg = wParam.ToInt32();
            KBDLLHOOKSTRUCT kbd = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
            long now = Environment.TickCount & 0x7FFFFFFF;

            if (kbd.vkCode == VK_LSHIFT && (_mode == 0 || _mode == 2)) {
                _rightState.FirstTapUpTick = 0;
                _rightState.SecondTapCandidate = false;
                HandleShiftSide(_leftState, "DOUBLE_LSHIFT", msg, now);
            } else if ((kbd.vkCode == VK_RSHIFT || kbd.vkCode == VK_SHIFT) && (_mode == 0 || _mode == 1)) {
                _leftState.FirstTapUpTick = 0;
                _leftState.SecondTapCandidate = false;
                HandleShiftSide(_rightState, "DOUBLE_RSHIFT", msg, now);
            } else if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
                _leftState.OtherKeyPressed = true;
                _leftState.FirstTapUpTick = 0;
                _leftState.SecondTapCandidate = false;
                _rightState.OtherKeyPressed = true;
                _rightState.FirstTapUpTick = 0;
                _rightState.SecondTapCandidate = false;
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
}
"@

$modeInt = if ($Mode -eq "right") { 1 } elseif ($Mode -eq "any") { 0 } else { 2 }
[ShiftListener]::Run($modeInt)
