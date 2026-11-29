"""Burst-capture two regions of the Soda window and print each region's frame-to-frame change.

If the lyric text steps while the scene runs smoothly, the text region shows runs of ~0 changes
interrupted by spikes, while the background region keeps changing every frame.

  python burst2.py --out DIR --text x0,y0,x1,y1 --bg x0,y0,x1,y1 [--seconds 6]
"""
import argparse
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import r4  # noqa: E402
import shoot  # noqa: E402

from PIL import ImageChops, ImageGrab, ImageStat  # noqa: E402


def parse(box):
    return tuple(int(v) for v in box.split(','))


def series(frames, box):
    out = []
    for i in range(1, len(frames)):
        a = frames[i - 1].crop(box)
        b = frames[i].crop(box)
        out.append(ImageStat.Stat(ImageChops.difference(a, b).convert('L')).mean[0])
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--text', required=True)
    parser.add_argument('--bg', required=True)
    parser.add_argument('--seconds', type=float, default=6.0)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    hwnd, _ = r4.win()
    rect = r4.ensure(hwnd)
    left, top, right, bottom = rect
    print('rect', rect)

    frames = []
    deadline = time.time() + args.seconds
    while time.time() < deadline:
        frames.append(ImageGrab.grab(bbox=(left, top, right, bottom), all_screens=True).convert('RGB'))

    text_box = parse(args.text)
    bg_box = parse(args.bg)
    ts = series(frames, text_box)
    bs = series(frames, bg_box)
    print(f'frames {len(frames)}  ({(len(frames) - 1) / args.seconds:.1f}/s)')
    print('text:', ' '.join(f'{v:.1f}' for v in ts))
    print('bg  :', ' '.join(f'{v:.1f}' for v in bs))
    print('text near-zero pairs:', sum(1 for v in ts if v < 0.05), '/', len(ts))
    print('bg   near-zero pairs:', sum(1 for v in bs if v < 0.05), '/', len(bs))
    shoot.emit({'ok': True, 'text': [round(v, 2) for v in ts], 'bg': [round(v, 2) for v in bs]})


if __name__ == '__main__':
    main()
