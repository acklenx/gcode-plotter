# Getting started

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

This page takes a plotter that is already built and set up to its first drawing. It takes about
five minutes. If yours is not built yet, or its Pico is blank, start with
[setting one up from scratch](#setting-one-up-from-scratch) at the end of this page.

## 1. What you need

- The plotter, with its USB cable.
- A phone charger or power bank: 5 volts, 2 amps or more. A computer's USB port is often too weak for the motors.
- A phone, tablet or computer with a web browser. Nothing to install, and no internet needed.
- A pen or marker, a sheet of paper and some tape.

## 2. Plug it in and join its Wi-Fi within 15 seconds

Open the Wi-Fi settings on your phone **first**, because this step is timed.

1. Plug the plotter in.
2. Within 15 seconds, join the Wi-Fi network whose name begins with **PenPlotter**. It has no
   password. The two words after PenPlotter (as in *PenPlotter Brave Otter*) are that plotter's
   own name.

The phone will warn that this network has no internet, and may ask whether to stay. That is
right: **stay connected**.

Why the hurry: a plotter that has been given a home Wi-Fi network keeps its own network up for
20 seconds, then leaves to look for that one. Join in time and it stays where you can reach it.
If you miss it, unplug the plotter, plug it in again and join straight away. Left alone it also
comes back by itself in about a minute.

## 3. Open the address

In a browser, type this into the address bar at the top (not into a search box):

<h1 align="center">192.168.4.1</h1>

If the phone turns it into a search, type `http://192.168.4.1` instead. There is no `https`.

If the page does not load, the phone has gone back to its usual Wi-Fi or to mobile data. Join
**PenPlotter** again and choose to stay on it; turning mobile data off for a moment helps on
some phones.

The light on the Pico sends **CQ** in Morse code (dah-di-dah-dit, dah-dah-di-dah) while it waits,
and turns steady once you are connected.

![The Move screen](img/move.png)

## 4. Set home

The plotter does not know where the pen is when it is switched on. Tell it:

1. Open **Move**.
2. Use the arrows to jog the pen to the home corner of the paper. Top-left is what the
   firmware starts with (bottom-left before 2026-12-17); if your plotter parks somewhere else, choose that corner under **Settings, Drawing area, Home corner**.
3. Press **Set home**, then **Set Home** in the box that opens.
4. To set the size of the drawing area, drive the pen to the opposite corner and press **Set max**, then **Set Max**.

Try **Pen down** and **Pen up**. If the pen does not touch the paper, or drags when up, move the
pen-angle sliders until it is right and press *Save as pen down* or *Save as pen up*.

With limit switches fitted and switched on in Settings, the button becomes **Find home** and the
plotter does this by itself.

## 5. Draw something

1. Open **Draw**. The Sketch tool is ready: draw on the paper with a finger or the mouse.
2. Or choose **Text Only** and type a few words.
3. Press **Draw** above the paper.

![Sketching](img/draw-sketch.png)

The plotter copies the drawing into its own memory first, so the phone can sleep. **Pause** and
**Stop** are under the paper while it runs, and **Stop** is always in the top right corner.

## 6. Put it on your own Wi-Fi (optional)

So that your phone stays online while you plot:

1. **Settings, Wi-Fi**: enter your network's name and password. Leave the address number at 200,
   or pick another, or 0 to let the router choose.
2. Save and restart the plotter.
3. At each power-on it still runs its own **PenPlotter** network for 20 seconds. If nobody joins,
   it switches to your Wi-Fi. Find it at your network's address ending in `.200` (for example
   `http://192.168.1.200`), or at its name with `.local` (for example `http://penplotter-brave-otter.local`).

If it cannot join, the light goes dark, flashes **SOS** three times, and the plotter returns to its
own network so you can fix the password.

## More than one plotter

Each plotter has a name of its own, two words such as *Brave Otter*. It is worked out from the
plotter's chip, so it is the same every time; change it under Settings, Wi-Fi if you like.

- **Which one am I on?** The name is at the top of the page, beside *Pen Plotter*. Press it to
  see the others.
- **No password:** a plotter's own network is open, so there is nothing to type in the 15
  seconds. Anyone near it can join. Set a password under Settings, Wi-Fi if you want one.
- **On their own networks:** each plotter's network carries its name (*PenPlotter Brave Otter*),
  and each is at `http://192.168.4.1` on its own network.
- **On your Wi-Fi:** the first takes the address ending in `.200`, the next `.201`, and so on.
  In your router's list of devices each shows as `penplotter-` and its name, such as
  `penplotter-brave-otter`.
  Press the name at the top of any plotter's page for a list of the others, and tap one to open
  it.
- **The app with no plotter connected** looks for plotters by itself. If it finds one it opens
  it; if it finds several it lets you choose.
- **Settings stay with the plotter.** Home corner, directions, speeds and calibration are kept in
  each plotter. One phone can go from plotter to plotter: the page takes its settings from
  whichever plotter it is talking to. Your saved drawings stay on the phone.

## Next

