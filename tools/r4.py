"""Round-4 driver helpers for the Soda Music x FOLIA visualizer.

All coordinates are relative to the Soda window's top-left corner.

The harness' own GUI window (and other apps) can steal the foreground or minimise Soda in the
middle of a run, which silently turned earlier captures into screenshots of the wrong window.
Every action therefore goes through `ensure()`: restore if minimised, re-assert topmost,
take the foreground, and hit-test that the point we are about to touch actually belongs to
Soda. Captures are verified the same way and retried.

Verbs:
  open            hover the cover, click twice, wait for the overlay, grab shots
  picker          open the mode picker and grab the panel
  sweep           walk all 18 modes, one clean capture per mode
  seektest        click a lyric line, grab before/after (lyric seek check)
  hud / esc / shot / click / move
"""
import argparse
import atexit
import json
import os
import sys
import time
from ctypes import wintypes

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shoot  # noqa: E402

from PIL import Image  # noqa: E402

WORK = os.path.dirname(HERE)
COVER = (460, 274)   # valid for the 1100x720 layout only; prefer cover_point(rect)
PLAY = (561, 675)
TOGGLE = (136, 33)   # the mode-picker pill in the chrome strip


def cover_point(rect):
    """Centre of Soda's now-playing cover, derived from the window size.

    Hard-coded window coordinates kept breaking the moment the window was resized (fullscreen
    vs 1100x720), and the failure mode was silent: the click landed next to the cover and the
    overlay simply never opened. The player layout keeps the cover at ~42%/38% of the window.
    """
    height = rect[3] - rect[1]
    width = rect[2] - rect[0]
    return (int(width * 0.42), int(height * 0.38))


def play_point(rect):
    height = rect[3] - rect[1]
    width = rect[2] - rect[0]
    return (int(width * 0.53), int(height * 0.94))

shoot.user32.WindowFromPoint.argtypes = [wintypes.POINT]
shoot.user32.WindowFromPoint.restype = wintypes.HWND
shoot.user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
shoot.user32.GetAncestor.restype = wintypes.HWND
GA_ROOT = 2


def root_at(x, y):
    hwnd = shoot.user32.WindowFromPoint(wintypes.POINT(int(x), int(y)))
    if not hwnd:
        return 0
    return shoot.user32.GetAncestor(hwnd, GA_ROOT) or hwnd


def current_rect(hwnd):
    rect = wintypes.RECT()
    shoot.user32.GetWindowRect(hwnd, __import__('ctypes').byref(rect))
    return (rect.left, rect.top, rect.right, rect.bottom)


_RELEASE_TOP = []


def _release_topmost_at_exit():
    """Never leave Soda pinned above every other window after a test run."""
    for hwnd in _RELEASE_TOP:
        try:
            shoot.set_topmost(hwnd, False)
        except Exception:
            pass


atexit.register(_release_topmost_at_exit)


