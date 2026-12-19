# Backlash

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

Backlash is the slack in a drive. When an axis turns round, the motor turns a little before the
pen follows, because the gear has to cross the gap between the rack's teeth and the motor's own
gears have play. On paper it shows as circles that do not close, shapes whose left and right
halves do not meet, and filled areas with ragged edges.

The plotter can take the slack up: every time an axis turns round, it turns the motor that much
further before it counts the pen as moving. It needs to know how much slack there is, on each
axis. **Measure backlash** finds out.

## What you need

- Home set, and the plotter idle.
- A plotter that does not stall: run [Calibrate speed](speed.md) first.
- Fresh paper, taped down.
- A fine pen. A thick marker hides the small differences the test relies on.
- A drawing area of at least 75 x 42 mm.

## How to run it

1. Open **Settings**, **Calibration**, and press **Measure backlash**.
2. Press **Draw round 1**. The plotter draws two rows of short line pairs in the bottom-left of
   the drawing area: one row lying across (for X) and one standing up (for Y).
3. Look at each row. Every pair is two short lines, end to end. In one pair the two lines make a
   single straight line; in the others the second line is stepped to one side. Count the pairs
   from the one with the longest line, which is 0. The pair with the medium line is 5, and the
   last is 10.
4. Choose that pair for X and for Y in the box on screen, and press **Use these**. The plotter
   saves the two numbers.
5. Press **Draw round 2**. It tests again, beside round 1, with the slack now taken up and in
   finer steps. This time the pair that lines up should be near the middle. Choose again.
6. A third round checks the result: pair 5 should line up on both rows. Press **Finish** when it
   does.

**Give up** at any point puts the numbers back as they were.

## What the rounds measure

| Round | Compensation while drawing | Each pair differs by | Covers |
|---|---|---|---|
| 1 | Off | 0.1 mm | 0 to 1.0 mm of slack |
| 2 and 3 | On, with what has been found | 0.04 mm | 0.2 mm either side of it |

In a pair, the first line is drawn after the pen arrived from the low side. The second is drawn
after the pen went past and came back, and it is asked for a little short of the first: by
nothing in pair 0, by one step more in each pair after it. Where that amount equals the slack,
the two lines meet.

## If it does not come out

- **The last pair of round 1 is the best one.** The slack is 1 mm or more. That is worth fixing
  in the mechanics first: a gear loose on its shaft, or a rack too far from its gear.
- **No pair lines up, or two rows of a round disagree wildly.** A motor is losing steps. Fix that
  first (see [troubleshooting](troubleshooting.md)): backlash cannot be measured on a plotter
  that skips.
- **The best pair is between two.** Choose either. Round 2 settles it.

## The numbers

The results are **Backlash, X** and **Backlash, Y** under Settings, Calibration, in millimetres.
You can type them by hand; 0 turns the compensation off. The plotter does nothing on an axis'
first move after it is switched on, because it cannot know which side the slack is on.
