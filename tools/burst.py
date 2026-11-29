"""Capture a fast burst of window frames and print the frame-to-frame change series.

The point is to see the *shape* of a stutter: smooth motion gives a roughly constant change per
frame; a text layer that only updates now and then gives runs of ~0 changes interrupted by spikes.

  python burst.py --out DIR [--seconds 6] [--crop x0,y0,x1,y1]
"""
import argparse
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import r4  # noqa: E402
import shoot  # noqa: E402

from PIL import Image, ImageChops, ImageGrab, ImageStat  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--seconds', type=float, default=6.0)
    parser.add_argument('--crop', default='')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    hwnd, rect = r4.win()
    hwnd, rect = r4.ensure(hwnd), r4.current_rect(hwnd)
    left, top, right, bottom = rect
    box = (left, top, right, bottom)
    if args.crop:
        x0, y0, x1, y1 = (int(v) for v in args.crop.split(','))
        box = (left + x0, top + y0, left + x1, top + y1)
    print('rect', rect, 'box', box)

    frames = []
    times = []
    deadline = time.time() + args.seconds
    while time.time() < deadline:
        img = ImageGrab.grab(bbox=box, all_screens=True).convert('RGB')
        frames.append(img)
        times.append(performance_now := time.time())
        time.sleep(0.01)

    # keep the first/last few for eyeballing
    frames[0].save(os.path.join(args.out, 'first.png'))
    frames[-1].save(os.path.join(args.out, 'last.png'))

    diffs = []
    for i in range(1, len(frames)):
        diff = ImageChops.difference(frames[i - 1], frames[i]).convert('L')
        diffs.append(ImageStat.Stat(diff).mean[0])

    fps = len(frames) / max(1e-6, times[-1] - times[0])
    print(f'frames {len(frames)} over {times[-1] - times[0]:.2f}s -> {fps:.1f} captures/s')
    series = ' '.join(f'{d:.2f}' for d in diffs)
    print('diffs:', series)
    zeros = sum(1 for d in diffs if d < 0.35)
    print(f'near-identical pairs (diff<0.35): {zeros}/{len(diffs)}')
    shoot.emit({'ok': True, 'frames': len(frames), 'fps': round(fps, 1),
                'zeros': zeros, 'diffs': [round(d, 3) for d in diffs]})


if __name__ == '__main__':
    main()
