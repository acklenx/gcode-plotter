# G-code reference

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

The plotter understands plain G-code: over USB serial at 115200 baud, from the Console screen, and
in uploaded files. One command per line. Positions are in millimetres from the bottom-left corner
of the drawing area, with Y going up the page.

The Console screen has this same list, searchable, and explains any line you point at.

## Moving

| Command | Words | What it does | Example |
|---|---|---|---|
| `G0` | X Y | Move quickly with the pen as it is | `G0 X20 Y10` |
| `G1` | X Y F | Draw a straight line. F is the speed in mm per minute | `G1 X40 Y10 F300` |
| `G2` | X Y I J  or  R | Clockwise arc to X Y. I J is the centre measured from the start, or give a radius R | `G2 X30 Y20 I10 J0` |
| `G3` | X Y I J  or  R | Anticlockwise arc | `G3 X10 Y20 R10` |
| `G4` | P or S | Wait. P is milliseconds, S is seconds | `G4 S2` |
| `G90` |   | Positions are measured from the drawing area's bottom-left corner (the default) | `G90` |
| `G91` |   | Positions are measured from where the pen is now | `G91` |
| `G20` |   | Use inches for the commands that follow | `G20` |
| `G21` |   | Use millimetres (the default) | `G21` |

## Pen

| Command | Words | What it does | Example |
|---|---|---|---|
| `M3` | S | Pen down. S sets the servo angle for this stroke only | `M3 S85` |
| `M5` |   | Pen up | `M5` |
| `M280` | S | Move the pen servo straight to an angle, to try a height | `M280 S70` |
| `M281` | U D L | Set the pen-up and pen-down angles, and L, how many degrees short of pen down the pen load position is. Follow with M500 to keep them | `M281 U60 D80 L6` |
| `M282` | | Pen load: lower the pen holder to just short of pen down, to clamp a pen resting on a card | `M282` |

## Home and position

| Command | Words | What it does | Example |
|---|---|---|---|
| `G28` | X Y | Find home with the limit switches. Without switches it sets home where the pen is | `G28` |
| `G92` | X Y | Call the current position X Y, without moving. Plain G92 means 0, 0 | `G92 X0 Y0` |
| `M114` |   | Report the position and pen state | `M114` |
| `?` |   | One-line status | `?` |
| `M119` |   | Report the limit switches | `M119` |
| `M211` | S | Soft limits: S1 refuses moves outside the drawing area, S0 allows them | `M211 S1` |
| `M999` |   | Clear an alarm after a limit switch was hit | `M999` |

## Speed

| Command | Words | What it does | Example |
|---|---|---|---|
| `M220` | S | Speed override as a percentage. Acts at once, even while drawing | `M220 S50` |
| `M203` | S | Top speed in mm per second | `M203 S8` |
| `M204` | S | Acceleration in mm per second squared | `M204 S15` |
| `M205` | S | Starting speed in mm per second | `M205 S2.5` |

## Keeping settings

| Command | Words | What it does | Example |
|---|---|---|---|
| `M500` |   | Save the current settings to the plotter so they survive a power cut | `M500` |
| `M501` |   | Load the saved settings again | `M501` |
| `M502` |   | Go back to the factory settings (not kept until M500) | `M502` |
| `M503` |   | Report the settings | `M503` |
| `M92` | X Y | Steps per millimetre for each axis | `M92 X101.2 Y99.5` |

## Machine

| Command | Words | What it does | Example |
|---|---|---|---|
| `M17` |   | Switch the motors on (they hold position) | `M17` |
| `M18` |   | Switch the motors off | `M18` |
| `M112` |   | Emergency stop: acts at once, even in the middle of a move | `M112` |
| `M115` |   | Report the firmware name and version | `M115` |
| `M117` | text | Show a message at the top of this page | `M117 Hello` |
| `M552` |   | Report the Wi-Fi name and address | `M552` |

## In a drawing file

| Command | Words | What it does | Example |
|---|---|---|---|
| `M0` | text | Pause and show the text until Continue is pressed | `M0 Fit the red pen.` |
| `; note` |   | Everything after a semicolon is ignored | `G0 X10 ; go to the start` |
| `( note )` |   | Text in brackets is ignored too | `(outline) G1 X20` |
| `N10` |   | Line numbers at the start of a line are skipped | `N10 G0 X5` |

## Recipes

**Draw a 20 mm square from here**

    G91
    M3
    G1 X20 F300
    G1 Y20
    G1 X-20
    G1 Y-20
    M5
    G90

**Draw a 20 mm circle from here**

    G91
    M3
    G2 X0 Y0 I10 J0 F300
    M5
    G90

**Change the pen-down height and keep it**

    M281 D85
    M500

**Try a pen height without keeping it**

    M280 S85

**Slow a running drawing to half speed**

    M220 S50

**Back to normal speed**

    M220 S100

**Set home where the pen is**

With home in the bottom-left corner. For another corner, give that corner's numbers: top-left
on a 145 x 104 mm area is `G92 X0 Y104`. The Console's ready-made recipe fills in your own.

    G92 X0 Y0

**Lift the pen and go home**

Again for a bottom-left home; for top-left use `G0 X0 Y104` (your area's height).

    M5
    G90
    G0 X0 Y0

**Correct the scale after measuring, and keep it**

    M92 X101.5 Y99.2
    M500

**A complete tiny drawing file**

    G90
    M5
    G0 X10 Y10
    M3
    G1 X30 Y10 F400
    G1 X30 Y30
    G1 X10 Y10
    M5
    G0 X0 Y0

## Things to know

- **Speeds:** `F` is millimetres per minute; `M203` is millimetres per second.
- **Angles** are servo degrees.
- **Temporary until saved:** a setting changed by a command is forgotten at power-off unless you
  send `M500`. The page offers *Save to the plotter* when that is the case.
- **Stop:** `M112`, or the Stop button, acts in the middle of a move and keeps the position.
- **Alarm:** after a limit switch is hit the plotter refuses moves until `M999`.
- **Soft limits:** with `M211 S1` a move outside the drawing area is refused, not clipped.

## Sending a file from a computer

    python3 plot.py drawing.gcode

sends a file over USB, line by line, waiting for each `ok`. Or drop the file on the Upload screen.

A printable one-page version of this list: [cheat-sheet.pdf](cheat-sheet.pdf).
