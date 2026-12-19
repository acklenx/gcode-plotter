# The screens

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

The seven screens (Move, Draw, Upload, Console, Library, Settings and Wiring) are on the left on a computer and along the bottom on a phone. The paper stays in
view on all of them. **Help** and **About** are in the top bar, next to **Stop**.

## Above and below the paper

- **Name, size and time** of the drawing.
- **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y): the last 60 changes to the drawing.
- **Draw**: starts the plotter. With no plotter connected it says **Preview** and plays the
  drawing on screen.
- **Eye**: show the pen-up travel as well. **Fit**: fit the paper to the view.
- **Layers** beside the paper (below it on a phone): one thumbnail per layer.
- **The lights**: a copy of the four coil lights on each motor's driver board, a pen light and the
  status light. Point at one to see what it means.
- **Line by line**: the G-code being run, with a scrubber and every word explained. Open it with
  the arrow at its left. While nothing runs it steps through the loaded drawing.

![A drawing running](img/drawing.png)

## Move

![Move](img/move.png)

- **Jog pad**: move the pen by 0.1, 1, 5 or 25 mm. Hold a button to repeat. The arrow keys work too.
- **Pen up, Pen down**, and sliders for both servo angles with *Save as pen up / pen down*.
- **Set home** asks first, and offers **Go Home** as well. **Set max** makes the pen's present place the far corner of the drawing area, and offers **Go to Max**. **Find home** appears with limit switches. **Motors off**.
- **Go to**: type an X and Y, or tap the paper to send the pen there. X and Y count from home: home is 0, 0, right and up are positive, left and down negative. The position at the top of the page counts the same way. (G-code still uses the drawing area's own numbers, with 0, 0 at its bottom-left corner: see [G-code](gcode.md).)
- **Speed**: a live override, also while drawing.

## Draw

![Draw, text](img/draw-text.png)

The paper starts empty, with one blank layer, and one layer is always selected. Pick a tool; what
it makes appears on the paper as a layer. The drawing that was on the paper last time is in the
Library, as **Where you left off**.

| Tool | What it makes |
|---|---|
| **New** | A clean sheet: every layer goes and one blank layer takes their place. Undo brings them back |
| **Sketch** | Draw on the paper with a finger, pen or mouse. Six colours, undo, clear |
| **Text Only** | Words in 28 lettering styles. The paper shows *Your Text Here* until you type. Single-line styles are quick to draw; outline styles can be left empty, hatched, cross-hatched or filled, in the same pen or a second one |
| **Library** | Jumps to the demo drawings and your saved ones |
| **Photo** | Traces a picture as squiggles, cross-hatching or an outline |
| **Patterns** | Spirograph, rose, Lissajous, spiral, star tunnel, maze, flow field, Truchet tiles, Hilbert curve, snowflake, tree, sunflower, ridgelines, moiré. Each has sliders, and *Surprise me* |
| **Calibration** | A 50 mm square, rulers, pen-pressure and speed tests, circles |

**New layer** adds a layer and selects it, so the next thing you make goes there. **Delete**
removes the selected layer and then waits half a second before it works again; pressing and holding
it offers to delete every layer. Deleting the last layer leaves a new blank one.
**Next: colours, size and start** goes to Upload with the drawing kept.

![A pattern](img/draw-pattern.png)

## Starting a drawing

A drawing with more than one colour, or with a pen change in it, asks when it is started:
**One colour** draws all of it with the pen that is in the holder, without stopping; **In colour**
stops before each new colour, lifts the pen and waits where it is while you change the pen.

## Upload

![Upload](img/upload.png)

- **Open a file**, or drop one on the page: SVG, G-code (`.gcode`, `.nc`, `.ngc`), a picture to
  trace, or a shared drawing (`.plot.json`).
- **Size and position**: size, rotation, mirroring, where on the paper, margin, joining of small
  gaps.
- **Rotate**: **Left 90°** and **Right 90°**, or type any angle and turn left or right by it.
  **This layer** turns the selected layers, each about its own middle; **Whole drawing** turns
  everything on the paper together.
- **Pens**: one per colour in the drawing. Each has a speed, pen angle (pressure), number of
  passes, a fill style and an optional pause so you can swap pens.
- **Start drawing**, **Save** to the Library, **Export G-code**, **Share the drawing**.

## Console

![Console](img/console.png)

A G-code terminal: type a command, see the plotter's answer. Quick buttons for the common ones,
your own saved snippets, and a searchable cheat sheet with recipes. Every G-code word anywhere on
the page has a tooltip. A printable cheat sheet is in [`cheat-sheet.pdf`](cheat-sheet.pdf).

## Library

![Library](img/library.png)

Twenty-eight demo drawings, starting with the Maker Lab Kids logo, the Maker Lab Kids name and the Eagle, Globe and Anchor, and everything you have saved. Work in progress is saved automatically
and comes back when the page is opened again. Drawings are kept in the browser on that phone or
computer; export them to move them.

## Settings

![Settings](img/settings.png)

| Section | What is there |
|---|---|
| Drawing area | Width and height in mm, home corner, axis directions |
| Pen | Up and down angles, how long to wait for the servo |
| Speed | Drawing and travel speed, acceleration, starting speed. **Test speed** tries the numbers as typed, without saving: park the pen at home, press it, and the pen (lifted) runs X, Y and both together and comes back. If it does not stop where it started, the motors lost steps. The line above the button says what speed the pen really reaches. **Calibrate speed** finds the top speed and acceleration with you watching: see [Speed calibration](speed.md) |
| Calibration | Steps per mm, with a calculator: draw 50 mm, measure it, type what you measured. Backlash for each axis, and **Measure backlash**, which draws a test and sets them: see [Backlash](backlash.md) |
| Limit switches | On or off, which end, normally open or closed |
| Wi-Fi | Your network's name and password, the fixed address number, the plotter's own network password |
| This device | Save all settings to a file, restore them, factory reset, download the source code, copy a link to this view |

## Wiring

The wiring drawing: the Pico with all its pins, and a wire from each one to the three motor driver
boards, the 5 volt splitter and the pen servo. On a computer it fills the window; **Open full size**
shows it in a tab of its own, to zoom or print. Below it the same connections are listed as a table.

## On a phone

| | | |
|---|---|---|
| ![Move](img/phone-move.png) | ![Draw](img/phone-draw.png) | ![Library](img/phone-library.png) |

(These pictures show the earlier layout, with a bar of screens at the bottom.)

A phone opens on **Draw**, and has no bar of screens. The **question mark** at the top opens a bar
there: Draw, Move, Settings, Console, Library, Wiring, Upload, Help. Everything except Draw is then
on one long page, in that order, and the names in the bar jump to their part of it. **Draw** goes
back to drawing. With a drawing on the paper, **Upload** opens the screen where it is sized, placed
and started.

The paper stays pinned at the top while the controls scroll under it. When a drawing starts, the
page scrolls to show the paper and as much of the G-code as fits.
