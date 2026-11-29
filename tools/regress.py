"""Full interaction regression against the running Soda window.

Covers, in order: idle page, hover tilt, first click (ripple + armed), second click (overlay),
right-click exit, reopen, the frame's 返回 button, reopen, the overlay's close button, reopen,
Esc, and the clean page afterwards.

  python regress.py --out DIR
"""
import argparse
import os
import sys
import time
from ctypes import wintypes

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shoot  # noqa: E402
import r4  # noqa: E402
import sweep_keys  # noqa: E402

WORK = os.path.dirname(HERE)
COVER = r4.COVER
BACK_BUTTON = (45, 33)  # the frame's own 返回 in the top-left chrome


def right_click(hwnd, rect, x, y):
    r4.ensure(hwnd)
    ax, ay = rect[0] + x, rect[1] + y
    shoot.user32.SetCursorPos(ax, ay)
    time.sleep(0.25)
    shoot.user32.mouse_event(0x0008, 0, 0, 0, 0)  # RIGHTDOWN
    time.sleep(0.06)
    shoot.user32.mouse_event(0x0010, 0, 0, 0, 0)  # RIGHTUP


def step(name, out, hwnd, action):
    action()
    time.sleep(1.6)
    shoot.park_mouse()
    time.sleep(0.3)
    path, _ = r4.grab_checked(hwnd, name, out)
    print(f'{name}: {path}')
    return path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    out = args.out
    os.makedirs(out, exist_ok=True)

    hwnd, rect = r4.win()
    shoot.user32.SetWindowPos(hwnd, None, 410, 156, 1100, 720, 0x0040)
    time.sleep(1.2)
    rect = r4.ensure(hwnd)
    print('rect', rect)

    def open_overlay():
        r4.click_w(hwnd, rect, *COVER)
        time.sleep(0.5)
        r4.click_w(hwnd, rect, *COVER)
        time.sleep(3.2)

    # 0. make sure we start from the Soda page
    sweep_keys.press(hwnd, 'F9')  # HUD off
    time.sleep(0.6)
    shoot.press_escape()
    time.sleep(1.6)
    step('00_idle', out, hwnd, lambda: None)

    # 1. hover: the cover has to tilt
    shoot.park_mouse()
    time.sleep(0.6)
    before, _ = r4.grab_checked(hwnd, '01_hover_before', out)
    r4.move_w(hwnd, rect, *COVER)
    time.sleep(0.9)
    after, _ = r4.grab_checked(hwnd, '01_hover_after', out)
    from PIL import Image
    ratio = shoot.diff_ratio(
        Image.open(before), Image.open(after),
        (max(0, COVER[0] - 200), max(0, COVER[1] - 200), COVER[0] + 200, COVER[1] + 200))
    print('hoverDiffRatio', ratio)

    # 2. first click -> ripple + armed hint
    shoot.park_mouse()
    time.sleep(0.4)
    r4.click_w(hwnd, rect, *COVER)
    time.sleep(0.5)
    step('02_click1_armed', out, hwnd, lambda: None)
    # third click is the overlay
    r4.click_w(hwnd, rect, *COVER)
    time.sleep(3.4)
    step('03_overlay', out, hwnd, lambda: None)

    # 3. right click inside the frame -> exit
    step('04_rightclick', out, hwnd, lambda: right_click(hwnd, rect, 700, 420))

    # 4. reopen, leave through the frame's 返回 button
    step('05_reopen', out, hwnd, open_overlay)
    step('06_back_button', out, hwnd, lambda: r4.click_w(hwnd, rect, *BACK_BUTTON))

    # 5. reopen, leave through the overlay's own close button (top right)
    step('07_reopen', out, hwnd, open_overlay)
    step('08_close_button', out, hwnd, lambda: r4.click_w(hwnd, rect, 940, 28))

    # 6. reopen, leave with Esc
    step('09_reopen', out, hwnd, open_overlay)
    def esc():
        sweep_keys.press(hwnd, 'F9')  # also proves the key reaches the overlay
        time.sleep(0.4)
        shoot.press_escape()
    step('10_after_esc', out, hwnd, esc)

    shoot.emit({'ok': True, 'out': out, 'hoverDiffRatio': ratio})


if __name__ == '__main__':
    main()
