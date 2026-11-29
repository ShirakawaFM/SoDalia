"""Walk every visualizer mode with F8 and capture one clean frame per mode.

The mode picker is click-driven and was unreliable under automation (the panel state and the
window focus kept drifting). F8 is the host page's own "next mode" shortcut, and the picker
pill at the top-left always prints the active mode's name, so each capture proves which mode
it shows.

  python sweep_keys.py --out DIR [--presses 18] [--wait 2.6] [--hide-hud]
"""
import argparse
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shoot  # noqa: E402
import r4  # noqa: E402

VK = {'F7': 0x76, 'F8': 0x77, 'F9': 0x78, 'F10': 0x79}


def press(hwnd, name, tries=5):
    """Send a function key, but only after the window verifiably owns the foreground.

    Without the check the key silently went to whatever window had won the foreground (the
    harness' own GUI), which looked exactly like "the shortcut does nothing". The window also has
    to be restored first: a minimised Soda can never take the foreground.
    """
    code = VK[name]
    for _ in range(tries):
        try:
            r4.ensure(hwnd)
        except SystemExit:
            time.sleep(0.6)
            continue
        if shoot.user32.GetForegroundWindow() != hwnd:
            time.sleep(0.4)
            continue
        time.sleep(0.15)
        shoot.user32.keybd_event(code, 0, 0, 0)
        time.sleep(0.05)
        shoot.user32.keybd_event(code, 0, 0x0002, 0)
        time.sleep(0.05)
        return True
    raise SystemExit(f'could not deliver {name}: the Soda window never took the foreground')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--presses', type=int, default=18)
    parser.add_argument('--wait', type=float, default=2.6)
    parser.add_argument('--hide-hud', action='store_true')
    parser.add_argument('--tag', default='')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    hwnd, rect = r4.win()
    if args.hide_hud:
        press(hwnd, 'F9')
        time.sleep(1.0)

    shots = []
    for index in range(args.presses):
        press(hwnd, 'F8')
        time.sleep(args.wait)
        name = f'{args.tag}mode_{index:02d}' if args.tag else f'mode_{index:02d}'
        path, _ = r4.grab_checked(hwnd, name, args.out)
        shots.append(path)
        print(f'{index:02d} {path}')
    shoot.emit({'ok': True, 'shots': shots})


if __name__ == '__main__':
    main()
