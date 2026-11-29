import ctypes
import sys
import time
from ctypes import wintypes

user32 = ctypes.windll.user32
SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
SWP_SHOWWINDOW = 0x0040
HWND_TOPMOST = -1
HWND_NOTOPMOST = -2
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004


def find_soda():
    results = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            title = ctypes.create_unicode_buffer(512)
            user32.GetWindowTextW(hwnd, title, 512)
            text = title.value
            if '汽水音乐' in text:
                results.append((hwnd, text))
        return True

    user32.EnumWindows(callback, 0)
    return results


def activate_topmost():
    wins = find_soda()
    if not wins:
        print('NO SODA WINDOW')
        return None
    hwnd, title = wins[0]
    user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
    user32.SetForegroundWindow(hwnd)
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    bounds = (rect.left, rect.top, rect.right, rect.bottom)
    print(f'HWND={hwnd} TITLE={title!r} RECT={bounds}')
    return hwnd


def untopmost(hwnd):
    user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE)


def move_click(x, y, clicks=1, delay=0.12):
    user32.SetCursorPos(x, y)
    time.sleep(delay)
    for _ in range(clicks):
        user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        time.sleep(0.05)
        user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        time.sleep(delay)


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'top'
    if cmd == 'top':
        activate_topmost()
    elif cmd == 'untop':
        wins = find_soda()
        if wins:
            untopmost(wins[0][0])
            print('untopmost done')
    elif cmd == 'move':
        if len(sys.argv) < 4:
            raise SystemExit('usage: win_activate.py move X Y')
        user32.SetCursorPos(int(sys.argv[2]), int(sys.argv[3]))
        time.sleep(0.35)
    elif cmd == 'click':
        if len(sys.argv) < 4:
            raise SystemExit('usage: win_activate.py click X Y [CLICKS]')
        move_click(int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]) if len(sys.argv) > 4 else 1)
