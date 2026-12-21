<div align="center">

<img src=".github/media/cover.svg" width="100%" alt="SoDalia · Cover / Lyrics / Stage" />

**Click the cover to light up the lyrics. Press `F6` to switch between Folia and Mineradio.**

[Two engines](#two-engines)　 · 　[Install](#install)　 · 　[Usage](#usage)

<sub>Soda Music × Folia · 18 lyric styles · 3D cover interactions · ~10 ms lyric alignment</sub>

<br/>

[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=for-the-badge&logo=windows&logoColor=white)](#requirements)
[![Host](https://img.shields.io/badge/host-Soda%20Music%203.9.0-00C2A8?style=for-the-badge)](#requirements)
[![Engine](https://img.shields.io/badge/engine-Folia%20%2B%20Mineradio-f7c918?style=for-the-badge)](#two-engines)
[![License](https://img.shields.io/badge/license-AGPL--3.0-3DA639?style=for-the-badge&logo=gnu&logoColor=white)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.5.0%20%C2%B7%20Shuangyue%20Tonghui-8A2BE2?style=for-the-badge)](#)

</div>

> **v1.5 "Shuangyue Tonghui" (Two Moons Alight)** — a second engine rises beside Folia:
> the **Mineradio stage** (cinematic camera, particle sea, 3D lyric stage), source-faithful.
> Press `F6` inside the visualizer — or click the engine pill — to switch. Both engines share
> Soda's playback state, spectrum and clock.

> **Attitude**: SoDalia is an **unofficial** integration. The visuals come from
> [Folia](https://github.com/chthollyphile/folia-major) (by **chthollyphile**, AGPL-3.0) and
> [Mineradio](https://github.com/XxHuberrr/Mineradio-paused) (by **XxHuberrr**, GPL-3.0).
> SoDalia itself is AGPL-3.0. See [NOTICE.md](NOTICE.md).

<br/>

## What this is

Soda Music's player page shows a cover and a lyric column. SoDalia adds two layers on top:

1. **The cover comes alive** — 3D tilt on hover (`preserve-3d`, 0.2 s), a press-down on click,
   and drag-to-rotate in 3D. A second click opens the visualizer.
2. **The page becomes a lyric stage** — full-screen, 18 Folia styles plus the Mineradio stage,
   word-by-word glow, translations, a live spectrum, camera moves driven by the music.

What it deliberately does **not** do:

| Not doing | Why |
| --- | --- |
| Patching Soda's source | Only **additive** changes inside `main.asar` (one script + one site directory) |
| Touching `main.node` / `entry.node` / `SodaMusic.exe` | Those are the files that break signing and integrity |
| Registering a second transport | Soda's `transportPort` has exactly one consumer; a second `registerTransport()` silently kills app state |
| Sending anything anywhere | Everything runs locally in the renderer; there is no network use except the plugin marketplace you opt into |

<br/>

## Two engines

| Engine | What you get | Switch |
| --- | --- | --- |
| **Folia** | 18 lyric styles (sonnet, tempera, lumiere, hanabi, machi, nebbia, metaphor, classic, cadenza, partita, fume, tilt, claddagh, monet, pendolo, cappella, diorama, still), native tuning panel per style | default |
| **Mineradio** | Cinematic camera, particle sea, 3D lyric stage, **13 visual presets** (cover particles, tunnel, planet, void, vinyl, star river, requiem, sonic topography ×2, eclipse halo, neon drizzle, prism flock, abyssal bloom) | `F6` or the bottom-right pill |

If the Mineradio page cannot load, the overlay falls back to Folia after 15 s instead of showing a black screen.

<br/>

## Install

### One-click (recommended — no Node, no Python)

1. Download `SoDalia-1.5.0-oneclick.zip` from [Releases](https://github.com/ShirakawaFM/SoDalia/releases/latest);
2. **Extract it** (keep `lib/` and `payload/` next to the `.cmd`);
3. Quit Soda Music completely (tray icon → quit);
4. Double-click **`Install-SoDalia.cmd`**. It finds Soda, backs up `main.asar`, injects the
   overlay and both engines, verifies the result, then starts Soda.

Uninstall: double-click `Uninstall-SoDalia.cmd` — it restores the official `main.asar` in every patched version.

> The installer is plain PowerShell (ships with Windows). It is **multi-version aware**: it reads
> `latestVersion` from `Packages\config.json` and patches every installed version — both the legacy
> `3.9.0\resources\main.asar` and the newer `Packages\<version>\main.asar` hot-update layout (Soda 4.0.0+).
> Installing under `C:\Program Files` needs **Run as administrator**. It never touches `main.node`,
> `entry.node` or `SodaMusic.exe`.

### From source

See [docs/INSTALL.md](docs/INSTALL.md). In short:

```powershell
# folia-viz/: folia/ (Folia source), host/ (this repo's src/host), config/ (vite/package/postcss)
npm install --legacy-peer-deps
npm run build
python tools\pipeline.py --stages build,patch,deploy,restart `
  --deploy 'D:\Soda Music\3.9.0\resources' `
  --launcher 'D:\Soda Music\SodaMusicLauncher.exe'
```

<br/>

## Usage

| Action | Effect |
| --- | --- |
| Hover a cover | 3D tilt |
| Press and drag a cover | 3D rotate (a drag is never treated as a click) |
| Single click | ripple + arms the cover for `armMs` (default 3 s) |
| Double click | open the visualizer |
| `Esc` / 返回 / right click | close the visualizer |
| `F6` | switch engine (Folia ⇄ Mineradio) |
| `F7` / `F8` | previous / next style (Folia) or preset (Mineradio) |
| `F9` | debug HUD (fps, frame gaps, lyric clock, audio source, main-page cost) |
| `F10` | 18-style frame-rate sweep |

<br/>

## Settings

**Plugin settings** — Soda → Settings → `SoDalia` (last item): cover interactions, second-click
delay, **game mode**, plugin marketplace, and ten more options (cover master switch, ripple,
default engine, subtitle rows, exit confirmation, auto-hide chrome, HUD on start, hotkeys toggle,
idle pause, frame-drop quality guard).

**Visualizer settings** — the 「设置」 pill inside the visualizer (these are Folia's own settings:
frame-rate cap, lyric canvas quality, glow quantisation, static mode, daylight, vignette, opacity).

**Game mode** — auto-detects sustained frame loss (average frame interval > 60 ms across six
samples) and drops SoDalia's own cost to near zero: no cover sweep, no cover effects, lighter
polling. It leaves the mode again once frames recover.

<br/>

## Plugins (`.SODAadd`)

A plugin is a JSON file with a `.SODAadd` extension. It gets a small API — `sodalia.on('state' | 'frame' | 'open' | 'close')`,
`sodalia.storage.get/set`, `sodalia.toast`, `sodalia.version` — and runs inside the Soda page.

- **Marketplace**: the plugin dialog reads `plugins/index.json` from this repo
  (jsDelivr first, `raw.githubusercontent` as fallback, 6 h cache, manual refresh), one-click
  install/update.
- **Bring your own**: the dialog has a copy-ready **authoring prompt** for an AI agent that pins
  the JSON contract, API, banned calls, performance budget and visual constants.
- **Submit yours**: drop `<id>.SODAadd` into `plugins/`, add an entry to `index.json`, run
  `python tools/validate-plugins.py`, open a PR with the plugin template.

Docs: [docs/PLUGINS.md](docs/PLUGINS.md) · [docs/PLUGINS-PROMPT.md](docs/PLUGINS-PROMPT.md) ·
[plugins/CONTRIBUTING.md](plugins/CONTRIBUTING.md).

<br/>

## How it plugs in

```text
main.asar
├─ main.html                  + one <script> tag for the overlay
├─ assets/soda-overlay.js     the injected script (classic script, runs before the app bundle)
├─ soda-folia-visualizer/     the Folia host page (Vite build)
└─ soda-skins/mineradio-port/ the Mineradio page (its public/ tree + sodalia-bridge.js)
```

- The overlay **piggybacks** on Soda's own `transportPort` (never `registerTransport`), wrapping
  `receiveTransport` / `sendTransport` to observe `player` state.
- Audio: it patches `AudioContext.prototype.createMediaElementSource` and keeps an `AnalyserNode`
  reconnected once a second (Soda calls `disconnect()` on the source node).
- The visualizer runs in an `<iframe>`; the parent pumps `state` and `frame` messages
  (time + band energies + FFT), the child pushes `ready` / `perf` / `seek` / `exit`.
- The lyric clock lives in three layers: parent anchor, deterministic push every other frame,
  and per-display-frame interpolation inside the iframe.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<br/>

## Performance

Measured on a GTX 750 Ti at 1920×1080 / 144 Hz with `F10` (6 s per style, skipping the first 2.5 s):

| Metric | Result |
| --- | --- |
| 18 styles, steady state | **144 / 144 fps** |
| Frame interval (iframe rAF) | avg **6.9 ms**, max 8–10 ms, **0** frames > 40 ms per second |
| Lyric clock step | avg **6.9 ms**, 0 jumps, 0 backwards |
| Audio source flips | 0 per second |
| Clock vs. `<audio>` | **≈11 ms** |

<br/>

## Known limits

- Only validated against **Soda Music 3.9.0** (the asar layout and the bundle tag are pinned in
  `tools/patch_asar.py` and `release/lib/install.ps1`).
- The visualizer page is a standalone build: no Folia app shell (library, theme dialog, etc.).
- The Mineradio stage is a port in progress: the stage, presets and lyric rendering run, the
  cover-relief preset still needs the cover pipeline wired through.
- `cappella/emo` and `cappella/avatar` ship no images upstream, so emoji messages degrade to colour
  blocks and avatars to gradients.

<br/>

## Credits & licence

| Upstream | Notes |
| --- | --- |
| **[Folia](https://github.com/chthollyphile/folia-major)** | All 18 visualizer styles, by **chthollyphile**, **AGPL-3.0** |
| **[Mineradio](https://github.com/XxHuberrr/Mineradio-paused)** | Second engine, by **XxHuberrr**, **GPL-3.0** (GPL-3.0 is compatible with this project's AGPL-3.0) |
| **Soda Music** | The host app; no binaries or assets are redistributed here |

SoDalia itself is **AGPL-3.0** — see [LICENSE](LICENSE). Personal use only; respect Soda Music's
terms of service. Not affiliated with Soda Music, chthollyphile or XxHuberrr.

<div align="center"><sub>SoDalia — <i>turn a song into a landscape.</i></sub></div>

<img src=".github/media/signature.svg" width="100%" alt="ShirakawaFM" />
