# gcode-plotter

Firmware and a web app for a small pen plotter driven by a **Raspberry Pi Pico 2 W**.
The Pico runs the motors and serves the whole app from its own Wi-Fi; a phone or computer does
the heavy work (reading SVGs, lettering, patterns, planning strokes) and hands the plotter
finished G-code.

**[Try it in your browser](https://acklenx.github.io/gcode-plotter/site/)** (demo mode, no plotter needed) ·
**[Build it](docs/assembly.md)** · **[Guide](docs/getting-started.md)** · **[Firmware download](https://github.com/acklenx/gcode-plotter/raw/main/penplotter-pico2w.uf2)**

![A drawing running, with the line-by-line view](docs/img/drawing.png)

**Were you handed a plotter that is already built?** Go straight to the [quick start](#quick-start):
plug it in, join its Wi-Fi, open one address.

It drives a 3D-printed XY plotter with 28BYJ-48 stepper motors on ULN2003 driver boards and an
SG90 pen-lift servo: one motor for X and one or two for Y. The [assembly guide](docs/assembly.md)
builds the version 5 machine, which has three motors. The software was first written for the
plotter described at [yamanekovillage.com](https://yamanekovillage.com/articles/penplotter/), and
any plotter of that shape will do. All of the code here is new; nothing is taken from that
project's firmware.

## Contents

- [What you get](#what-you-get)
- [Quick start](#quick-start)
- [A tour in pictures](#a-tour-in-pictures)
- [The screens](#the-screens)
- [Layers](#layers), [undo](#several-layers-at-once), [groups](#groups), [sharing](#sharing)
- [Help and About](#help-and-about)
- [Arranging the windows](#arranging-the-windows-desktop)
- [Parts](#parts) and [wiring](#wiring)
- [Getting connected](#getting-connected)
- [Status light](#status-light)
- [Following along live](#following-along-live)
- [Home corner](#home-corner)
- [G-code](#g-code)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Hosted copy and offline use](#hosted-copy-and-offline-use)
- [Files](#files), [building](#building), [how it is tested](#how-it-is-tested)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Credits and licences](#credits-and-licences)

The guide has the same material as step-by-step pages:
[getting started](docs/getting-started.md) ·
[the screens](docs/screens.md) ·
[layers and arranging](docs/layers.md) ·
[G-code reference](docs/gcode.md) ·
[speed calibration](docs/speed.md) ·
[backlash](docs/backlash.md) ·
[troubleshooting](docs/troubleshooting.md) ·
[hardware revisions](docs/hardware.md) ·
[development](docs/development.md).

## What you get

- **One file to flash.** `penplotter-pico2w.uf2` holds the firmware, the web app, the demo
  drawings. After that, no cable: Settings, About, *Update the app on
  the plotter* sends only the files that changed, and *Update the firmware* sends the new firmware
  (about 470 KB) for the plotter to install at a restart. Both over Bluetooth or Wi-Fi. Or switch on
  *Update by itself* (Settings, Wi-Fi; off unless chosen): on your home Wi-Fi the plotter looks for a
  new release every 5 minutes, never while it is in use, and catches up however many it missed.
  Each release lists the hardware it works on, works on after setting up by hand, and does not work on;
  nothing installs by itself on hardware it does not list as working ([hardware revisions](docs/hardware.md)).
- **No app to install.** Join the plotter's Wi-Fi and open `http://192.168.4.1`, or put it on your
  own network. It also works over a USB cable from Chrome or Edge.
- **Draw anything.** Sketch with a finger, type words in 28 lettering styles, generate patterns,
  trace a photo, or upload SVG and G-code files. Typed words are
  written the way they are read: first letter first, line by line. One pen per colour, with pauses to swap pens.
- **Layers.** Everything you add is a layer you can move, resize, recolour, reorder, group, line
  up, copy and paste, with undo and redo.
- **See what it is doing.** The G-code is shown line by line with every word explained, the
  on-screen pen follows the real one, and the page mirrors the lights on the driver boards.
- **Safe to walk away.** A drawing is copied to the Pico before it starts, so the phone can sleep.
  Stop acts at once, mid-move, and keeps the position.
- **Tested without hardware.** The firmware core runs on a PC in a simulator, driven by more than
  2,700 automated checks.

## Quick start

For a plotter that is already built and set up. You need the plotter, its USB cable, a phone
charger or power bank, a phone, a pen and a sheet of paper. Nothing to install, and no internet.

**1. Have your phone ready, on its Wi-Fi settings screen.** The next step is timed.

**2. Plug the plotter in. Within 15 seconds, join this Wi-Fi network on your phone:**

| | |
|---|---|
| Network | The one whose name begins with **PenPlotter**, such as **PenPlotter Brave Otter**. The two words after it are that plotter's own name |
| Password | None. (You can set one under Settings, Wi-Fi) |

The phone will say this network has no internet, and may ask whether to stay. **Stay connected.**

**3. Open a browser and type this address:**

<h1 align="center">192.168.4.1</h1>

Type just those numbers, with the dots, into the address bar at the top: not into a search box.
If the phone turns it into a search, type `http://192.168.4.1` instead. There is no `https`.

**4. Tell it where the pen is.** Open **Move**. Use the arrows to drive the pen to the **top-left
corner** of the paper, then press **Set home**, and **Set Home** again in the box that opens.
Do this every time the plotter is switched on.

**5. Draw.** Tape a sheet of paper down and put the pen in. Open **Draw**, sketch or type
something, and press the **Draw** button above the paper. Or pick a ready-made drawing in the
**Library**.

**If the page does not open**

- **Missed the 15 seconds, or no `PenPlotter` network is in the list?** Unplug the plotter, plug it in
  again, and join straight away. Left alone, it also comes back by itself in about a minute.
- **Joined, but the page will not load?** The phone has gone back to its usual Wi-Fi or to mobile
  data. Join the `PenPlotter` network again and choose to stay on it. Turning mobile data off for a moment
  helps on some phones.
- **Why the hurry?** A plotter that has been given a home Wi-Fi network leaves its own network
  after 20 seconds to look for that one. Joining it in time keeps it where you can reach it.

Building one, or starting from a bare Pico? See the [assembly guide](docs/assembly.md), and
[wiring and flashing](docs/getting-started.md#setting-one-up-from-scratch). More help:
[getting started](docs/getting-started.md) and [troubleshooting](docs/troubleshooting.md).

## A tour in pictures

| | |
|---|---|
| ![Move](docs/img/move.png) **Move**: jog the pen, set home | ![Sketch](docs/img/draw-sketch.png) **Draw**: sketch straight on the paper |
| ![Text](docs/img/draw-text.png) Words in 28 lettering styles, each a layer | ![Pattern](docs/img/draw-pattern.png) Patterns: spirograph, maze, flow field and more |
| ![Upload](docs/img/upload.png) **Upload**: SVG or G-code, one pen per colour | ![Follow](docs/img/follow.png) Every line of G-code explained |
| ![Arrange](docs/img/arrange.png) Line up and space out layers | ![Library](docs/img/library.png) **Library**: demos and your saved drawings |
| ![Console](docs/img/console.png) **Console**: a G-code terminal and cheat sheet | ![Settings](docs/img/settings.png) **Settings**: paper, pen, speeds, Wi-Fi |

On a phone:

| | | | |
|---|---|---|---|
| ![Phone, Move](docs/img/phone-move.png) | ![Phone, Draw](docs/img/phone-draw.png) | ![Phone, Library](docs/img/phone-library.png) | ![Phone, Settings](docs/img/phone-settings.png) |

## The screens

| Screen | What it is for |
|---|---|
| **Move** | Jog pad (0.1 / 1 / 5 / 25 mm, hold to repeat, arrow keys), pen up/down, set or find home, go to X/Y, tap the paper to move there, live speed and pen-angle sliders, a built-in guide |
| **Draw** (make something) | A sketch pad drawn straight on the paper; typed text in 28 lettering styles (11 single-line, 17 outline that can be left empty, hatched, cross-hatched or filled solid, in the same pen or a second one); patterns: spirograph, rose, Lissajous, spiral, star tunnel, maze, flow field, Truchet tiles, Hilbert curve, snowflake, tree, sunflower, ridgelines, moiré; photo tracing (squiggle, cross-hatch, outline); calibration patterns (50 mm square, rulers, pen pressure, speed, circles) |
| **Upload** (files, colours, size, start) | Drop an SVG, G-code or shared drawing file. One pen per colour, each with its own speed, pen angle (pressure), passes, fill style (outline, hatch, cross-hatch) and a pause to change pens. Size, rotation, mirroring, position, margin, gap joining and travel optimisation. Time estimate, G-code export |
| **Console** | G-code terminal with the plotter's replies and quick commands; a snippet library (starter recipes, edit, run, keep a typed command, import and export); a searchable cheat sheet of every command with "how do I" recipes and a printable one-page version ([`docs/cheat-sheet.pdf`](docs/cheat-sheet.pdf)) |
| **Library** | Drawings saved on the phone or computer (with autosave of work in progress, import and export) and 28 demo drawings, starting with the Maker Lab Kids logo |
| **Settings** | Drawing area and home corner, pen, speeds with **Calibrate speed**, calibration with a steps-per-mm calculator and **Measure backlash**, limit switches, Wi-Fi, backup and restore, source code download |

Above the paper, on every screen that shows it: the drawing's name, size and time, **Undo**,
**Redo**, the **Draw** button (it says **Preview** when no plotter is connected and plays the
drawing on screen instead), a switch to show pen-up travel, and fit-to-view. **Stop** is always in
the top right corner.

Settings saved from the Settings screen, or with *Save as pen up / pen down* on Move,
are written to the Pico's flash and survive power cycles. A setting changed by a G-code
command (`M281`, `M203`, `M92` and so on) is temporary until `M500`; the app shows a
*Save to the plotter* prompt whenever that is the case.

**Follow along.** Under the paper, the line of G-code that is running is shown in a
listing that ticks down as the plotter works, with a scrubber like the one under a video.
Beside it every word of the line is explained with real numbers ("X68.19: go to 68.19 mm,
measured from the bottom-left corner; the pen is at 11.81 now, so that is 56.38 mm to the right"). While nothing is
running, the same view steps or plays through the loaded drawing and the paper shows it
drawn up to that line. Any G-code on any screen (listing, console log, cheat sheet) has a
tooltip per word and for the whole line.

A drawing is copied to the Pico's flash before it starts, so the browser can be closed
or the phone can sleep while it draws. **Stop** acts immediately, mid-move, and keeps the
position correct.

## Layers

A drawing is a stack of layers. Everything adds one: a sketch drawn on the paper, typed text, a
pattern, a photo tracing, an uploaded SVG or G-code file, or something from the Library. Layers
are drawn in order, first to last, and are shown as thumbnails beside the paper.

The eye button in the layer strip hides a layer, shows it again, or shows or hides them all: a
hidden layer stays in the strip but is left off the paper and is not plotted.

- Click a line on the paper, or a thumbnail, to select a layer. Drag inside its box to move it,
  drag a corner to resize it. Click the thumbnail again to let go.
- Drag a thumbnail (or use the arrows) to change the drawing order. The strip also has colour,
  delete, and **pen change**, which adds a pause after the selected layer so a pen can be swapped.
- Selecting a text, sketch or pattern layer brings its tool back so it can be changed. With nothing
  selected, the next thing made is a new layer.
- Save stores every layer; opening a saved drawing onto a paper that already has layers adds to it.

### Several layers at once

![Arrange, trying Left](docs/img/arrange-trying.png)

Ctrl-click (or Shift-click for a run) on thumbnails or on the paper to select several layers.
Dragging one moves them all; the arrow keys nudge by 1 mm (5 mm with Shift); Delete removes them;
Ctrl+D duplicates them, and Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste (a paste lands directly below the selected layer). The **Arrange** button in the layer strip opens a box at the top of the controls (beside the paper on a computer, so the paper stays clear) to:

- line them up (left, centre, right, top, middle, bottom) with each other or with the paper;
- space them out across or up and down: evenly between the outer two, across the whole paper,
  3 mm further apart, 3 mm closer, touching, or overlapping by a quarter;
- make them the same width or height as the main one, centre the group on the paper, or duplicate.

Every Arrange button has a small picture of what it does. With a mouse, resting the pointer on a
button tries it on the paper straight away: move away and everything goes back, click and it stays.

**Undo** and **Redo** sit above the paper next to the Draw button (Ctrl+Z, and Ctrl+Shift+Z or
Ctrl+Y). They cover everything that changes the drawing: adding, moving, resizing, arranging,
recolouring, grouping, deleting, pasting and retyping layers. The last 60 steps are kept until
the page is closed.

### Groups

Select two or more layers and press **Group** in the Arrange panel (Ctrl+G) to treat them as one:
the group is selected, moved, resized, lined up, recoloured, copied and deleted as a single item.
Its thumbnail shows how many layers are inside, as in "Hello (3)". Groups can hold groups.
**Ungroup** (Ctrl+Shift+G) opens a group one level. To change a layer inside a group, ungroup first.

## Sharing

- **A drawing with all its layers:** Upload, *Share the drawing (all layers)* saves a
  `.plot.json` file (or opens the phone's share sheet). Dropping or opening that file brings
  every layer back, in place and still editable; onto an existing drawing it adds them.
- **G-code:** Upload, *Export G-code* saves exactly what would be sent to the plotter.
- **A link to a view:** as you click, the page address records the screen, the window layout,
  the Draw tool and the last control clicked. Send the address and it opens the same way with
  that control flashing. Settings has *Copy a link to this view*. The details sit after the `#`
  in the address, which browsers never send to a server.

## Help and About

**Help** and **About** are in the top bar on every screen (on a phone, the question mark). Help
is a one-page summary of the screens, the keys and the status light, with a link to the full
guide. About has the firmware version, the source code download and the link to this repository.

![Help](docs/img/help.png)

## Arranging the windows (desktop)

The paper, the line-by-line G-code view and the controls are three windows. Drag the handle
between two of them to resize (double-click it to go back to the usual size). The dock button in
the G-code view moves it below the paper or down the side at full height, where it lists as many
lines as fit. The button above the controls moves them to the side or below the paper. The
arrangement is remembered.

## Parts

| Part | Notes |
|---|---|
| Raspberry Pi Pico 2 W or 2 WH | The WH has the header pins already soldered |
| 2 or 3 × 28BYJ-48 stepper motor, 5 V, with ULN2003 driver board | One for X, one or two for Y. The version 5 machine has three |
| SG90 micro servo | Lifts the pen |
| Jumper wires | Version 5 needs no breadboard; the full list is in the [assembly guide](docs/assembly.md) |
| The printed machine | [Version 5](docs/assembly.md), or the [Yamaneko Village design](https://yamanekovillage.com/articles/penplotter/) |
| 2 × limit switch (optional) | For *Find home*; without them home is set by hand |
| LED and 330 ohm resistor (optional) | A status light you can see across the room, on GP15 |
| USB cable and a 5 V supply | A phone charger or power bank is enough |

## Wiring

![Wiring on a mini breadboard](docs/wiring.png)

| Signal | Pico pin |
|---|---|
| X motor IN1–IN4 | GP9, GP8, GP7, GP6 |
| Left Y motor IN1–IN4 | GP13, GP12, GP11, GP10 |
| Right Y motor IN1–IN4 | GP21, GP20, GP19, GP18 |
| Pen servo signal | GP22 |
| X limit switch (optional) | GP2, other leg to GND |
| Y limit switch (optional) | GP3, other leg to GND |
| Status LED (optional) | GP15, through 330 ohm, to GND |
| Driver boards `+` | VBUS |
| Servo red | VSYS |
| All grounds | any GND pin |

These are the pins of the *upright* wiring (the Pico standing on its end, USB socket up: X at the top of its left edge, the left Y below it, the right Y on its right edge). A plotter set up before 23 December 2026 keeps the earlier wiring (X on GP21–GP18, right Y on GP13–GP10, left Y on GP9–GP6) until **Wiring** is changed under Settings, Calibration; the plotter's own Wiring screen always shows the one it is set to. Each board's four wires go on in a row, not twisted: on the X and left Y boards IN4 is the pin nearest the USB socket, on the right Y board (the other side of the Pico) IN1 is. (Firmware before 2026-12-18 expected each ribbon the other way round; with it, turn on both *Reverse* switches under Settings, Calibration.) A machine with one Y motor uses the right Y pins only.
The two Y motors always step together. They face each other, so the left one turns the opposite way;
if yours fight each other, turn on **Reverse the left Y motor only** under Settings, Calibration.

Switches go at the home end of each axis by default; normally-closed switches and
far-end mounting are settings. `docs/wiring.py` draws the picture
([larger version](docs/wiring.html)).

## Getting connected

Each time it is switched on, the plotter runs its own network (`PenPlotter` and its name, http://192.168.4.1)
for 20 seconds. Join it in that time and it stays that way until the next power-up, so there is
always a way in. If nobody joins and a Wi-Fi network has been saved under Settings, it joins that
network (at its name with `.local`, for example `http://penplotter-brave-otter.local`); if it cannot within 15 seconds it signals the failure on the
light and returns to its own network.

On the saved network the plotter asks for a fixed address so it is easy to find: by default the
one ending in **.200** (for example 192.168.1.200). If another plotter already has it, it takes .201, then .202, and so on. Change the number under Settings, Wi-Fi; 0 lets
the router choose. It first joins normally to learn the network, then takes the fixed address only
if nothing answers a ping there and the network is an ordinary /24. Keep that address out of the
router's DHCP pool, or reserve it, so nothing else is given it later.

Four ways to reach the plotter:

| How | Address | Good for |
|---|---|---|
| Its own Wi-Fi, `PenPlotter` | `http://192.168.4.1` | First use, anywhere without a router |
| Your Wi-Fi | Its name with `.local`, or the fixed address | Everyday use while staying online |
| USB cable | the [hosted copy](#hosted-copy-and-offline-use), *Connect by USB* | No Wi-Fi at all (Chrome or Edge) |
| Bluetooth | the [hosted copy](#hosted-copy-and-offline-use), *Connect by Bluetooth* | A phone that stays on its own Wi-Fi or mobile data (Chrome or Edge; not iPhone or iPad) |

Bluetooth is always on. The plotter is listed under the same name as its own network (`PenPlotter Brave Otter`).
Open the hosted copy (it must be the `https` one: the page the plotter serves itself cannot use Bluetooth), tap
*Connect by Bluetooth* on the notice bar or under Settings, and pick the plotter. Everything then works as over Wi-Fi;
sending a drawing is slower, and drawing is not. If the plotter goes out of range or restarts, the app reconnects by
itself for about a minute, then drops to demo mode with the button to connect again. Anyone within range can connect,
as with the plotter's own network when it has no password.

While a phone is connected by Bluetooth the plotter switches its Wi-Fi off (3 seconds after the phone connects) and
brings it back, its own network first as at power-up, 10 seconds after the phone goes. Wi-Fi and Bluetooth share the
plotter's radio, and a web page that is slow to send or fetch can hold the plotter up for seconds, which Bluetooth then
waits out too. Settings, Wi-Fi, *Wi-Fi while a phone is connected by Bluetooth* changes that: *Keep it on*, or
*Always off* (Bluetooth and USB only; with Always off, the only way back to Wi-Fi is that setting, over Bluetooth or USB).

Settings, About says how the Bluetooth link is doing: how often the phone and the plotter talk (the plotter asks for
every 7.5 to 15 ms and says whether the phone agreed), how many packets went out at once, the last round trip, and
the longest the plotter was held up lately and by what. The phone may change the link later (to save power, or for
another device); the app says so when it does. Stop, Pause and an M112 typed in the console do not wait behind other
requests, and the plotter stops the motors the moment a Stop arrives, even if it is busy.
The same line is in Help, About (on a phone, the question mark, then About).

If the link drops, the app keeps trying to get it back on its own; a command that was waiting is told it was lost. Once
you have picked the plotter, the app connects to it by itself when it opens (in browsers that let a page reconnect to a
device it was allowed before, such as Chrome; the first time needs the button). About also says when the link last
dropped and why (the reason Bluetooth gives, such as "the signal was lost (timed out)" or "the phone ended it"), how
long it had lasted, and how the link was just before; the plotter counts its drops until it restarts.

## Status light

The Pico's own LED shows what the plotter is doing. For a light you can see from across the
room, add an LED on **GP15** (GP15, 330 ohm resistor, LED, ground); it mirrors the built-in one.

| What is happening | On its own network (`PenPlotter`) | On your saved Wi-Fi |
|---|---|---|
| Nobody connected, waiting | **CQ** in Morse (–·–· ––·–), repeating | Slow flash (1 s on, 1 s off) |
| A device is connected | Steady on (a device has joined, or a page is open) | Steady on (a page is open) |
| Talking: a command, file or page is being sent | Fast flash | Fast flash |
| A problem (alarm: switch hit, homing failed) | **SOS**, fast, repeating | **SOS**, fast, repeating |
| About to leave this network mode | Off for 3 seconds | n/a |
| Joining your Wi-Fi | n/a | Fast flash, for up to 15 s |
| Could not join your Wi-Fi | n/a | Off 2 s, **SOS** three times, off 3 s, then back to its own network (CQ) |

An open page checks in with the plotter about once a second (every few seconds when its tab is in
the background). The plotter treats a page as gone 20 seconds after its last check-in.

### The same lights on the page

Under the paper the page shows a copy of the plotter's lights: the four coil lights (A to D) of
each motor's driver board, lit in step with the motors, a pen light, and the status light flashing
the pattern above. Point at any of them for what it means and which Pico pin drives it.

## Following along live

While a drawing runs the plotter reports its true position (from the step counters) about three
times a second. Between reports the page moves the pen along the path it knows is being drawn, at
the planned speed, and corrects itself at each report, so the screen keeps pace with the pen
without waiting for each line to finish.

## Home corner

In G-code and in saved drawings, X and Y are measured from the bottom-left corner of the drawing
area, with Y going up the page. The position readout at the top of the page and the **Go to**
boxes on Move count from home instead: home is 0, 0, right and up are positive. Home, the corner where the pen is parked at switch-on and where it returns after a
drawing, can be any corner: Settings, Drawing area, *Home corner*. Choosing a corner
only says where the pen parks: it does not change which way the motors turn. If an arrow on the
Move screen then drives the pen the wrong way, use *Reverse X direction* or *Reverse Y direction*.
With home at the top-left the pen rests at X0 Y<height>.

## G-code

The firmware speaks plain G-code over USB serial (115200 baud), through the web console, and in
uploaded files. `plot.py` sends a G-code file over USB from a computer. The Console screen
documents every command with an example; the same list is in the [G-code reference](docs/gcode.md).

| Group | Commands |
|---|---|
| Moving | `G0` quick move · `G1` draw a line · `G2` `G3` arcs · `G4` wait · `G90` `G91` absolute or relative · `G20` `G21` inches or millimetres |
| Pen | `M3` down · `M5` up · `M280` servo to an angle · `M281` set the up and down angles |
| Home and position | `G28` find or set home · `G92` name the current position · `M114` where am I · `?` one-line status · `M119` switches · `M211` soft limits · `M999` clear an alarm |
| Speed | `M220` override percentage · `M203` top speed · `M204` acceleration · `M205` starting speed |
| Settings | `M500` save · `M501` reload · `M502` factory settings · `M503` report · `M92` steps per mm |
| Machine | `M17` `M18` motors on or off · `M112` emergency stop · `M115` version · `M117` message · `M552` Wi-Fi report |
| In files | `M0` pause with a message · `; comments` · `( comments )` · `N` line numbers |

## Keyboard shortcuts

| Keys | What |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Shift+Z, Ctrl+Y | Redo |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste layers (paste lands below the selected layer) |
| Ctrl+D | Duplicate |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Arrow keys | Nudge the selected layers 1 mm (5 mm with Shift); on Move, jog the pen |
| Delete | Remove the selected layers |
| Esc | Select nothing |
| Ctrl-click, Shift-click | Add to the selection, select a run |

## Hosted copy and offline use

`site/` is a complete static site. Served over HTTPS it can be installed as an app (it is a PWA),
works offline, and can drive the plotter over a USB cable from Chrome or Edge (*Connect by USB*).
Without a plotter it runs in a demo mode where everything works but nothing moves. This
repository's copy is at **https://acklenx.github.io/gcode-plotter/site/**.

When a new version is published, an open page reloads itself once to pick it up.

## Files

| Path | What |
|---|---|
| `penplotter-pico2w.uf2` | The firmware and the web app's files (for the plotter's flash storage), in one file. This is the file to flash |
| `pico2w/lib/plotcore/` | The firmware's behaviour, in portable C++: motion, G-code machine, job controller, web API |
| `pico2w/src/main.cpp` | The Pico-specific layer: pins, servo, flash, Wi-Fi, HTTP, USB |
| `pico2w/sim/` | PC simulator: the same core with simulated motors, served over real HTTP |
| `pico2w/web-src/` | The web app source (plain JavaScript modules, no framework) |
| `pico2w/test_native/`, `pico2w/test_web/` | Tests of the core, and browser tests of the app |
| `pico2w/tools/` | Build scripts: `build_web.py`, `make_demos.py`, `make_fonts.py`, `doc_shots.mjs`, `sim.sh`, `lighthouse.sh` |
| `site/` | The built web app: what the Pico serves, and what a static host can serve |
| `docs/` | The guide, wiring diagram, pictures, cheat sheet, Lighthouse reports |
| `plot.py` | Sends a G-code file to the plotter over USB |
| `penplot/`, `plotter.toml`, `tests/`, `examples/` | A separate driver for a Raspberry Pi Zero 2 W (Linux, Python, GPIO). Not used with the Pico |

## Building

Needs [PlatformIO](https://platformio.org/), Node 20+, Python 3 and g++.

    cd pico2w
    npm install
    make test        # PC tests of the firmware core
    make sim         # build the web app and start the simulator on http://localhost:8176
    make webtest     # browser tests and accessibility scan against the simulator
    make firmware    # build the Pico firmware into ../penplotter-pico2w.uf2
    make demos       # regenerate the demo drawings

The browser tests use [Playwright](https://playwright.dev/). Install it anywhere and point
`PW_REQUIRE` at a `package.json` beside it, or install it in `pico2w/`.

Machine defaults for a first boot (Y direction, pen angles, steps per mm) are
`build_flags` in `pico2w/platformio.ini`. After that, everything is changed from the
Settings screen and kept in flash. [Development notes](docs/development.md) describe how the
pieces fit together.

## How it is tested

| What | How | Result |
|---|---|---|
| Firmware core (motion, G-code, homing, limits, jobs, API security) | `make test`, on a PC with simulated motors and switches | 2,211 checks pass |
| Web app against the real core | Playwright driving the simulator: jogging, multi-colour jobs with pen changes, stop, every Draw tool, every demo, layers, arranging, undo, groups, sharing, follow-along and tooltips, lettering styles and fills, console, library, settings, homing | 293 checks pass |
| G-code explainer | `node test_web/gexplain.test.mjs` | 63 checks pass |
| Lettering and fill engine | `node test_web/fonts.test.mjs`: every style draws all of ASCII, layout, even-odd and non-zero fill areas, joined solid fill | 201 checks pass |
| Hosted copy with no plotter | Playwright against the static `site/` folder | 8 checks pass |
| USB (Web Serial) path | Playwright with a fake serial port bridged to the simulator | 9 checks pass |
| Accessibility | axe-core on every tab, dark and light, phone and desktop | no findings |
| Lighthouse | mobile and desktop, against the simulator | 100 / 100 / 100 / 100 when last run |

The simulator runs the same C++ as the Pico, but not the Pico's Wi-Fi, HTTP server,
flash storage or servo driver, and the USB test uses a fake port. Those parts are only
exercised on the real hardware.

## Security

Every response carries a strict Content-Security-Policy (no inline script or style),
`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`,
`Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`. Requests that change
anything need a header a cross-site page cannot send, a matching `Origin`, and a `Host`
that is an IP address or `.local` name, which blocks cross-site and DNS-rebinding
attacks. Dropped SVG files are stripped of scripts and event handlers and rendered in
isolation. The Wi-Fi password is write-only.

The plotter serves plain HTTP: browsers will not treat a local device as secure without
a certificate they trust.

The plotter's own Wi-Fi network has no password, so that it can be joined in the few seconds it
waits after power-on. Anyone within range can join it and use the plotter, and change its
settings, while it is on that network. If that matters where you use it, set a password under
Settings, Wi-Fi (8 characters or more; type `none` there to remove it again). Your home Wi-Fi's
password cannot be read back from the plotter. One request, `GET /api/who`, answers any page on
the network with the plotter's name and id and nothing else; it is how plotters are found.

## Troubleshooting

The [troubleshooting page](docs/troubleshooting.md) has the long list. The common ones:

| What you see | What to do |
|---|---|
| No `PenPlotter` network | It only stays up if someone joins within 20 seconds of power-on when a Wi-Fi network is saved. Unplug, plug in, join straight away |
| The drawing comes out mirrored or upside down | Set **Settings, Drawing area, Home corner** to the corner where your pen really parks |
| Lines are the wrong length | Draw the 50 mm calibration square, measure it, and use the steps-per-mm calculator in Settings |
| The pen drags when it should be up, or does not touch | Adjust the pen-up and pen-down angles on Move, then *Save as pen up / pen down* |
| Cannot find the plotter on your Wi-Fi | Try the address ending in `.200` (then `.201`, `.202`), or its name with `.local`; see [Getting connected](#getting-connected) |
| The light flashes SOS | An alarm (a limit switch was hit or homing failed): clear it from the page, or send `M999` |

## Credits and licences

Designed by Quincy Acklen at Maker Lab Kids. Inspired by the pen plotter by PepperCat of
[Yamaneko Village](https://yamanekovillage.com/articles/penplotter/). The firmware and app in this
repository were written separately and share no code with that project.

Single-line lettering uses the Hershey fonts (public domain). The outline lettering styles are
outlines converted from open-licence typefaces (SIL OFL and Apache 2.0), listed with their
sources in `pico2w/web-src/letters/LICENSES.txt`; `pico2w/tools/make_fonts.py` rebuilds them.
Interface fonts: Space Grotesk and JetBrains Mono (SIL Open Font License).
