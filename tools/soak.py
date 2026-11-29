"""Long-run soak: keep the visualizer on top of real playback for ~30 minutes.

Every capture restores the window, re-asserts topmost and grabs the whole window with the debug
HUD on, so each shot carries hard health numbers (transport latency, analyser, power, fps,
close count). Any capture that fails is recorded and the run continues.

  python soak.py --out DIR [--minutes 30] [--every 5]
"""
import argparse
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shoot  # noqa: E402
import r4  # noqa: E402
import sweep_keys  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--minutes', type=float, default=30)
    parser.add_argument('--every', type=float, default=5)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    hwnd, rect = r4.win()
    shoot.user32.SetWindowPos(hwnd, None, 410, 156, 1100, 720, 0x0040)
    time.sleep(1.2)
    rect = r4.ensure(hwnd)

    # playback + overlay + HUD
    try:
        r4.click_w(hwnd, rect, 583, 675)
    except SystemExit:
        print('play click failed, continuing')
    time.sleep(2.0)
    try:
        r4.click_w(hwnd, rect, *r4.COVER)
        time.sleep(0.5)
        r4.click_w(hwnd, rect, *r4.COVER)
        time.sleep(3.5)
    except SystemExit:
        print('open failed, continuing')
    try:
        sweep_keys.press(hwnd, 'F9')  # HUD on
    except SystemExit:
        print('HUD toggle failed, continuing')
    time.sleep(1.0)

    started = time.time()
    index = 0
    shots = []
    failures = 0
    while time.time() - started <= args.minutes * 60:
        elapsed = round((time.time() - started) / 60, 1)
        try:
            path, _ = r4.grab_checked(hwnd, f'soak_{index:02d}_{int(elapsed * 10):04d}m', args.out)
            shots.append(path)
            print(f'[{elapsed:>5.1f}m] {path}', flush=True)
        except Exception as error:  # noqa: BLE001 - a covered window must not end the soak
            failures += 1
            print(f'[{elapsed:>5.1f}m] capture failed: {error}', flush=True)
            traceback.print_exc()
        index += 1
        elapsed_s = time.time() - started
        next_at = (int(elapsed_s // (args.every * 60)) + 1) * args.every * 60
        time.sleep(max(5.0, next_at - elapsed_s))

    # final: leave through Esc and prove the Soda page is clean afterwards
    result = {'shots': shots, 'failures': failures}
    try:
        sweep_keys.press(hwnd, 'F9')  # HUD off
        time.sleep(0.5)
        shoot.press_escape()
        time.sleep(1.6)
        path, _ = r4.grab_checked(hwnd, 'after_exit', args.out)
        result['afterExit'] = path
    except Exception as error:  # noqa: BLE001
        result['afterExitError'] = str(error)
    shoot.emit({'ok': True, **result})


if __name__ == '__main__':
    main()
