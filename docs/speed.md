# Speed calibration

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

Every plotter has a speed above which a motor stalls: it buzzes, stops turning, and the drawing
is lost. The speed depends on the motors, the supply, and how freely the racks run. **Calibrate
speed** finds it for your plotter and sets the top speed and acceleration with a margin.

The plotter cannot feel a stall, so you tell it: you press **It stalled**. The test is built so
that how quickly you press does not matter.

## Before you start

- Set home, and park the pen there.
- Lift the pen out, or cap it. Nothing is drawn.
- Clear the wires: the pen travels the whole area, fast.
- Set the drawing area to the whole travel (**Set max** on the Move screen), so the whole rack
  is tested.
- Run this before [Measure backlash](backlash.md): a plotter that stalls cannot be measured.

Allow about 25 minutes, and about 10 more for the rail map. Most of it is the two top speed
stages: each step runs the whole travel there and back.

## One stage, or all of them

**Calibrate speed** opens a menu. **Everything, in order** runs the whole calibration. Each
other button runs one stage alone: top speed for X or for Y, acceleration for X or for Y, the
check, or the rail map for X or for Y. What a single stage finds is added to what is already
known for this plotter; the rest is kept.

The four boxes above the buttons say where each test starts: the top speed test for X and for Y,
the acceleration test, and the speed the rail map tests each zone from. They are filled in from
the last calibration. Raise them to skip speeds you know are fine.

While a stage runs there are three buttons:

- **It stalled**: the answer.
- **Restart this step**: begins the same stage again from its start, for when something went
  wrong that was not a stall (a wire caught, you were not watching). Nothing is recorded.
- **Give up**: ends the calibration and puts the speeds back as they were.

After a single stage that changes the top speed or acceleration, it shows what it worked out
and asks whether to save it to the plotter. A rail map changes no setting.

**To chase one bad place on a rack:** type a speed a little under where it stalls into *Rail map
tests each zone from*, and press **Rail map, X** (or Y). Only that axis' zones are run.

## What it does, in order

| Stage | What moves | What you do |
|---|---|---|
| 1. Reference | The pen is driven gently into the stops at the home corner | Nothing. The motors buzz for a few seconds: that is expected |
| 2. Top speed, rough | X runs its whole travel and back, faster each time (20 % steps). Then Y | Press **It stalled** when it does |
| 3. Top speed, exact | The same axis again, from two steps below, in 5 % steps, with a pause after each step | Press again. A press during a step or the pause after it counts for that step |
| 4. Acceleration | Short strokes at the new top speed, starting and stopping harder each step, with pauses. X, then Y | Press when it stalls |
| 5. Check | Both axes together, corner to corner and round the edge, twice | Press if it stalls: the numbers are lowered and it runs again |
| 6. Rail map (optional) | Each axis in zones of about 20 mm, each pushed up to 1.6 times the safe speed | Press when a zone stalls |

After every stall the plotter drives back to the stops by itself, so it always knows where it
is. After a stall it cannot know how far it has to go, so it pushes for the whole travel and the
motor buzzes against the stop for the rest: up to half a minute. With limit switches fitted it uses those instead.

The order matters. Top speed is found with a gentle acceleration, so that the acceleration
cannot be what stalls it. Acceleration is then found at that top speed. Both are checked
together, because a diagonal move asks more of the supply than either axis alone.

## What it saves

- **Top speed:** 80 % of the fastest step that did not stall, on the slower axis.
- **Acceleration:** 70 % of the hardest step that did not stall, on the weaker axis.
- **Drawing speed and start speed** are lowered if they were above what the new top speed allows.

The result is shown under Settings, Speed, as a sentence and as a picture, and the next run
starts from it rather than from the beginning. In the picture each axis has a bar as long as the
fastest step that did not stall, a red mark where it stalled, and a dashed line at what was saved,
for top speed and for acceleration. If the rails were mapped there is a strip for each axis, zone
by zone from home: green where nothing stalled, amber where it did, red for the worst zone, each
with the speed it stalled at.

When it finishes, the pen stands 3 mm clear of the stops at the home corner, and that place is
home. If your home was somewhere else, set it again.

**Give up** at any point puts the speeds back as they were. Set home again afterwards.

## The rail map

A rack is rarely the same all the way along: a tight place stalls first. The map tests each zone
on its own and lists the ones that stalled, with the speed at which they did, measured from
home. Use it to find what to fix: a rack strip that bows toward its gear, a screw head that rubs,
a wire that drags at one end.

The top speed it saved already allows for the tightest place, because the top speed test runs
the whole travel.

## If it does not come out

- **It stalls on the very first step, again and again.** Something is wrong that speed will not
  cure: see [troubleshooting](troubleshooting.md). A missing motor wire does exactly this.
- **It never stalls.** The result says "no stall up to" the fastest speed the test could reach
  in your drawing area. That is a good answer.
- **One Y motor stalls and the other carries on.** That still counts: press. The trip back to
  the stops squares the bridge again.
