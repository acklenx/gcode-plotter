# Development

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## How it fits together

    phone or computer                          Pico 2 W
    +-----------------------------+            +--------------------------------+
    | web app (site/)             |   HTTP     | main.cpp: Wi-Fi, HTTP, USB,    |
    |  SVG import, lettering,     | <--------> |   flash, servo, pins           |
    |  patterns, layers, planner  |  or USB    | plotcore: G-code machine,      |
    |  -> G-code                  |   serial   |   motion, jobs, web API        |
    +-----------------------------+            +--------------------------------+

- **`pico2w/lib/plotcore/`** is portable C++ with no Arduino in it. It holds the G-code machine,
  the stepper motion (with acceleration), homing and limits, the job controller (a drawing is
  stored in flash and run from there), settings, and the web API as plain request-in,
  response-out functions.
- **`pico2w/src/main.cpp`** is the thin Pico layer: pins, the servo, LittleFS, the Wi-Fi state
  machine, the HTTP server and USB serial. Motion runs on the second core.
- **`pico2w/sim/`** builds the same core for a PC with simulated motors and switches, and serves
  it over real HTTP, so the web app can be developed and tested with no hardware.
- **`pico2w/web-src/`** is the web app: plain JavaScript modules, no framework, bundled by esbuild.
  `tools/build_web.py` writes `site/` and also the same files compressed, each named by its
  fingerprint (the first 16 hex digits of its SHA-256), with an `index.txt`: into `data/www/` for the
  plotter's 3 MB flash file system, and into `site/www/`, where the app updates a plotter from.
  `make firmware` builds the firmware and the file system image and joins them into one `.uf2`
  (`tools/make_uf2.py`). The plotter serves the app from that file system (`lib/plotcore/webstore.h`);
  an update sends the new index, then only the missing files in base64 pieces, each checked against its
  fingerprint, then switches over in one step (`/api/web`, `/api/web/begin`, `/api/web/put`,
  `/api/web/commit`). Without the files the plotter shows a short page that says where to get them.
- **Firmware over the air.** `make firmware` also writes `site/fw/firmware.gz` and `site/fw/index.txt`
  (`<fingerprint> <size> <id>`, `tools/publish_fw.py`). The id is a fingerprint of the firmware's
  sources (`tools/fw_id.py`, compiled in as `FW_ID`, reported by `GET /api/fw`). An update sends the
  gzipped image in checked pieces to `/fw.gz` (`/api/fw/begin`, `/api/fw/put`), then `/api/fw/install`
  has PicoOTA install it: the boot loader in the first 12 KB of flash unpacks it at the restart and
  rewrites only the 4 KB pages that differ.
- **Updating by itself** (`lib/plotcore/autoupdate.h`, setting `autoUpdate`, settings version 7). On the
  home Wi-Fi the plotter fetches `www/index.txt` and `fw/index.txt` from `UPDATE_BASE` (the playground
  site) over HTTPS, with the certificate checked against `src/update_roots.h` and the clock set by NTP.
  It compares with the newest release, never the one before, so missed releases do not matter. Looks
  start only when idle and quiet for 2 minutes; any request or drawing stops a download. A firmware that was
  handed to the boot loader but is not running after the restart is noted in `/upd.txt` and not tried
  again. `GET /api/update` reports it, `POST /api/update/check` starts a look now. Downloads go through
  `Hal::httpOpen`/`httpRead`; the simulator reads a folder named by `SIM_UPDATE_DIR` instead
  (`test_web/autoupdate.test.mjs`).
- **Which hardware a release is for** (`lib/plotcore/release.h`, `js/appupdate.js` `releaseFit`, setting
  `hwRev`). `fw/index.txt` carries board, flash layout, API level, `appneeds` and the `works` / `manual` / `no`
  revision lists, written by hand in `pico2w/release.txt` and added by `tools/publish_fw.py`. Read first, before
  anything is fetched; see [hardware revisions](hardware.md).

The page does the thinking. It turns whatever is on the paper into G-code (`js/plan.js`), sends
it as a job, and then follows the plotter's status reports. The same page talks to the plotter in
three ways: HTTP, Web Serial over USB, and a built-in demo plotter.

