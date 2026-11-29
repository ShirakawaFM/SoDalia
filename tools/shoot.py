"""One regression pass against the running Soda Music window.

CLI:
  python shoot.py base --work DIR --out DIR                 bring the window to front and grab it (no clicks)
  python shoot.py full --work DIR --out DIR --x X --y Y     hover test, two clicks, overlay shots, Esc

Library:
  run(work_dir, mode, out, x=None, y=None, wait=25) -> dict

The result dict is printed as one JSON line starting with "RESULT ".
Coordinates are screen coordinates in the same space as PIL.ImageGrab / SetCursorPos.
The window is made topmost for the capture and set back to not-topmost afterwards.
"""
import argparse
import ctypes
import json
import os
import sys
import time
from ctypes import wintypes

from PIL import ImageChops, ImageGrab

VK_ESCAPE = 0x1B
KEYEVENTF_KEYUP = 0x0002

user32 = ctypes.windll.user32
user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
user32.SetWindowPos.restype = wintypes.BOOL
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
user32.SetCursorPos.argtypes = [ctypes.c_int, ctypes.c_int]
user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.BringWindowToTop.argtypes = [wintypes.HWND]
user32.SetFocus.argtypes = [wintypes.HWND]
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
kernel32 = ctypes.windll.kernel32
kernel32.GetCurrentThreadId.restype = wintypes.DWORD
VK_MENU = 0x12
HWND_TOPMOST = wintypes.HWND(-1)
HWND_NOTOPMOST = wintypes.HWND(-2)
SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW = 0x0002, 0x0001, 0x0040

_wa = None


def load_wa(work_dir):
    """win_activate.py lives in the work folder; import it lazily."""
    global _wa
    if _wa is None:
        if work_dir not in sys.path:
            sys.path.insert(0, work_dir)
        import win_activate  # noqa: PLC0415
        _wa = win_activate
    return _wa


def set_topmost(hwnd, topmost):
    flags = SWP_NOMOVE | SWP_NOSIZE | (SWP_SHOWWINDOW if topmost else 0)
    return bool(user32.SetWindowPos(hwnd, HWND_TOPMOST if topmost else HWND_NOTOPMOST, 0, 0, 0, 0, flags))


def is_topmost(hwnd):
    return bool(user32.GetWindowLongW(hwnd, -20) & 0x8)


def focus_window(hwnd):
    """Make the Soda window the foreground window so key presses reach it. Returns whether it worked."""
    if user32.GetForegroundWindow() == hwnd:
        return True
    # Tapping ALT makes this process the owner of the last input, which lifts the foreground lock.
    user32.keybd_event(VK_MENU, 0, 0, 0)
    user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
    user32.SetForegroundWindow(hwnd)
    user32.BringWindowToTop(hwnd)
    time.sleep(0.3)
    if user32.GetForegroundWindow() == hwnd:
        return True
    foreground = user32.GetForegroundWindow()
    fg_thread = user32.GetWindowThreadProcessId(foreground, None) if foreground else 0
    me = kernel32.GetCurrentThreadId()
    if fg_thread and fg_thread != me:
        user32.AttachThreadInput(me, fg_thread, True)
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
        user32.SetFocus(hwnd)
        user32.AttachThreadInput(me, fg_thread, False)
        time.sleep(0.3)
    return user32.GetForegroundWindow() == hwnd


def window_rect(work_dir):
    wa = load_wa(work_dir)
    wins = wa.find_soda()
    if not wins:
        return None, None
    hwnd, _title = wins[0]
    if user32.IsIconic(hwnd):
        # The user may have minimized the window; restore it before any capture or click.
        user32.ShowWindow(hwnd, 9)
        time.sleep(1.0)
    set_topmost(hwnd, True)
    user32.SetForegroundWindow(hwnd)
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    return hwnd, (rect.left, rect.top, rect.right, rect.bottom)


