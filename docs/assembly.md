# Building the plotter (version 5.50)

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

![The finished plotter](img/assembly/step-13.jpg)

**The exciting version.** Build your own drawing robot! In one afternoon a pile of printed parts,
three little motors and a handful of screws becomes a machine that picks up a marker and draws
whatever you dream up: your name in fancy lettering, spirographs, mazes, hearts, a photo of your
dog. You run it from a phone, with no app to install and no internet. Every screw is the same size,
nothing needs glue, and when it is done you made a robot that makes art.

**The plain version.** This is a small pen plotter: two axes on printed racks and gears, three
28BYJ-48 stepper motors, an SG90 servo that lifts the pen, and a Raspberry Pi Pico 2 WH that runs
it and serves its own control page over Wi-Fi. It draws on an area of 145 x 104 mm with a marker
or pen from 5.5 to 19 mm across. Building it takes one to two hours once the parts are printed.
One short soldering job is needed (six header pins joined into a 5 volt splitter); everything
else is M3 x 10 screws and plug-in jumper wires.

Contents: [what you need](#what-you-need) · [before you start](#before-you-start) ·
[screws](#screws) · [the build](#the-build) · [wiring](#wiring) · [first power-up](#first-power-up)

## What you need

### Printed parts: 21 pieces

The print file has 26: three more pen pin lengths to choose from, and two optional upright Pico
mounts.

![The printed parts, with how many of each](img/assembly/parts-printed.jpg)

The colours are the ones in the picture of the finished machine and in the steps. They only tell
the parts apart: print in any colour you like.

| Count | Part | Notes |
|---|---|---|
| 1 | Frame | Has "Maker Lab Kids" on the front bar; the letters can print in a second colour |
| 3 | Rack strip | All the same: one on each side rail of the frame, one on the X rail |
| 1 | X rail with keel | A bar with a deep keel under it that keeps it from twisting. A groove in each end of the keel fits a rib on a Y carriage |
| 1 | Pen carriage | Rides on the X rail. Its back leg goes down behind the rail and its apron down the front of the keel, hooked under it. Carries the X motor, the servo and the pen lift |
| 1 + 1 | Y carriage, left and right | A mirrored pair. Each has a cutout on top that the X rail's end sits in, and a rib on its inner face for the keel's groove |
| 3 | Gear | All the same |
| 1 | Motor cap, X motor | Two ears. Its round wall comes down over the edge of the motor's base |
| 1 + 1 | Motor cap, Y motor left and right | One ear each, a mirrored pair |
| 1 | Pen lift | Printed with a pause, to drop in the M3 nut. A pad at the bottom of its back rests on the pen carriage's apron |
| 1 | Servo bracket | |
| 1 | Pen pins | Two pins on a handle: they hold the pen, with a rubber band. Four lengths are printed: fit the one for your pen (step 12) |
| 1 | Lift sleeve | Optional: slides on for more pen lift |
| 1 | Driver and Pico plate | The three driver boards lie on it |
| 1 | Driver board bracket | Lies over the boards and holds them down |
| 1 | Pico plate | The Pico presses onto it |
| (1) | Upright Pico mount | Optional, two styles: with side walls or without. Either one takes the Pico plate's place and stands the Pico on its end, USB socket up |

Print file: `7in_complete_v5.50.3mf`, four plates for a 256 mm bed. Each plate has a flat label
on it saying how to print it; delete the label in the slicer if you do not want it. Turn the slicer's own supports **off** for all four.

- Plate 1: the frame, rack strips, gears, electronics plates, servo bracket, sleeve and pen pins.
  Nothing special.
- Plate 2: the X rail, the pen carriage, both Y carriages and the three motor caps. Each brings
  its own supports, printed with it as a second part, 0.3 mm from the part: two blocks under the
  rail's ends, a tube under the pen carriage's apron, a fin under each Y carriage's rear wall and
  its rib, and a column under each motor cap's ear. **Break them all off after printing**,
  before you build.
- Plate 3: the pen lift. **Pause the print at 29.0 mm** (before layer 146 at 0.2 mm layers),
  drop an M3 nut into the pocket, and resume.
- Plate 4: the two optional upright Pico mounts. Print one, or neither.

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

1. **Print the parts**, with the pause on plate 3, and break the supports off the parts of
   plate 2.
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
| Rack strip onto the X rail, up through the keel | 3 | Holds, but weakly: 2.4 mm of thread | **No.** It bottoms out in the strip |
| X rail ends, from behind through each Y carriage's wall | 2 | Not measured: use 10 mm | Not measured: use 10 mm |
| X rail ends, down in front into the Y carriages | 2 | Fine | **No.** It bottoms out |
| Y stop screws, in the frame's sides | 4 | Fine | **No.** The head ends up where the carriage misses it |
| X motor and its cap | 2 | Weak: about 2 mm of thread | Fine |
| Y motors: through the cap's ear | 2 | Weak: about 2 mm of thread | Fine |
| Y motors: on the bare ear next to the X rail | 2 | Not measured: use 10 mm | Not measured: use 10 mm |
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

Each printed part has one colour, the same on the finished machine at the top, in the parts list
and in the step that fits it. Light blue is a printed part that is already built. Red is that
step's screws; a screw from an earlier step is blue-grey. Where a screw cannot be seen from the
front, a small second picture in the corner shows it.

### 1. Rack strip and pen carriage onto the X rail

3 x M3 x 10

![Step 1](img/assembly/step-1.jpg)

1. Take any one of the three rack strips: they are the same. Lay it on the X rail, teeth up. Its
   groove sits over the ridge on the rail.
2. Put three screws up from underneath, through the three holes in the keel. The holes are wide
   enough for the screw's head: the screwdriver goes up the hole after it.
3. Check that the supports are off: the two blocks under the rail's ends, and the tube under the
   pen carriage's apron.
4. Slide the pen carriage onto the rail from one end. Its back leg goes down behind the rail,
   and its apron down the front of the keel, with the apron's lip under the keel's bottom edge.
   The tall plate with the big hole is the back.

The apron's lip is why this comes first: the carriage hooks under the keel, so it can only go on
or come off at an end of the rail. Once the rail is screwed to the Y carriages (step 10), the
pen carriage can only come off again after the rail is taken off them.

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

![Step 3](img/assembly/step-3.jpg)

1. Drop a gear into the carriage from above, its collar toward the back plate, and tip it
   upright so the collar goes into the plate's hole.
2. Line up the flats on the motor's shaft with the slot in the gear, and push the motor in from
   behind, with its wire box up. Its face and ears drop into a shallow seat in the plate.
3. Break the two support columns off the two-ear cap, and put the cap over the motor. Its round
   wall comes down over the edge of the motor's base. Two screws go through the cap's ears and
   the motor's ears into the plate. Stop when they are snug.

### 4. Pins and rubber band screws onto the pen lift

2 x M3 x 10

![Step 4](img/assembly/step-4.jpg)

Do this on the bench, before the lift goes on the carriage: there is more room.

1. Check that the M3 nut is inside the pen holder, behind its middle hole.
2. Turn a screw into each side of the pen holder until it stops, about 5 mm. The heads stand out.
3. Push the pen pins in through the holder's front.
4. Hook the rubber band behind one screw head, over the pins' handle, and behind the other.

Take the lift off the print bed with care: lift it by the thick post and the pen holder
together. The two thin strips between them are its springs.

### 5. Pen lift

2 x M3 x 10

![Step 5](img/assembly/step-5.jpg)

1. Bring the lift, with its pins and rubber band, onto the front of the carriage at the
   left-hand end. Its finger reaches over the servo.
2. Put in both screws through the thick post.

Two places guide the lift's moving block: a pad on the carriage's front presses lightly on its
back, and lower down the pad at the bottom of the block's back rests on the carriage's apron.
If the pen later lifts slowly or sticks, look at those two first.

### 6. Rack strips onto the frame

6 x M3 x 10

![Step 6](img/assembly/step-6.jpg)

1. Lay a rack strip on each side rail of the frame, teeth up.
2. Turn the frame on its side and put three screws up into each strip.

### 7. Slide the two Y carriages onto the frame

No screws yet. The X rail stays on the bench for now.

![Step 7](img/assembly/step-7.jpg)

**Do this before the stop screws go in.** Once they are in, the carriages cannot get past them.

1. Check that the supports are broken off each Y carriage: the fin on its top and the one beside
   its rib.
2. Slide one Y carriage onto each side rail from the back. Their tall plates face each other,
   toward the middle of the machine.
3. Push each one forward until it is fully on its rail.

### 8. The four stop screws

4 x M3 x 10

![Step 8](img/assembly/step-8.jpg)

1. Turn one screw into each of the four holes in the outside of the frame's sides, two on each
   side, until it stops. Do not force it: the head stays 3 mm out.

The picture looks from behind. To take a carriage off the frame again, take out its rear screw
first.

### 9. Y gears, motors and caps

4 x M3 x 10

![Step 9](img/assembly/step-9.jpg)

**Do this before the X rail goes on.** With the rail in place a screwdriver cannot reach the
motor screws next to it.

1. Drop a gear into each Y carriage from above, collar toward the middle of the machine, and tip
   it upright.
2. Push each motor outward from the middle of the machine, wire box down, shaft into the gear.
   Its face and both ears drop into a seat in the plate, so the motor cannot turn.
3. Break the support column off each one-ear cap. Put the caps on: the left cap on the left
   motor, the right cap on the right. The
   cap's ear lies on the motor's **rear** ear, the one away from where the X rail will sit. If
   the ear comes out at the front, it is the other motor's cap.
4. Rear screw: through the cap's ear and the motor's ear.
5. Front screw: through the motor's bare metal ear alone. There is no cap ear there, to leave
   room for the pen carriage.

The picture looks from behind.

### 10. X rail onto the two Y carriages

4 x M3 x 10

![Step 10](img/assembly/step-10.jpg)

1. Push both Y carriages back against the rear stop screws, so they are level with each other.
2. Lower the X rail onto the two carriages, in front of the motors, with the pen toward the front
   bar (the one with the name on it). Each end of the rail drops into the cutout on its Y
   carriage: a tall wall behind it, a low wall in front. At the same time the groove in each end
   of the keel comes down over the rib on the Y carriage's inner face. If the rail will not go
   right down, a rib is not in its groove: lift it and try again.
3. **From behind:** one screw at each end, through the hole in the tall wall and into the back
   of the rail. A groove along the carriage's top guides the screwdriver past the motor.
4. **From above:** one screw at each end, down through the rail's front corner into the Y
   carriage.

![Step 10, one end of the rail close up](img/assembly/step-10b.jpg)

The close-up shows the rail in place with its four screws drawn out, and nothing else.

The two screws from above are also the stops for the pen carriage. Because its apron hooks under
the keel, the pen carriage does not come off by taking one of them out: take all four screws
out, lift the rail off the Y carriages, and slide the carriage off an end.

The ribs carry the rail's twist into the Y carriages, which is what keeps the pen from rocking.

### 11. Driver boards and Pico

5 x M3 x 10

![Step 11](img/assembly/step-11.jpg)

1. Put the driver and Pico plate under the back of the frame, between the Y motors. Its four
   tongues lie in the pockets under the frame's back bar, and its block stands behind the bar.
2. Lay the three driver boards on the plate, lights toward the front, input pins toward the
   back.
3. Lay the bracket over the boards. Put a screw through each of its four corners. They go through
   the bracket and the board; the rear two also go through the frame's back bar into the tongues,
   which is what holds the plate to the frame.
4. **On the bench, not in the machine:** press the Pico onto the two squares on the Pico plate,
   with its pins pointing through to the back. Once the plate stands in its slot there is no room
   to bring the Pico onto it: its pins have to start about 9 mm in front of where they end up,
   where the driver boards are. The squares' crush ribs are meant to be tight; if they are too
   tight, shave them a little with a knife.
5. Push the X rail to the front, lower the plate with the Pico on it straight down into the slot
   in the block, and put the last screw in from behind.

Optional: an upright Pico mount (plate 4) goes in the same slot with the same screw, in place of
the Pico plate. The Pico slides down into it from the top, USB socket up, and the jumpers plug
on from behind as before.

### 12. The pen

No screws.

![Step 12](img/assembly/step-12.jpg)

1. Fit the pen pins that suit your pen. Shorter pins only reach thicker pens, and stand out
   less:

   | Pins | Pens |
   |---|---|
   | 18.8 mm | 5.5 to 19 mm |
   | 14.1 mm | 10 to 19 mm |
   | 9.4 mm | 14 to 19 mm |
   | 4.7 mm | 18 and 19 mm |

2. Pull the pen pins out a little, against the rubber band.
3. Stand the pen in the holder, its tip about 1 mm above the paper, and let the pins go.

To change pens, pull the pins out a little, swap, and let go.

The lift sleeve is optional. Without it the pen lifts about 7 mm. Slid onto the lift's finger
with its thin side toward the servo's arm it gives about 8 mm, with its thick side about 9.5 mm.
Start without it.

## Wiring

![Wiring: the Pico, three driver boards, the 5 volt splitter and the servo](img/assembly/wiring.jpg)

The Pico is drawn standing on its end, USB socket up, seen from its top side, so its pins point
away from you. Pin 1 is then top left and pin 40 top right. The X board is at the top of the
Pico's left edge, the left Y board below it, and the right Y board on its right edge.

The same picture is in the plotter's own page, under **Wiring**.

| Driver board | IN1 | IN2 | IN3 | IN4 | Ground |
|---|---|---|---|---|---|
| X | GP9 (pin 12) | GP8 (pin 11) | GP7 (pin 10) | GP6 (pin 9) | pin 8 |
| Left Y | GP13 (pin 17) | GP12 (pin 16) | GP11 (pin 15) | GP10 (pin 14) | pin 18 |
| Right Y | GP21 (pin 27) | GP20 (pin 26) | GP19 (pin 25) | GP18 (pin 24) | pin 28 |

A plotter set up before 23 December 2026 keeps the earlier wiring (X on GP21–GP18, right Y on GP13–GP10, left Y on GP9–GP6) until **Wiring** is changed under Settings, Calibration; the plotter's own Wiring screen always shows the one it is set to.

- **Ribbons go on straight.** Keep each board's four signal wires together as a flat ribbon and
  do not twist it. On the X and left Y boards IN4 is the pin nearest the Pico's USB socket. On
  the right Y board, on the other side of the Pico, IN1 is. A ribbon that goes on the other way round does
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
3. On your phone, join the Wi-Fi network whose name begins with **PenPlotter** (it has no password) and open
   `http://192.168.4.1`. The phone will say there is no internet: that is expected.
4. Open **Move**. Press an arrow. If a motor runs the wrong way, there are switches for that
   under **Settings, Calibration**: *Reverse X direction*, *Reverse Y direction*, and *Reverse
   the left Y motor only* if the two Y motors fight each other.
5. **Set home.** Drive the pen to the back left corner with the arrows, press **Set home**, then
   **Set Home**. Home is the top-left corner of the drawing.
6. **Set the size.** Drive the pen to the opposite corner, press **Set max**, then **Set Max**.
   For this machine that is about 145 x 104 mm. Do not set it larger: the pen carriage needs the
   last few millimetres at each end.
7. **Set the pen heights.** With the horn off the servo, press **Pen up**, then push the horn
   onto the servo so that its arm is just under the lift's finger, and fix it with its screw.
   Use the pen angle slider on the Move screen to find the angles where the pen is clear of the
   paper and where it rests on it, and save each with **Save as pen up** and **Save as pen
   down**.
8. Tape a sheet of paper down, open **Draw**, pick something, and press **Draw**.

More: [getting started](getting-started.md), [the screens](screens.md) and
[troubleshooting](troubleshooting.md).

## Upgrading an earlier version 5

From 5.39 to 5.47, the parts that change are the X rail, the pen carriage, both Y carriages, the
pen lift and the motor caps. They only work together. Everything else stays: the frame with its
rack strips, the electronics, the servo on its bracket, the gears, the motors and the pen pins.

- Print **plates 2 and 3** of `7in_complete_v5.50.3mf`. Plate 2 has the X rail, the pen
  carriage, both Y carriages and the three motor caps; plate 3 the pen lift.
- From 5.46 or 5.47 the Y motor caps have not changed, so you can leave those two out. The new X
  motor cap's longer wall is only for looks: keep your old one if you like.
- From 5.39 a new driver and Pico plate is optional (plate 1). With the 5.39 one, the Pico
  plate's screw must be an M3 x 6, or stop turning it when it gets tight.
- **Do not use the 5.42, 5.43 or 5.48 files.** In 5.42 and 5.43 the X rail has feet wider than
  the pen carriage's band, so the carriage cannot be put on. In the 5.48 file the printed
  supports of plate 2 are in the wrong place.
- Take off the X rail, the pen carriage's parts and both Y carriages (their rear stop screws come
  out first). Then follow the steps from 1 with the new parts, skipping what is already done. The
  X rail's rack strip moves over to the new rail; its screws now go up through the keel.
- Set home and max again, as in first power-up.

## About this guide

The step pictures are drawn from the 5.50 model. Version 5.50 has been checked in the model only:
each part touches the others where it should and nowhere else, all along the travel, with the
pen up and down. It has not been printed or built yet. The guide follows that model and the notes made
while it was designed; it has not yet been checked against a full build from start to finish, so
if a step does not match what is in your hands, trust the parts and
[say so](https://github.com/acklenx/gcode-plotter/issues).