## Commands

    cd pico2w
    npm install
    make test        # the core, on a PC
    make sim         # build the web app, start the simulator on http://localhost:8176
    make webtest     # browser tests and the accessibility scan
    make firmware    # ../penplotter-pico2w.uf2
    make demos       # regenerate the demo drawings

Needs PlatformIO, Node 20+, Python 3, g++ and, for the browser tests, Playwright (point
`PW_REQUIRE` at a `package.json` next to an installed copy).

`tools/sim.sh 8176 40` runs the simulator 40 times faster than life, which is what the tests use.
`tools/doc_shots.mjs` retakes the pictures in this guide. `tools/make_fonts.py` rebuilds the
lettering styles from their sources.

## Web app modules

| File | What it does |
|---|---|
| `main.js` | Start-up, tabs, status polling, top bar |
| `api.js`, `demo.js` | The three transports: HTTP, Web Serial, demo plotter |
| `app.js` | Shared state (`S`): settings, status, the layers, the selection |
| `doc.js` | The drawing model: layers, groups, pen changes, save format |
| `plan.js` | Layout and the planner: layers to strokes to G-code, with a time model |
| `draw.js` | Upload screen, layer operations, arrange, copy and paste, undo history |
| `layers.js` | The layer strip, Arrange box, keys |
| `create.js`, `generators.js`, `text.js`, `trace.js` | The Draw tools |
| `paper.js` | The canvas: paper, strokes, selection boxes, sketching |
| `follow.js`, `gexplain.js`, `gview.js` | The line-by-line view, the explainer, tooltips |
| `live.js` | Following the real pen between status reports; the on-screen lights |
| `control.js`, `console.js`, `library.js`, `settings.js` | Those screens |
| `speedcal.js`, `backlash.js` | Calibrate speed and Measure backlash (Settings) |
| `find.js` | Finding other plotters on the network, the plotter list behind the name in the top bar |
| `store.js`, `util.js`, `fontdata.js` | Saved drawings in the browser; small helpers; the lettering styles |
| `dock.js`, `link.js`, `help.js` | Window layout, shareable links, Help and About |
| `svgimport.js`, `geom.js` | SVG reading; geometry, hatching |
| `sw.js` | Offline cache for the hosted copy |

## The web API

All under `/api/`. Anything that changes state needs the header `X-Requested-With: plotter`.

| Path | What |
|---|---|
| `GET /api/status` | Position, pen, state, job progress, motor phases, light, network, the plotter's id and name, a mark of its settings (`cfg`) |
| `GET /api/who` | The plotter's name and id, for a page looking for plotters. The only answer another site may read |
| `POST /api/gcode` | Run one or more lines of G-code |
| `GET /api/log` | The plotter's replies since a sequence number |
| `POST /api/job/begin`, `/append`, `/start`, `/cancel` | Upload a drawing to flash and run it |
| `POST /api/pause`, `/resume`, `/stop` | Control a running drawing |
| `GET` / `POST /api/settings`, `POST /api/settings/reset` | Read, change, reset settings |
| `POST /api/restart` | Restart the Pico |

## Changing the pins or defaults

Pins are at the top of `pico2w/src/main.cpp`. First-boot defaults are `build_flags` in
`pico2w/platformio.ini`; after that the saved settings win.

## What the tests do not reach

The simulator runs the real core but not the Pico's Wi-Fi, HTTP server, flash or servo code, and
the USB test uses a fake port. Check those on hardware after changing `main.cpp`.

## Waiting, in the tests

A test waits for the thing itself and goes on the moment it happens. A timeout is only a safety
net for something that is never going to happen, so it is set to about twice what the wait
normally takes, not more. `until()` in `test_web/app.test.mjs` times every wait, and the run ends
with a list of the waits that took a second or more and what each was allowed; any marked LOOSE
is allowed more than 2.1 times what it took and should be tightened. If a wait is slow because
the app is waiting on a timer, fix the app to react to the event instead.
