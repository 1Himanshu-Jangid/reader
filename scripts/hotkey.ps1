param(
    [string]$Mode = "any"
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class ShiftPoller {
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    private static bool IsDown(int vk) {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    private static bool AnyOtherKeyDown() {
        for (int vk = 0x08; vk <= 0xFE; vk++) {
            if (vk == 0x10 || vk == 0xA0 || vk == 0xA1) continue;
            if (vk == 0x14 || vk == 0x90 || vk == 0x91) continue; // Caps/Num/Scroll lock
            if (IsDown(vk)) return true;
        }
        return false;
    }

    public static void Run(bool rightOnly) {
        Console.WriteLine("LISTENING");
        Console.Out.Flush();

        bool wasDown = false;
        bool otherPressed = false;
        long downTick = 0;
        long firstTapUpTick = 0;
        bool secondCandidate = false;

        while (true) {
            long now = Environment.TickCount & 0x7FFFFFFF;
            bool shiftNow = rightOnly ? IsDown(0xA1) : (IsDown(0xA0) || IsDown(0xA1));
            bool otherNow = AnyOtherKeyDown();

            if (otherNow) {
                otherPressed = true;
                firstTapUpTick = 0;
                secondCandidate = false;
            }

            if (shiftNow && !wasDown) {
                wasDown = true;
                otherPressed = otherNow;
                downTick = now;
                long gap = now - firstTapUpTick;
                secondCandidate = (firstTapUpTick > 0 && gap >= 15 && gap <= 700);
            } else if (!shiftNow && wasDown) {
                wasDown = false;
                long held = now - downTick;
                if (!otherPressed && held >= 0 && held <= 650) {
                    if (secondCandidate) {
                        firstTapUpTick = 0;
                        secondCandidate = false;
                        Console.WriteLine("DOUBLE_SHIFT");
                        Console.Out.Flush();
                    } else {
                        firstTapUpTick = now;
                        Console.WriteLine("SINGLE_SHIFT");
                        Console.Out.Flush();
                    }
                } else {
                    firstTapUpTick = 0;
                    secondCandidate = false;
                }
            }

            Thread.Sleep(25);
        }
    }
}
"@

$rightOnly = ($Mode -eq "right")
[ShiftPoller]::Run($rightOnly)
