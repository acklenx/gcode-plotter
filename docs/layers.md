# Layers, arranging and undo

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

A drawing is a stack of layers, drawn first to last. Every sketch, piece of text, pattern, photo
tracing and uploaded file is a layer with a thumbnail beside the paper.

![Layers](img/draw-text.png)

## Working with one layer

| To | Do this |
|---|---|
| Select | Click its thumbnail, or its lines on the paper |
| Let go | Click the thumbnail again, or press Esc |
| Move | Drag inside its box; arrow keys nudge 1 mm, 5 mm with Shift |
| Resize | Drag a corner of its box |
| Change it | Select it: the tool that made it comes back with its words or sliders |
| Recolour | The colour dot in the layer strip |
| Draw it earlier or later | Drag the thumbnail, or use the up and down arrows |
| Delete | The bin, or the Delete key |
| Start another | **New layer** (the plus), then draw or type |
| Swap pens after it | **Pen change** (the pause sign) adds a stop after the selected layer |

## Several layers

Ctrl-click adds a layer to the selection; Shift-click selects a run. This works on the thumbnails
and on the paper. Dragging one moves them all.

## Show and hide

The eye in the layer tools opens four buttons: **Show**, **Hide**, **Show all** and **Hide all**.
Show and Hide act on the selected layers.

A hidden layer stays in the drawing: it is still in the strip, faded, with a line through its
picture. It is off the paper, it is left out of the size and the time, and **the plotter does not
draw it**. So to draw one layer at a time, hide the others. Hidden layers are saved with the
drawing, and Undo takes a hide or a show back. With every layer hidden there is nothing to draw,
and the Draw button says so.

A group is shown or hidden as one.

## Arrange

The Arrange button in the layer strip opens a box with the other controls.

![Arrange](img/arrange.png)

| Group | Buttons |
|---|---|
| Line up with *each other* or *the paper* | Left, Centre, Right, Top, Middle, Bottom |
| Space out *across* or *up and down* | Evenly (outer two stay put), Fill the paper, Spread out (+3 mm), Pull together (−3 mm), Touching, Overlap (a quarter) |
| More | Same width, Same height, Centre on paper, Duplicate, Group, Ungroup, Copy, Paste below |

Each button has a picture of what it does. **With a mouse, rest the pointer on a button to try
it:** the paper shows the result at once. Move away and everything goes back; click and it stays.

![Trying Left](img/arrange-trying.png)

## Undo and redo

The two arrows above the paper, or **Ctrl+Z** and **Ctrl+Shift+Z** (or **Ctrl+Y**). Every change
to the drawing is a step: adding, moving, resizing, arranging, recolouring, grouping, deleting,
pasting, retyping. The last 60 steps are kept until the page is closed. While typing in a box, the
keys undo the typing instead.

## Copy and paste

Ctrl+C, Ctrl+X, Ctrl+V, or the buttons in Arrange. A paste goes directly below the selected layer
in the stack. Copies can be pasted into another tab or window of the app. Ctrl+D duplicates.

## Groups

Select two or more layers and press **Group** (Ctrl+G). The group is then selected, moved,
resized, lined up, recoloured, copied and deleted as one. Its thumbnail shows the count, as in
"Hello (3)". Groups can hold groups. **Ungroup** (Ctrl+Shift+G) opens a group one level.

## Saving and sharing

- **Save** (Upload) keeps the drawing, with every layer, in the Library.
- **Share the drawing (all layers)** makes a `.plot.json` file. Opening it anywhere brings every
  layer back, still editable.
- **Export G-code** saves exactly what would be sent to the plotter.
- **A link to a view**: the page address records the screen, the window layout, the Draw tool and
  the last control clicked. Send it and it opens the same way with that control flashing.
