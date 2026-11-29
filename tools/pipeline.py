"""Build -> patch -> deploy -> restart the Soda Music x FOLIA integration in one go.

This is the missing "one-liner" the handoff describes. It deliberately keeps every stage
independent so `--stages patch,deploy` works after a hand edit of soda-overlay.js.

  python pipeline.py --stages build,patch,deploy,restart [--shoot base --out DIR]

Notes:
  * The visualizer is built by Vite into folia-viz/dist; patch_asar.py then folds
    dist/ and soda-overlay.js into main.asar (dropping the previous dist copy first).
  * Deploy refuses to run when the official backup is missing, and prints the SHA256 of
    both the built and the deployed asar so the handoff can quote them.
  * Restart goes through explorer.exe, exactly like the handoff says.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
# this script lives in <work>/_wf, the Soda integration lives one level up
WORK = os.path.dirname(HERE)
VIZ = os.path.join(WORK, 'folia-viz')
BUILT = os.path.join(WORK, 'soda-patched', 'main.asar')
RESOURCES = r'D:\Soda Music\3.9.0\resources'
DEPLOYED = os.path.join(RESOURCES, 'main.asar')
BACKUP = DEPLOYED + '.backup-original'
LAUNCHER = r'D:\Soda Music\SodaMusicLauncher.exe'


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def run(cmd, cwd=None, label=''):
    print(f'\n=== {label or " ".join(cmd)} ===')
    started = time.time()
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    tail = (proc.stdout or '').strip().splitlines()[-12:]
    for line in tail:
        print('  ' + line)
    if proc.returncode != 0:
        print('--- stderr ---')
        print((proc.stderr or '')[-4000:])
        raise SystemExit(f'stage failed: {label or cmd} (exit {proc.returncode})')
    print(f'  ok in {time.time() - started:.1f}s')
    return proc


def stage_build():
    npm = shutil.which('npm.cmd') or shutil.which('npm')
    if not npm:
        raise SystemExit('npm not found')
    run(['cmd', '/c', npm, 'run', 'build'], cwd=VIZ, label='vite build')
    index = os.path.join(VIZ, 'dist', 'host', 'index.html')
    assets = os.path.join(VIZ, 'dist', 'assets')
    css = [name for name in os.listdir(assets) if name.endswith('.css')]
    total_css = sum(os.path.getsize(os.path.join(assets, name)) for name in css)
    print(f'dist host/index.html: {os.path.getsize(index)} bytes')
    print(f'dist css: {len(css)} file(s), {total_css} bytes')
    # Tailwind v4 has to have expanded @theme/@tailwind into real utilities; when postcss is
    # missing, the built css is a few tens of KB and carries no .absolute/.inset-0 at all.
    combined = ''
    for name in css:
        with open(os.path.join(assets, name), encoding='utf-8') as handle:
            combined += handle.read()
    missing = [token for token in ('.inset-0', '.absolute', '.h-full', 'tailwindcss v') if token not in combined]
    if missing or total_css < 150_000:
        raise SystemExit(f'tailwind did not run: missing {missing}, css {total_css} bytes')


def stage_patch():
    # A syntax error anywhere in the overlay kills the whole classic script and every cover
    # interaction with it (no hover, no ripple, no overlay). Catch it before it ships.
    node = shutil.which('node')
    if not node:
        raise SystemExit('node not found')
    check = subprocess.run([node, '--check', os.path.join(WORK, 'soda-overlay.js')], capture_output=True, text=True)
    if check.returncode != 0:
        print(check.stderr[-2000:])
        raise SystemExit('soda-overlay.js does not parse')
    print('soda-overlay.js parses OK')
    run([sys.executable, 'patch_asar.py'], cwd=WORK, label='patch_asar')
    print(f'built main.asar: {os.path.getsize(BUILT)} bytes  sha256={sha256(BUILT)}')


def stage_deploy():
    if not os.path.exists(BACKUP):
        raise SystemExit('official backup is missing; refusing to overwrite main.asar')
    shutil.copy2(BUILT, DEPLOYED)
    print(f'deployed: {os.path.getsize(DEPLOYED)} bytes  sha256={sha256(DEPLOYED)}')
    if sha256(DEPLOYED) != sha256(BUILT):
        raise SystemExit('deployed asar does not match the build')


def stage_restart():
    subprocess.run(['taskkill', '/IM', 'SodaMusic.exe', '/F'], capture_output=True)
    subprocess.run(['taskkill', '/IM', 'SodaMusicLauncher.exe', '/F'], capture_output=True)
    time.sleep(3)
    # explorer.exe launch keeps Electron out of this process' console/session chain.
    subprocess.run(['cmd', '/c', 'start', '', 'explorer.exe', LAUNCHER], capture_output=True)
    deadline = time.time() + 60
    sys.path.insert(0, os.path.join(WORK, '_wf'))
    import shoot  # noqa: E402
    while time.time() < deadline:
        time.sleep(2)
        wins = shoot.load_wa(WORK).find_soda()
        if wins:
            print(f'window up after {round(time.time() - (deadline - 60))}s hwnd={wins[0][0]}')
            time.sleep(8)  # let the renderer draw
            return
    raise SystemExit('Soda window did not appear within 60s')


def stage_shoot(mode, out):
    sys.path.insert(0, os.path.join(WORK, '_wf'))
    import shoot  # noqa: E402
    result = shoot.run(WORK, mode, out)
    print(json.dumps(result, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--stages', default='build,patch,deploy,restart')
    parser.add_argument('--shoot', choices=['base', 'full'])
    parser.add_argument('--out')
    args = parser.parse_args()

    for stage in [item.strip() for item in args.stages.split(',') if item.strip()]:
        if stage == 'build':
            stage_build()
        elif stage == 'patch':
            stage_patch()
        elif stage == 'deploy':
            stage_deploy()
        elif stage == 'restart':
            stage_restart()
        else:
            raise SystemExit(f'unknown stage: {stage}')

    if args.shoot:
        stage_shoot(args.shoot, args.out or os.path.join(WORK, '_wf', 'pipeline-shoot'))


if __name__ == '__main__':
    main()