def ensure(hwnd, tries=4):
    """Make Soda visible, topmost, in front; return its live rect. Raise if that keeps failing."""
    for _ in range(tries):
        if shoot.user32.IsIconic(hwnd):
            shoot.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            time.sleep(0.9)
        shoot.set_topmost(hwnd, True)
        if hwnd not in _RELEASE_TOP:
            _RELEASE_TOP.append(hwnd)
        shoot.focus_window(hwnd)
        rect = current_rect(hwnd)
        if rect[2] - rect[0] > 300 and root_at((rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2) == hwnd:
            return rect
        time.sleep(0.5)
    raise SystemExit('Soda window keeps being covered or minimised')


def win():
    hwnd, _rect = shoot.wait_window(WORK, 25)
    if not hwnd:
        raise SystemExit('no Soda window')
    return hwnd, ensure(hwnd)


def click_w(hwnd, rect, x, y, clicks=1):
    ensure(hwnd)
    ax, ay = rect[0] + int(x), rect[1] + int(y)
    if root_at(ax, ay) != hwnd:
        raise SystemExit(f'point ({ax},{ay}) is not Soda')
    wa = shoot.load_wa(WORK)
    shoot.user32.SetCursorPos(ax, ay)
    time.sleep(0.2)
    wa.move_click(ax, ay, clicks)
    return ax, ay


def move_w(hwnd, rect, x, y):
    ensure(hwnd)
    shoot.user32.SetCursorPos(rect[0] + int(x), rect[1] + int(y))


def grab_checked(hwnd, name, out, tries=4):
    os.makedirs(out, exist_ok=True)
    for _ in range(tries):
        rect = ensure(hwnd)
        if root_at((rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2) == hwnd:
            _img, path = shoot.grab(rect, name, out)
            return path, rect
        time.sleep(0.4)
    raise SystemExit('could not capture Soda: window covered')


def stats(path, crop=None):
    img = Image.open(path).convert('RGB')
    if crop:
        img = img.crop(crop)
    small = img.resize((160, 100))
    pixels = list(small.getdata())
    n = len(pixels)
    lum = [0.299 * r + 0.587 * g + 0.114 * b for r, g, b in pixels]
    mean = sum(lum) / n
    var = sum((v - mean) ** 2 for v in lum) / n
    return {
        'lumMean': round(mean, 1),
        'lumStd': round(var ** 0.5, 1),
        'colors': len(small.getcolors(160 * 100) or []),
    }


def mode_cells(count=18, cols=4, cell_w=92, cell_h=68, gap=8, panel=(102, 58), pad=14):
    left = panel[0] + pad
    top = panel[1] + pad
    return [
        (left + (i % cols) * (cell_w + gap) + cell_w // 2,
         top + (i // cols) * (cell_h + gap) + cell_h // 2)
        for i in range(count)
    ]


def open_overlay(hwnd, out, tag='open'):
    rect = ensure(hwnd)
    result = {'tag': tag, 'shots': {}}
    shoot.park_mouse()
    time.sleep(0.6)
    before, _ = grab_checked(hwnd, 'hover_before', out)
    move_w(hwnd, rect, *COVER)
    time.sleep(0.9)
    after, _ = grab_checked(hwnd, 'hover_after', out)
    result['hoverDiffRatio'] = shoot.diff_ratio(
        Image.open(before), Image.open(after),
        (max(0, COVER[0] - 200), max(0, COVER[1] - 200), COVER[0] + 200, COVER[1] + 200))
    result['shots']['hover'] = after

    shoot.park_mouse()
    time.sleep(0.4)
    click_w(hwnd, rect, *COVER)
    time.sleep(0.45)
    path, _ = grab_checked(hwnd, 'click1', out)
    result['shots']['click1'] = path
    result['click1Stats'] = stats(path)

    click_w(hwnd, rect, *COVER)
    time.sleep(0.7)
    shoot.park_mouse()
    time.sleep(3.0)
    path, _ = grab_checked(hwnd, 'overlay', out)
    result['shots']['overlay'] = path
    result['overlayStats'] = stats(path, crop=(0, 120, 1100, 720))
    time.sleep(3.5)
    path, _ = grab_checked(hwnd, 'overlay_late', out)
    result['shots']['overlay_late'] = path
    result['overlayLateStats'] = stats(path, crop=(0, 120, 1100, 720))
    p1, p2 = stats(result['shots']['overlay'], crop=(0, 120, 1100, 720)), result['overlayLateStats']
    result['animating'] = abs(p1['lumMean'] - p2['lumMean']) + abs(p1['lumStd'] - p2['lumStd']) > 0.5
    result['ok'] = True
    return result


def sweep(hwnd, out):
    rect = ensure(hwnd)
    cells = mode_cells()
    result = {'cells': cells, 'modes': []}
    click_w(hwnd, rect, *TOGGLE)
    time.sleep(1.0)
    path, _ = grab_checked(hwnd, 'picker_open', out)
    result['pickerShot'] = path
    result['pickerStats'] = stats(path)

    for index, (x, y) in enumerate(cells):
        click_w(hwnd, rect, x, y)
        time.sleep(1.6)
        click_w(hwnd, rect, *TOGGLE)   # close the panel for a clean stage
        time.sleep(1.4)
        path, _ = grab_checked(hwnd, f'mode_{index:02d}', out)
        info = stats(path, crop=(0, 60, 1100, 720))
        info['index'] = index
        info['shot'] = path
        result['modes'].append(info)
        click_w(hwnd, rect, *TOGGLE)   # reopen for the next cell
        time.sleep(0.9)
    click_w(hwnd, rect, *TOGGLE)
    result['ok'] = True
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('verb', choices=['open', 'picker', 'sweep', 'seektest', 'shot', 'click', 'move', 'esc', 'noop'])
    parser.add_argument('--out', required=True)
    parser.add_argument('--x', type=int)
    parser.add_argument('--y', type=int)
    parser.add_argument('--wait', type=float, default=0.0)
    parser.add_argument('--tag', default='shot')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    hwnd, rect = win()
    payload = {'verb': args.verb, 'rect': list(rect)}
    try:
        if args.verb == 'open':
            if args.wait:
                time.sleep(args.wait)
            payload.update(open_overlay(hwnd, args.out, args.tag))
        elif args.verb == 'picker':
            click_w(hwnd, rect, *TOGGLE)
            time.sleep(1.0)
            path, _ = grab_checked(hwnd, 'picker', args.out)
            payload['shot'] = path
        elif args.verb == 'sweep':
            payload.update(sweep(hwnd, args.out))
        elif args.verb == 'seektest':
            # click the middle of the lyric column; only modes with seeksOnLineClick react,
            # but the click itself must reach the iframe either way.
            before, _ = grab_checked(hwnd, 'seek_before', args.out)
            click_w(hwnd, rect, args.x if args.x is not None else 640,
                    args.y if args.y is not None else 420)
            time.sleep(args.wait or 1.2)
            after, _ = grab_checked(hwnd, 'seek_after', args.out)
            payload['before'] = before
            payload['after'] = after
            payload['changed'] = shoot.diff_ratio(Image.open(before), Image.open(after), (0, 60, 1100, 720))
        elif args.verb == 'shot':
            shoot.park_mouse()
            time.sleep(0.6)
            path, _ = grab_checked(hwnd, args.tag, args.out)
            payload['shot'] = path
            payload['stats'] = stats(path)
        elif args.verb == 'move':
            move_w(hwnd, rect, args.x, args.y)
            time.sleep(args.wait or 0.6)
            path, _ = grab_checked(hwnd, args.tag, args.out)
            payload['shot'] = path
        elif args.verb == 'click':
            payload['at'] = click_w(hwnd, rect, args.x, args.y)
            time.sleep(args.wait or 0.8)
            path, _ = grab_checked(hwnd, args.tag, args.out)
            payload['shot'] = path
        elif args.verb == 'esc':
            ensure(hwnd)
            shoot.press_escape()
            time.sleep(1.4)
            path, _ = grab_checked(hwnd, 'after_exit', args.out)
            payload['shot'] = path
        payload['ok'] = True
    finally:
        pass
    shoot.emit(payload)


if __name__ == '__main__':
    main()