- [What every screen does](screens.md)
- [Layers, arranging, undo](layers.md)
- [When something goes wrong](troubleshooting.md)

## Setting one up from scratch

For a plotter you built yourself, or a new Pico. Do this once, then go back to step 1.

### What you need

- The plotter, assembled: [build instructions for version 5](assembly.md), with the parts list, the screws and the wiring. (The plotter this software was first written for is described at [yamanekovillage.com](https://yamanekovillage.com/articles/penplotter/).)
- A Raspberry Pi Pico 2 W or 2 WH.
- A USB cable that carries data (some only charge), and a computer for the one-time flashing.
- A phone, tablet or computer with a web browser.

### Wire it

![Wiring](wiring.png)

| Signal | Pico pin |
|---|---|
| X motor driver IN1, IN2, IN3, IN4 | GP9, GP8, GP7, GP6 |
| Left Y motor driver IN1, IN2, IN3, IN4 | GP13, GP12, GP11, GP10 |
| Right Y motor driver IN1, IN2, IN3, IN4 | GP21, GP20, GP19, GP18 |
| Pen servo signal (orange or yellow) | GP22 |
| Driver boards `+` | VBUS (5 V from USB) |
| Servo red | VSYS |
| Every ground (driver `-`, servo brown) | any GND pin |
| X limit switch, optional | GP2 and GND |
| Y limit switch, optional | GP3 and GND |
| Status LED, optional | GP15, a 330 ohm resistor, the LED, GND |

X is the motor that moves the pen left and right; Y moves it up and down the page. If you find
later that an axis runs backwards, there is a setting for that: you do not need to rewire.

These are the pins of the upright wiring: the Pico stands on its end, USB socket up, with X at the top
of its left edge, the left Y below it and the right Y on its right edge. A plotter set up before 23 December 2026 keeps the earlier wiring (X on GP21–GP18, right Y on GP13–GP10, left Y on GP9–GP6) until **Wiring** is changed under Settings, Calibration; the plotter's own Wiring screen always shows the one it is set to.

Each board's four wires go on in a row, not twisted: on the X and left Y boards IN4 is the pin nearest
the USB socket, on the right Y board (the other side of the Pico) IN1 is. With two Y motors, both step together. They
face each other, so the firmware turns the left one the opposite way. If the two fight each other,
turn on **Reverse the left Y motor only** under Settings, Calibration. With one Y motor, use the right Y pins.

### Flash the firmware

1. Download [`penplotter-pico2w.uf2`](https://github.com/acklenx/gcode-plotter/raw/main/penplotter-pico2w.uf2).
2. Hold the white **BOOTSEL** button on the Pico and plug it into the computer. Let go.
3. A drive called **RP2350** appears. Copy the `.uf2` file onto it.
4. The drive disappears and the Pico restarts. That is all.

On Linux from a terminal, with the drive mounted:

    cp penplotter-pico2w.uf2 /run/media/$USER/RP2350/ && sync

Or, from a clone of the repository, `pico2w/tools/flash.sh` does the copy, waits for the plotter to start, and
asks it over USB which firmware it is running: it prints the running firmware and then `OK`, or
`MISMATCH` with both ids.

To update later, do the same again. Your settings are kept.

The app on the plotter can also be updated without the cable: open the app on the web
(`https://playground.axidesigns.com/penplotter/site/`), connect by Bluetooth, and use Settings, About,
*Update the app on the plotter*. Only the files that changed are sent; a cut-off update changes nothing.
*Update the firmware*, in the same place, sends the new firmware (about 400 KB, a minute or so over
Bluetooth); the plotter checks it, restarts, installs it in a few seconds and comes back by itself.
Settings, drawings and the app stay. If it ever does not come back, flash the `.uf2` with the cable.

Or let it update itself: Settings, Wi-Fi, *Update by itself* (off unless you switch it on). Then:

- On your home Wi-Fi (it needs the internet, so not on its own network), the plotter looks for a new
  release 3 minutes after it joins and then every 5 minutes.
- It only looks when nobody has used it for 2 minutes and it is not drawing or moving. If you use it
  part way through a download, it stops at once and tries again 5 minutes later.
- It always compares itself with the newest release, not the one before, so it catches up however many
  releases it missed. App files come one by one, only those that changed; each is checked before use.
- A new firmware is fetched whole and checked, then installed once nobody has used the plotter for 10
  minutes. If the plotter restarts and the new firmware is not running, it says so (Settings, About) and
  does not try that one again: flash the `.uf2` with the cable.
- When you open the app on the web and connect, it also installs a newer app on the plotter without
  asking. A firmware update from the app still asks first, because it restarts the plotter.
- It only installs releases that list your plotter's hardware as working (Settings, Wi-Fi, Hardware
  revision; 1 unless you change it). One that needs setting up by hand is only offered, with what to do;
  one that does not support your hardware is never offered. See [hardware revisions](hardware.md).
- Settings, About shows what it last did and when it looks next. *Have the plotter look for updates
  now* runs a look straight away, even with the setting off.
