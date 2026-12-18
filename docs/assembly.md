# Building the plotter (version 5.40)

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

![The finished plotter](img/assembly/step-11.jpg)

**The exciting version.** Build your own drawing robot! In one afternoon a pile of printed parts,
three little motors and a handful of screws becomes a machine that picks up a marker and draws
whatever you dream up: your name in fancy lettering, spirographs, mazes, hearts, a photo of your
dog. You run it from a phone, with no app to install and no internet. Every screw is the same size,
nothing needs glue, and when it is done you made a robot that makes art.

**The plain version.** This is a small pen plotter: two axes on printed racks and gears, three
28BYJ-48 stepper motors, an SG90 servo that lifts the pen, and a Raspberry Pi Pico 2 WH that runs
it and serves its own control page over Wi-Fi. It draws on an area of 149 x 107 mm with a marker
or pen from 5.5 to 19 mm across. Building it takes one to two hours once the parts are printed.
One short soldering job is needed (six header pins joined into a 5 volt splitter); everything
else is M3 x 10 screws and plug-in jumper wires.

Contents: [what you need](#what-you-need) · [before you start](#before-you-start) ·
[screws](#screws) · [the build](#the-build) · [wiring](#wiring) · [first power-up](#first-power-up)

## What you need

### Printed parts: 21 pieces

![The printed parts, with how many of each](img/assembly/parts-printed.jpg)

| Count | Part | Notes |
|---|---|---|
| 1 | Frame | Has "Maker Lab Kids" on the front bar; the letters can print in a second colour |
| 2 | Rack strip, frame | Teeth up, one on each side rail |
| 1 | Rack strip, X rail | Five holes underneath (the frame's have three), for the rail the pen rides on |
| 1 | X rail | Called "Bridge" in the print file |
| 1 | Pen carriage | Rides on the X rail; carries the X motor, the servo and the pen lift |
| 1 + 1 | Y carriage, left and right | A mirrored pair |
| 3 | Gear | All the same |
| 3 | Motor cap | All the same |
| 1 | Pen lift | Printed with a pause, to drop in the M3 nut |
| 1 | Servo bracket | |
| 1 | Pen pins | Two pins on a handle: they hold the pen, with a rubber band |
| 1 | Lift sleeve | Optional: slides on for more pen lift |
| 1 | Driver and Pico plate | The three driver boards lie on it |
| 1 | Driver board bracket | Lies over the boards and holds them down |
| 1 | Pico plate | The Pico presses onto it |

Print file: `7in_complete_v5.40.3mf`, three plates for a 256 mm bed.

- Plate 1: no supports.
- Plate 2 (the three motor caps): supports on.
- Plate 3 (the pen lift): no supports. **Pause the print at 29.0 mm** (before layer 146 at 0.2 mm
  layers), drop an M3 nut into the pocket, and resume.

### Bought parts

![The bought parts, with how many of each](img/assembly/parts-bought.jpg)

| Count | Part | Notes |
|---|---|---|
| 1 | Raspberry Pi Pico 2 WH | The "H" matters: it comes with its header pins soldered on |
| 3 | 28BYJ-48 stepper motor, 5 V | Usually sold together with the driver board below |
| 3 | ULN2003 driver board | Keep the little jumper on each board: it feeds the motor |
| 1 | SG90 servo | With its horn (the arm) and its small screws |
| 34 | M3 x 10 screw | Buy a bag of 50. Any head that takes a hex key or screwdriver; not hex-head bolts |
| 1 | M3 nut | Goes into the pen lift while it prints |
| 20 | Jumper wire, socket to socket | 12 for the motor signals, 3 for ground, 4 for 5 volts, 1 spare. A strip of 40 is plenty |
| 3 | Jumper wire, pin to socket | For the servo's plug |
| 1 | Header strip, 6 pins | Becomes the 5 volt splitter. Needs solder and a soldering iron |
| 1 | Rubber band, small | Holds the pen pins against the pen |
| 1 | Marker or pen | 5.5 to 19 mm across. Dry-erase markers work well |
| 1 | Micro-USB cable | One that carries data, not a charge-only cable |
| 1 | 5 volt USB supply, 2 A or more | A phone charger or power bank. A computer's USB port is often too weak for three motors |
| 4 | Small zip tie | To tidy the motor leads |
| | Paper and tape | |

### Tools

- A hex key or screwdriver to fit your M3 screws, and a short one for the tight places.
- A small cross-head screwdriver for the servo's screws.
- A soldering iron and solder, for the splitter only.

### Software

Nothing to install. You need:

- The firmware file, [`penplotter-pico2w.uf2`](https://github.com/acklenx/gcode-plotter/raw/main/penplotter-pico2w.uf2).
- A phone, tablet or computer with a web browser.

## Before you start

1. **Print the parts**, with the pause on plate 3.
2. **Make the 5 volt splitter.** Solder the six short ends of the header strip together into one
   bar. Every pin is then joined to every other. One wire will bring 5 volts in and up to five
   take it out.
3. **Flash the Pico.** Hold its BOOTSEL button while you plug it into a computer. A drive named
   `RP2350` appears. Copy `penplotter-pico2w.uf2` onto it. The Pico restarts by itself.
4. **Try each motor** on its driver board before building it in, if you can.

## Screws

Every screw in the machine is an **M3 x 10**. There are 34.

If you only have one length, it must be 10 mm. This table shows where another length would also
work, measured in the model with real screws of 8, 10 and 12 mm.

| Where | How many | 8 mm instead | 12 mm instead |
|---|---|---|---|
| Rack strips onto the frame | 6 | Holds, but weakly: 2.4 mm of thread | **No.** It bottoms out in the strip |
| Rack strip onto the X rail | 3 | Holds, but weakly: 2.4 mm of thread | **No.** It bottoms out in the strip |
| X rail, up through each Y carriage's roof | 0 of 2 | Left out: it cannot be reached once the carriage is on the frame | |
| X rail ends, down into the Y carriages | 4 | Fine | **No.** It bottoms out |
| Y stop screws, in the frame's sides | 4 | Fine | **No.** The head ends up where the carriage misses it |
| Motors and their caps | 6 | Weak: about 2 mm of thread | Fine |
| Pen lift | 2 | **No.** Only 1.5 mm of thread | **No.** It bottoms out |
| Servo bracket | 2 | Weak: 2.5 mm of thread | **No.** It bottoms out |
| Rubber band screws, in the pen holder | 2 | Works; less room for the band | Not tried |
| Driver board bracket | 4 | **No.** The rear two do not reach | **No.** It sticks out under the machine |
| Pico plate | 1 | Fine | **No.** It runs into the frame |

Two kinds of screw are not tightened down. They are turned in until they stop, and their heads
are meant to stand out:

- **The four Y stop screws** stop after about 7 mm, with the head 3 mm out. The Y carriages run
  into those heads at the ends of their travel.
- **The two rubber band screws** stop after about 5 mm. The band hooks behind their heads.

With a driver and Pico plate printed from 5.39 or earlier, use an M3 x 6 for the Pico plate's
screw, or stop turning when it gets tight: an M3 x 10 touches the frame there.

## The build

Light blue is what is already built. Orange is what the step adds. Red is that step's screws.

### 1. Rack strip and pen carriage onto the X rail

3 x M3 x 10

![Step 1](img/assembly/step-1.jpg)

1. **Pick the right rack strip.** Turn the three strips over: one has five holes underneath, the
   other two have three. The X rail takes the one with **five**. Keep the other two for the frame.
2. Lay it on the X rail, teeth up. Its groove sits over the ridge on the rail.
3. Put three screws up from underneath, through the rail's three holes. The strip's two holes
   right at its ends stay empty.
4. Slide the pen carriage onto the rail from one end. The tall plate with the big hole is the
   back.

### 2. Servo and its bracket

2 x M3 x 10, 1 of the servo's own small screws

![Step 2](img/assembly/step-2.jpg)

1. Take the horn off the servo for now.
2. Screw the servo's front tab to the bracket with one of the servo's small screws.
3. Slide both onto the front of the carriage, at the right-hand end. The servo's back tab goes
   into the slot in the carriage.
4. Put in the bracket's two screws.

### 3. X gear, motor and cap

2 x M3 x 10

![Step 3](img/assembly/step-4.jpg)

(The picture still shows the pen lift on the carriage. It goes on in the next step, so that it
is not in the way here.)

1. Drop a gear into the carriage from above, its collar toward the back plate, and tip it
   upright so the collar goes into the plate's hole.
2. Line up the flats on the motor's shaft with the slot in the gear, and push the motor in from
   behind, with its wire box up.
3. Put a cap over the motor. Two screws go through the cap's ears and the motor's ears into the
   plate. Stop when they are snug.

### 4. Pins and rubber band screws onto the pen lift

2 x M3 x 10

![Step 4](img/assembly/step-pen-pins.jpg)

Do this on the bench, before the lift goes on the carriage: there is more room.

1. Check that the M3 nut is inside the pen holder, behind its middle hole.
2. Turn a screw into each side of the pen holder until it stops, about 5 mm. The heads stand out.
3. Push the pen pins in through the holder's front.
4. Hook the rubber band behind one screw head, over the pins' handle, and behind the other.

Take the lift off the print bed with care: lift it by the thick post and the pen holder
together. The two thin strips between them are its springs.

### 5. Pen lift

2 x M3 x 10

![Step 5](img/assembly/step-3.jpg)

(The picture still shows the carriage without its motor, and the lift without its pins.)

1. Bring the lift, with its pins and rubber band, onto the front of the carriage at the
   left-hand end. Its finger reaches over the servo.
2. Put in both screws through the thick post.

### 6. Rack strips onto the frame

6 x M3 x 10

![Step 6](img/assembly/step-6.jpg)

1. Lay a rack strip on each side rail of the frame, teeth up. These are the two strips with three
   holes underneath.
2. Turn the frame on its side and put three screws up into each strip.

### 7. Slide the two Y carriages onto the frame

No screws yet. The X rail stays on the bench for now.

![Step 7](img/assembly/step-y-slide.jpg)

**Do this before the stop screws go in.** Once they are in, the carriages cannot get past them.

1. Slide one Y carriage onto each side rail from the back. Their tall plates face each other,
   toward the middle of the machine.
2. Push each one forward until it is fully on its rail.

### 8. The four stop screws

4 x M3 x 10

![Step 8](img/assembly/step-y-stops.jpg)

1. Turn one screw into each of the four holes in the outside of the frame's sides, two on each
   side, until it stops. Do not force it: the head stays 3 mm out.

The picture looks from behind. To take a carriage off the frame again, take out its rear screw
first.

### 9. Y gears, motors and caps

4 x M3 x 10

![Step 9](img/assembly/step-y-motors.jpg)

**Do this before the X rail goes on.** With the rail in place a screwdriver cannot reach the
motor screws next to it.

1. Drop a gear into each Y carriage from above, collar toward the middle of the machine, and tip
   it upright.
2. Push each motor outward from the middle of the machine, wire box down, shaft into the gear.
3. Cap and two screws for each, as on the X motor.

The picture looks from behind.

### 10. X rail onto the two Y carriages

4 x M3 x 10

![Step 10](img/assembly/step-x-rail.jpg)

1. Push both Y carriages back against the rear stop screws, so they are level with each other.
2. Lower the X rail onto the two carriages, in front of the motors, with the pen toward the front
   bar (the one with the name on it). A ridge on each carriage's roof fits the groove under the
   rail and squares it.
3. Put two screws down through each end of the rail.

The two front screws at the rail's ends are also the stops for the pen carriage. To take the pen
carriage off again, take one of them out.

Each Y carriage also has a hole in its roof for a screw up into the rail. In this order of
building it cannot be reached, so it stays empty.

### 11. Driver boards and Pico

5 x M3 x 10

![Step 11](img/assembly/step-9.jpg)

1. Put the driver and Pico plate under the back of the frame, between the Y motors. Its four
   tongues lie in the pockets under the frame's back bar, and its block stands behind the bar.
2. Lay the three driver boards on the plate, lights toward the front, input pins toward the
   back.
3. Lay the bracket over the boards. Put a screw through each of its four corners. They go through
   the bracket and the board; the rear two also go through the frame's back bar into the tongues,
   which is what holds the plate to the frame.
4. Press the Pico onto the two squares on the Pico plate, with its pins pointing through to the
   back.
5. Stand the Pico plate in the slot in the block, and put the last screw in from behind.

### 12. The pen

No screws.

![Step 12](img/assembly/step-10.jpg)

1. Pull the pen pins out a little, against the rubber band.
2. Stand the pen in the holder, its tip about 1 mm above the paper, and let the pins go.

(The picture still shows the pins and the rubber band screws going in. They are already on, from
step 4.)

To change pens, pull the pins out a little, swap, and let go.

The lift sleeve is optional. Without it the pen lifts about 7 mm. Slid onto the lift's finger
with its thin side toward the servo's arm it gives about 8 mm, with its thick side about 9.5 mm.
Start without it.

## Wiring

![Wiring: the Pico, three driver boards, the 5 volt splitter and the servo](img/assembly/wiring.jpg)

The Pico is drawn lying down, seen from its top side with the USB socket on the right, so its
pins point away from you. Pin 1 is then top right and pin 40 bottom right.

The same picture is in the plotter's own page, under **Wiring**.

| Driver board | IN1 | IN2 | IN3 | IN4 | Ground |
|---|---|---|---|---|---|
| Left Y | GP9 (pin 12) | GP8 (pin 11) | GP7 (pin 10) | GP6 (pin 9) | pin 8 |
| Right Y | GP13 (pin 17) | GP12 (pin 16) | GP11 (pin 15) | GP10 (pin 14) | pin 18 |
| X | GP21 (pin 27) | GP20 (pin 26) | GP19 (pin 25) | GP18 (pin 24) | pin 28 |

- **Ribbons go on straight.** Keep each board's four signal wires together as a flat ribbon and
  do not twist it. On the two Y boards IN4 is the pin nearest the Pico's USB socket. On the X
  board, on the other side of the Pico, IN1 is. A ribbon that goes on the other way round does
  no harm: that motor runs backwards, and there is a switch for it under Settings, Calibration.
  If two wires of a ribbon cross, that motor only hums and does not turn.
- **5 volts:** one wire from VBUS (pin 40, the corner pin by the USB socket) to the splitter.
  From the splitter, one wire to the `+` pin of each driver board, and one to the servo's red
  wire.
- **Ground:** each board's `-` pin to any ground pin on the Pico. They are the square pads in the
  picture. The pins in the table are the nearest ones.
- **Servo:** orange to GP22 (pin 29), brown to ground (pin 28 or 38), red to the splitter. Use the
  three pin-to-socket jumpers: their pins go into the servo's plug.
- **Never** put a 5 volt wire on a GP pin or on 3V3 (pin 36).
- Plug each motor into its own driver board. Zip-tie the two Y motors' leads to the tabs beside
  the outer boards.
- The eight pins between the servo's signal (pin 29) and pin 38 stay empty.

The optional splitter sleeve (`5V_splitter_sleeve_v1.0.3mf`) snaps over the splitter and its
plugs, so that nothing bare is left and the plugs cannot pull off.

## First power-up

1. **Before plugging in,** check once more that every board's `+` goes to the splitter.
2. Plug the USB cable into the 5 volt supply. The Pico's light comes on.
3. On your phone, join the Wi-Fi network **PenPlotter** (password `penplotter`) and open
   `http://192.168.4.1`. The phone will say there is no internet: that is expected.
4. Open **Move**. Press an arrow. If a motor runs the wrong way, there are switches for that
   under **Settings, Calibration**: *Reverse X direction*, *Reverse Y direction*, and *Reverse
   the left Y motor only* if the two Y motors fight each other.
5. **Set home.** Drive the pen to the back left corner with the arrows, press **Set home**, then
   **Set Home**. Home is the top-left corner of the drawing.
6. **Set the size.** Drive the pen to the opposite corner, press **Set max**, then **Set Max**.
   For this machine that is about 149 x 107 mm.
7. **Set the pen heights.** With the horn off the servo, press **Pen up**, then push the horn
   onto the servo so that its arm is just under the lift's finger, and fix it with its screw.
   Use the pen angle slider on the Move screen to find the angles where the pen is clear of the
   paper and where it rests on it, and save each with **Save as pen up** and **Save as pen
   down**.
8. Tape a sheet of paper down, open **Draw**, pick something, and press **Draw**.

More: [getting started](getting-started.md), [the screens](screens.md) and
[troubleshooting](troubleshooting.md).

## About this guide

The step pictures are drawn from the 5.40 model. The guide follows that model and the notes made
while it was designed; it has not yet been checked against a full build from start to finish, so
if a step does not match what is in your hands, trust the parts and
[say so](https://github.com/acklenx/gcode-plotter/issues).
