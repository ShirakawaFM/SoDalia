"""Drive one full end-to-end test: start playback, hover, double-click into the visualizer.

usage: python drive.py --work DIR --out DIR --cover-x X --cover-y Y --play-x X --play-y Y

All coordinates are relative to the Soda window's top-left corner (crop coordinates).
Prints one JSON line starting with "RESULT ".
"""
import argparse
import os
import sys
import time
from ctypes import wintypes

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shoot  # noqa: E402


shoot.user32.WindowFromPoint.argtypes = [wintypes.POINT]
shoot.user32.WindowFromPoint.restype = wintypes.HWND
shoot.user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
shoot.user32.GetAncestor.restype = wintypes.HWND
GA_ROOT = 2


def root_window_at(x, y):
    hwnd = shoot.user32.WindowFromPoint(wintypes.POINT(x, y))
    if not hwnd:
        return 0
    return shoot.user32.GetAncestor(hwnd, GA_ROOT) or hwnd


def ensure_point_on_soda(hwnd, x, y, label, result):
    """The click must land on Soda's own window; a topmost preview pane above it would eat it."""
    for attempt in range(3):
        if root_window_at(x, y) == hwnd:
            return True
        shoot.focus_window(hwnd)
        time.sleep(0.6)
    result['coveredAt'] = label
    return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--cover-x', type=int, required=True)
    parser.add_argument('--cover-y', type=int, required=True)
    parser.add_argument('--play-x', type=int, required=True)
    parser.add_argument('--play-y', type=int, required=True)
    parser.add_argument('--pre-wait', type=float, default=0.0, help='seconds to let the music play before the hover/click flow (a short first track rolls into the next one)')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    wa = shoot.load_wa(args.work)
    result = {'ok': False, 'shots': {}}

    hwnd, rect = shoot.wait_window(args.work, 30)
    if not hwnd:
        result['reason'] = 'no Soda window'
        shoot.emit(result)
        return
    result['rect'] = list(rect)
    left, top, right, bottom = rect
    cx, cy = left + args.cover_x, top + args.cover_y
    px, py = left + args.play_x, top + args.play_y
    time.sleep(1.0)
    shoot.park_mouse()

    # 1. Start playback. The play button's icon flips play->pause, so a pixel diff over the
    #    button tells whether the click took effect; if nothing changed, click once more.
    play_box = (max(left, px - 34), max(top, py - 34), min(right, px + 34), min(bottom, py + 34))
    before, _p1 = shoot.grab(rect, 'play_before', args.out)
    wa.move_click(px, py, 1)
    time.sleep(2.5)
    after, p2 = shoot.grab(rect, 'play_after', args.out)
    result['playClickDiff'] = shoot.diff_ratio(before, after, play_box)
    if result['playClickDiff'] < 0.002:
        wa.move_click(px, py, 1)
        time.sleep(2.5)
        after, _p3 = shoot.grab(rect, 'play_after2', args.out)
        result['playClickDiff'] = shoot.diff_ratio(before, after, play_box)
        result['playRetried'] = True
    result['shots']['play_after'] = p2

    if args.pre_wait > 0:
        time.sleep(args.pre_wait)

    # 2. Hover: the .tilt-s tilt must visibly move the cover.
    if not ensure_point_on_soda(hwnd, cx, cy, 'cover', result):
        shoot.emit(result)
        return
    shoot.park_mouse()
    time.sleep(0.6)
    hbefore, p4 = shoot.grab(rect, 'hover_before', args.out)
    shoot.user32.SetCursorPos(cx, cy)
    time.sleep(0.9)
    hafter, p5 = shoot.grab(rect, 'hover_after', args.out)
    half = 200
    cover_box = (max(left, cx - half), max(top, cy - half), min(right, cx + half), min(bottom, cy + half))
    result['hoverDiffRatio'] = shoot.diff_ratio(hbefore, hafter, cover_box)
    result['shots']['hover_before'] = p4
    result['shots']['hover_after'] = p5

    # 3. First click: ripple + arm (Soda's own behaviour is kept). Second click: the overlay.
    shoot.park_mouse()
    time.sleep(0.5)
    shoot.user32.SetCursorPos(cx, cy)
    time.sleep(0.3)
    wa.move_click(cx, cy, 1)
    time.sleep(0.5)
    _i, p6 = shoot.grab(rect, 'click1', args.out)
    result['shots']['click1'] = p6
    wa.move_click(cx, cy, 1)
    time.sleep(0.8)
    shoot.park_mouse()
    time.sleep(4.0)
    _i, p7 = shoot.grab(rect, 'overlay', args.out)
    result['shots']['overlay'] = p7
    time.sleep(4.0)
    _i, p8 = shoot.grab(rect, 'overlay_late', args.out)
    result['shots']['overlay_late'] = p8

    # 4. Leave through Esc (only meaningful when the window has the keyboard focus).
    result['focusOk'] = shoot.focus_window(hwnd)
    shoot.press_escape()
    time.sleep(1.6)
    _i, p9 = shoot.grab(rect, 'after_exit', args.out)
    result['shots']['after_exit'] = p9
    result['ok'] = True
    shoot.set_topmost(hwnd, False)
    shoot.emit(result)


if __name__ == '__main__':
    main()