def wait_window(work_dir, seconds):
    deadline = time.time() + seconds
    wins = load_wa(work_dir).find_soda()
    while time.time() < deadline:
        hwnd, rect = window_rect(work_dir)
        if hwnd and rect and (rect[2] - rect[0]) > 300 and (rect[3] - rect[1]) > 200:
            return hwnd, rect
        time.sleep(1)
    set_topmost(wins[0][0], False) if wins else None
    return None, None


def park_mouse():
    """Move the mouse to the top-right corner of the screen, away from the Soda window."""
    w, _h = ImageGrab.grab(all_screens=True).size
    user32.SetCursorPos(w - 3, 3)
    time.sleep(0.6)


def grab(rect, name, out):
    img = ImageGrab.grab(all_screens=True)
    img.save(os.path.join(out, name + '_full.png'))
    left, top, right, bottom = rect
    width, height = img.size
    box = (max(0, left), max(0, top), min(width, right), min(height, bottom))
    path = os.path.join(out, name + '.png')
    img.crop(box).save(path)
    return img, path


def diff_ratio(a, b, box):
    ca = a.crop(box).convert('RGB')
    cb = b.crop(box).convert('RGB')
    diff = ImageChops.difference(ca, cb).convert('L')
    changed = sum(diff.histogram()[28:])
    total = ca.size[0] * ca.size[1]
    return round(changed / total, 4) if total else 0.0


def press_escape():
    user32.keybd_event(VK_ESCAPE, 0, 0, 0)
    time.sleep(0.05)
    user32.keybd_event(VK_ESCAPE, 0, KEYEVENTF_KEYUP, 0)


def run(work_dir, mode, out, x=None, y=None, wait=25):
    wa = load_wa(work_dir)
    os.makedirs(out, exist_ok=True)
    result = {'ok': False, 'mode': mode, 'shots': {}}
    hwnd, rect = wait_window(work_dir, wait)
    if not hwnd:
        result['reason'] = 'no Soda window'
        return result
    result['rect'] = list(rect)
    result['topmost'] = is_topmost(hwnd)
    time.sleep(1.2)

    try:
        if mode == 'base':
            park_mouse()
            _img, path = grab(rect, 'base', out)
            result['shots']['base'] = path
            result['ok'] = True
            return result

        left, top, right, bottom = rect
        park_mouse()
        before, p1 = grab(rect, 'hover_before', out)
        user32.SetCursorPos(x, y)
        time.sleep(0.9)
        hover, p2 = grab(rect, 'hover_after', out)
        half = 220
        box = (max(left, x - half), max(top, y - half), min(right, x + half), min(bottom, y + half))
        result['hoverDiffRatio'] = diff_ratio(before, hover, box)
        result['hoverDiffBox'] = list(box)
        result['click'] = [x, y]
        result['shots']['hover_before'] = p1
        result['shots']['hover_after'] = p2

        park_mouse()
        time.sleep(0.5)
        user32.SetCursorPos(x, y)
        time.sleep(0.35)
        wa.move_click(x, y, 1)
        time.sleep(0.45)
        _img, p3 = grab(rect, 'click1', out)
        result['shots']['click1'] = p3

        wa.move_click(x, y, 1)
        time.sleep(0.8)
        park_mouse()
        time.sleep(3.5)
        _img, p4 = grab(rect, 'overlay', out)
        result['shots']['overlay'] = p4
        time.sleep(4.0)
        _img, p5 = grab(rect, 'overlay_late', out)
        result['shots']['overlay_late'] = p5

        result['focusOk'] = focus_window(hwnd)
        time.sleep(0.3)
        press_escape()
        time.sleep(1.5)
        _img, p6 = grab(rect, 'after_exit', out)
        result['shots']['after_exit'] = p6
        result['ok'] = True
        return result
    finally:
        set_topmost(hwnd, False)


def emit(result):
    sys.stdout.reconfigure(encoding='utf-8')
    print('RESULT ' + json.dumps(result, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['base', 'full'])
    parser.add_argument('--work', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--x', type=int)
    parser.add_argument('--y', type=int)
    parser.add_argument('--wait', type=int, default=25)
    args = parser.parse_args()
    emit(run(args.work, args.mode, args.out, args.x, args.y, args.wait))


if __name__ == '__main__':
    main()
