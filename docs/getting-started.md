# Getting started

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

This page takes a built plotter from a blank Pico to its first drawing. It takes about ten minutes.

## 1. What you need

- The plotter, assembled: [build instructions for version 5](assembly.md), with the parts list, the screws and the wiring. (The plotter this software was first written for is described at [yamanekovillage.com](https://yamanekovillage.com/articles/penplotter/).)
- A Raspberry Pi Pico 2 W or 2 WH.
- A USB cable that carries data (some only charge), and a computer for the one-time flashing.
- A phone, tablet or computer with a web browser.

## 2. Wire it

![Wiring](wiring.png)

| Signal | Pico pin |
|---|---|
| X motor driver IN1, IN2, IN3, IN4 | GP18, GP19, GP20, GP21 |
| Right Y motor driver IN1, IN2, IN3, IN4 | GP10, GP11, GP12, GP13 |
| Left Y motor driver IN1, IN2, IN3, IN4 | GP6, GP7, GP8, GP9 |
| Pen servo signal (orange or yellow) | GP22 |
| Driver boards `+` | VBUS (5 V from USB) |
| Servo red | VSYS |
| Every ground (driver `-`, servo brown) | any GND pin |
| X limit switch, optional | GP2 and GND |
| Y limit switch, optional | GP3 and GND |
| Status LED, optional | GP15, a 330 ohm resistor, the LED, GND |

X is the motor that moves the pen left and right; Y moves it up and down the page. If you find
later that an axis runs backwards, there is a setting for that: you do not need to rewire.

Each board's four wires go on in a row, not twisted: on the Y boards IN1 is the pin nearest the USB
socket, on the X board (the other side of the Pico) IN4 is. With two Y motors, both step together. They
face each other, so the firmware turns the left one the opposite way. If the two fight each other,
turn on **Reverse the left Y motor only** under Settings, Calibration. With one Y motor, use the right Y pins.

## 3. Flash the firmware

1. Download [`penplotter-pico2w.uf2`](https://github.com/acklenx/gcode-plotter/raw/main/penplotter-pico2w.uf2).
2. Hold the white **BOOTSEL** button on the Pico and plug it into the computer. Let go.
3. A drive called **RP2350** appears. Copy the `.uf2` file onto it.
4. The drive disappears and the Pico restarts. That is all.

On Linux from a terminal, with the drive mounted:

    cp penplotter-pico2w.uf2 /run/media/$USER/RP2350/ && sync

To update later, do the same again. Your settings are kept.

## 4. Connect

1. On the phone or computer, join the Wi-Fi network **PenPlotter**, password **penplotter**.
2. Open **http://192.168.4.1** in a browser. (Type the `http://`; there is no `https`.)

The phone may warn that this network has no internet. That is right: stay connected.

The light on the Pico sends **CQ** in Morse code (dah-di-dah-dit, dah-dah-di-dah) while it waits,
and turns steady once you are connected.

![The Move screen](img/move.png)

## 5. Set home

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

## 6. Draw something

1. Open **Draw**. The Sketch tool is ready: draw on the paper with a finger or the mouse.
2. Or choose **Text Only** and type a few words.
3. Press **Draw** above the paper.

![Sketching](img/draw-sketch.png)

The plotter copies the drawing into its own memory first, so the phone can sleep. **Pause** and
**Stop** are under the paper while it runs, and **Stop** is always in the top right corner.

## 7. Put it on your own Wi-Fi (optional)

So that your phone stays online while you plot:

1. **Settings, Wi-Fi**: enter your network's name and password. Leave the address number at 200,
   or pick another, or 0 to let the router choose.
2. Save and restart the plotter.
3. At each power-on it still runs its own **PenPlotter** network for 20 seconds. If nobody joins,
   it switches to your Wi-Fi. Find it at `http://penplotter.local`, or at your network's address
   ending in `.200` (for example `http://192.168.1.200`).

If it cannot join, the light goes dark, flashes **SOS** three times, and the plotter returns to its
own network so you can fix the password.

## Next

- [What every screen does](screens.md)
- [Layers, arranging, undo](layers.md)
- [When something goes wrong](troubleshooting.md)
