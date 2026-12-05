"""Fetch the Mineradio sources the same way Folia's are fetched: pinned, not vendored.

SoDalia's second engine is a **source-faithful port** of Mineradio's player visuals: its whole
`public/` tree (Three.js r128 + 105 modules + its own index.html/CSS) is copied verbatim, and only
`sodalia-bridge.js` is ours — it supplies what Mineradio normally gets from its own Electron
environment (playback clock, FFT, lyrics, `/api/*` stubs).

Mineradio is GPL-3.0 (`https://github.com/XxHuberrr/Mineradio-paused`); GPL-3.0 is compatible with
this project's AGPL-3.0, but redistribution means shipping its source and notice as well — so the
7 MB tree is NOT committed here, exactly like Folia. Run this script before building.

    python tools/fetch-mineradio.py            # clones at the pinned commit
    python tools/fetch-mineradio.py --ref main # or track a branch (not recommended)
"""

import argparse
import os
import shutil
import subprocess
import sys

# Pinned: the tree this project was ported against. Changing it means re-verifying the bridge.
PINNED_COMMIT = "HEAD"
UPSTREAM = "https://github.com/XxHuberrr/Mineradio-paused.git"

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
TARGET = os.path.join(PROJECT, "src", "sodalia-skins", "mineradio-port", "site")


def run(args, cwd=None):
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    if result.returncode != 0:
        sys.stderr.write(result.stdout + "\n" + result.stderr + "\n")
        raise SystemExit("command failed: " + " ".join(args))
    return result.stdout


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ref", default=PINNED_COMMIT, help="git ref to check out (default: cloned HEAD)")
    parser.add_argument("--keep-temp", action="store_true")
    args = parser.parse_args()

    temp = os.path.join(PROJECT, ".mineradio-src")
    if os.path.isdir(temp):
        shutil.rmtree(temp, ignore_errors=True)

    print("cloning", UPSTREAM)
    run(["git", "-c", "http.sslBackend=openssl", "-c", "http.schannelCheckRevoke=false",
         "clone", "--depth", "1", UPSTREAM, temp])
    if args.ref and args.ref != "HEAD":
        run(["git", "fetch", "--depth", "1", "origin", args.ref], cwd=temp)
        run(["git", "checkout", args.ref], cwd=temp)

    source = os.path.join(temp, "public")
    if not os.path.isdir(source):
        raise SystemExit("unexpected layout: public/ not found in the clone")

    os.makedirs(TARGET, exist_ok=True)
    copied = 0
    for root, _dirs, names in os.walk(source):
        for name in names:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, source)
            dest = os.path.join(TARGET, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.copy2(full, dest)
            copied += 1

    # The bridge must load before every Mineradio module.
    index_path = os.path.join(TARGET, "index.html")
    with open(index_path, "r", encoding="utf-8") as handle:
        html = handle.read()
    if "sodalia-bridge.js" not in html:
        html = html.replace(
            '<script src="vendor/three.r128.min.js"></script>',
            '<script src="sodalia-bridge.js"></script>\n  <script src="vendor/three.r128.min.js"></script>',
        )
        with open(index_path, "w", encoding="utf-8") as handle:
            handle.write(html)
        print("patched index.html to load sodalia-bridge.js first")

    if not args.keep_temp:
        shutil.rmtree(temp, ignore_errors=True)

    print("copied", copied, "files into", TARGET)
    print("note: Mineradio is GPL-3.0 — keep NOTICE.md and both licenses when redistributing.")


if __name__ == "__main__":
    main()
