#!/usr/bin/env python3
"""Draws docs/wiring.svg: Pico 2 WH on a mini breadboard, three ULN2003 drivers (X, and one for each Y motor), SG90."""
W, H = 1600, 905
INK = "#1f2d3d"
RED, BLK, BLUE, GOLD, GRN, PUR, ORG = "#c62828", "#1c1c1c", "#1f5fb4", "#b8861b", "#2e8b57", "#7b3fa0", "#e06a10"
IN = [BLUE, GOLD, GRN, PUR]
TEAL = "#0f8f8c"

P = 31                                   # hole pitch
COL = {c: 420 + i * P for i, c in enumerate("abcde")}
COL.update({c: COL["e"] + 3 * P + i * P for i, c in enumerate("fghij")})
ROW0 = 222
def ry(r): return ROW0 + (r - 1) * P

LEFT = ["GP0", "GP1", "GND", "GP2", "GP3", "GP4", "GP5", "GND", "GP6", "GP7", "GP8", "GP9", "GND",
        "GP10", "GP11", "GP12", "GP13", "GND", "GP14", "GP15"]
RIGHT = ["VBUS", "VSYS", "GND", "3V3EN", "3V3", "VREF", "GP28", "AGND", "GP27", "GP26", "RUN", "GP22",
         "GND", "GP21", "GP20", "GP19", "GP18", "GND", "GP17", "GP16"]
# row -> colour for the pins we use
USE_L = {3: BLK, 4: TEAL, 5: TEAL, 8: BLK, 9: IN[3], 10: IN[2], 11: IN[1], 12: IN[0], 13: BLK, 14: IN[3], 15: IN[2], 16: IN[1], 17: IN[0]}
USE_R = {1: RED, 2: RED, 3: BLK, 12: ORG, 13: BLK, 14: IN[0], 15: IN[1], 16: IN[2], 17: IN[3]}

o = []
def add(s): o.append(s)
def text(x, y, s, size=16, fill=INK, weight="normal", anchor="start", extra=""):
    add(f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" font-weight="{weight}" text-anchor="{anchor}" {extra}>{s}</text>')
def pill(cx, cy, w, h, fill, label, sub=None, size=15, stroke="#fff", fg="#fff"):
    add(f'<rect x="{cx-w/2}" y="{cy-h/2}" width="{w}" height="{h}" rx="{min(h/2,11)}" fill="{fill}" stroke="{stroke}" stroke-width="2"/>')
    if sub:
        text(cx, cy - 1, label, size, fg, "bold", "middle")
        text(cx, cy + size - 1, sub, size - 3, fg, "normal", "middle")
    else:
        text(cx, cy + size * 0.36, label, size, fg, "bold", "middle")
def wire(d, color):
    add(f'<path d="{d}" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/>')
    add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="6.5" stroke-linecap="round"/>')
def plug(x, y, color):
    add(f'<circle cx="{x}" cy="{y}" r="9.5" fill="{color}" stroke="#fff" stroke-width="2.5"/><circle cx="{x}" cy="{y}" r="3.6" fill="#fff"/>')
def curve(x1, y1, x2, y2, bend=0.5):
    dx = (x2 - x1) * bend
    return f"M{x1},{y1} C{x1+dx},{y1} {x2-dx},{y2} {x2},{y2}"

add(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Liberation Sans, Arial, Helvetica, sans-serif">')
add(f'<rect width="{W}" height="{H}" fill="#fff"/>')
text(70, 92, "Pen plotter: match each wire to its Pico pin", 62, INK, "bold")

# ---- breadboard (17 rows) ----
bx0, bx1 = COL["a"] - 34, COL["j"] + 42
by0, by1 = ROW0 - 62, ry(17) + 20
add(f'<rect x="{bx0}" y="{by0}" width="{bx1-bx0}" height="{by1-by0}" rx="12" fill="#f4efe4" stroke="#cfc8b8" stroke-width="3"/>')
for c, x in COL.items():
    text(x, ROW0 - 26, c, 21, INK, "bold", "middle")
for r in range(1, 18):
    for c, x in COL.items():
        add(f'<circle cx="{x}" cy="{ry(r)}" r="5" fill="#9a968c"/>')
    text(COL["a"] - 19, ry(r) + 5, r, 13, "#555", "normal", "middle")
    if r not in USE_R:
        text(COL["j"] + 27, ry(r) + 5, r, 13, "#555", "normal", "middle")

# ---- Pico ----
px0, px1 = COL["c"] - 18, COL["h"] + 18
py0, py1 = ROW0 - 20, ry(20) + 20
add(f'<rect x="{px0}" y="{py0}" width="{px1-px0}" height="{py1-py0}" rx="9" fill="#1f7a3e" stroke="#15572c" stroke-width="3"/>')
mx = (px0 + px1) / 2
add(f'<rect x="{mx-30}" y="{py0-12}" width="60" height="50" rx="5" fill="#c9ced6" stroke="#8d939c" stroke-width="2"/>')
add(f'<rect x="{mx-20}" y="{py0-6}" width="40" height="9" rx="2" fill="#6b7078"/>')
add(f'<rect x="{mx-42}" y="{ry(9)-10}" width="84" height="84" rx="6" fill="#1b1b1b"/>')
text(mx, ry(10) + 22, "RP2350", 13, "#8a8a8a", "bold", "middle")
add(f'<rect x="{mx-40}" y="{ry(15)}" width="80" height="112" rx="5" fill="#c9ced6" stroke="#8d939c" stroke-width="2"/>')
text(mx, ry(17) + 6, "Wi-Fi", 14, "#5a6068", "bold", "middle")
text(mx, ry(6) - 3, "Pico", 17, "#d7f0dd", "bold", "middle")
text(mx, ry(6) + 16, "2 WH", 17, "#d7f0dd", "bold", "middle")
for i in range(20):
    r = i + 1
    for side, names, use, x, anchor, dx in (("L", LEFT, USE_L, COL["c"], "start", 17), ("R", RIGHT, USE_R, COL["h"], "end", -17)):
        name, col = names[i], use.get(r)
        sq = name in ("GND", "AGND")
        fill = col or "#b9c3bb"
        if sq:
            add(f'<rect x="{x-7.5}" y="{ry(r)-7.5}" width="15" height="15" fill="{fill}" stroke="#fff" stroke-width="2"/>')
        else:
            add(f'<circle cx="{x}" cy="{ry(r)}" r="7.5" fill="{fill}" stroke="#fff" stroke-width="2"/>')
        if col:
            w = 15 + 10.5 * len(name)
            cx = x + (dx + w / 2 if side == "L" else dx - w / 2)
            pill(cx, ry(r), w, 23, col, name, size=14)
        else:
            text(x + dx, ry(r) + 5, name, 13.5, "#a9d3b4", "normal", anchor)
# overhang note
add(f'<path d="M{bx0+6},{ry(19)} h{COL["c"]-bx0-34}" stroke="#7a8794" stroke-width="2" stroke-dasharray="5 5" fill="none"/>')
text(bx0 - 6, ry(19) + 25, "these 3 rows hang", 15, "#5b6775", "normal", "middle")
text(bx0 - 6, ry(19) + 43, "off the end: not used", 15, "#5b6775", "normal", "middle")

# ---- component boxes ----
def box(x, y, w, h, title, sub, tags, side):
    """tags: list of (label, colour, yoffset). Returns {label: (x, y)} wire ends."""
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="#1b3350"/>')
    add(f'<rect x="{x+ (62 if side=="R" else 14)}" y="{y+14}" width="{w-76}" height="{h-28}" rx="6" fill="#0f1c2e" stroke="#2f4a6b" stroke-width="2"/>')
    cx = x + (62 if side == "R" else 14) + (w - 76) / 2
    text(cx, y + h / 2 - 4, title, 19, "#8fb4e6", "bold", "middle")
    text(cx, y + h / 2 + 18, sub, 14, "#8fb4e6", "normal", "middle")
    ends = {}
    for label, col, ty in tags:
        tx = x + w - 31 if side == "L" else x + 31     # tag centre
        ex = x + w + 14 if side == "L" else x - 14     # wire end outside box
        add(f'<rect x="{min(tx,ex)}" y="{y+ty-4}" width="{abs(ex-tx)}" height="8" fill="#b9c0c9"/>')
        pill(tx, y + ty, 50, 27, "#fff", label, size=15, stroke="#fff", fg=INK)
        ends[label] = (ex, y + ty)
    return ends

TAGS = [(n, c, 28 + k * P) for k, (n, c) in enumerate([("+", RED), ("−", BLK), ("IN4", IN[3]), ("IN3", IN[2]), ("IN2", IN[1]), ("IN1", IN[0])])]      # 2026-12-18: the ribbons as they land with the Pico turned round
BH = 56 + 5 * P
# left side, top to bottom: the optional switches, the left Y motor's board, the right Y motor's board. Right side: the servo and the X motor's board
sw = box(40, ry(3) - 28, 250, 56 + 2 * P, "Limit switches", "optional", [("GND", BLK, 28), ("X", TEAL, 28 + P), ("Y", TEAL, 28 + 2 * P)], "L")
ly = box(40, ry(3) + 2 * P + 40, 250, BH, "Left Y motor", "driver board", TAGS, "L")
xb = box(40, ry(3) + 2 * P + 52 + BH, 250, BH, "Right Y motor", "driver board", TAGS, "L")
XTAGS = [(n, c, 28 + k * P) for k, (n, c) in enumerate([("+", RED), ("−", BLK), ("IN1", IN[0]), ("IN2", IN[1]), ("IN3", IN[2]), ("IN4", IN[3])])]      # its ribbon is not twisted: IN1 is nearest the USB socket
yb = box(905, ry(12) - 28, 250, BH, "X motor", "driver board", XTAGS, "R")
sv = box(905, ry(2) - 28, 250, 56 + 2 * P, "Pen servo", "SG90", [("red", RED, 28), ("brown", BLK, 28 + P), ("orange", ORG, 28 + 2 * P)], "R")
a, b, i_, j = COL["a"], COL["b"], COL["i"], COL["j"]
wire(curve(*sw["GND"], a, ry(3)), BLK)
wire(curve(*sw["X"], a, ry(4)), TEAL)
wire(curve(*sw["Y"], a, ry(5)), TEAL)
# the two Y drivers: grounds + inputs on the left, + over the top to VBUS
top = by0 - 22
wire(curve(*ly["−"], a, ry(8)), BLK)
wire(curve(*xb["−"], a, ry(13)), BLK)
for n in range(4):
    wire(curve(*ly[f"IN{4-n}"], a, ry(9 + n)), IN[3 - n])
    wire(curve(*xb[f"IN{4-n}"], a, ry(14 + n)), IN[3 - n])
x0, y0 = ly["+"]
wire(f"M{x0},{y0} C{x0+70},{y0} {bx0-70},{top} {bx0+10},{top} L{i_-26},{top} Q{i_+15},{top} {i_+15},{top+40} L{i_+15},{ry(1)-34} Q{i_+15},{ry(1)-12} {i_},{ry(1)}", RED)
x0, y0 = xb["+"]
wire(f"M{x0},{y0} C{x0+70},{y0} {bx0-52},{y0-80} {bx0-52},{y0-190} L{bx0-52},{top+70} Q{bx0-50},{top} {bx0+10},{top}", RED)
# X driver
vx = 852
wire(f"M{yb['+'][0]},{yb['+'][1]} L{vx+26},{yb['+'][1]} Q{vx},{yb['+'][1]} {vx},{yb['+'][1]-26} L{vx},{ry(1)+26} Q{vx},{ry(1)} {vx-26},{ry(1)} L{j},{ry(1)}", RED)
wire(curve(*yb["−"], j, ry(13)), BLK)
for n in range(4):
    wire(curve(*yb[f"IN{n+1}"], j, ry(14 + n)), IN[n])
# servo
wire(curve(*sv["red"], j, ry(2)), RED)
wire(curve(*sv["brown"], j, ry(3)), BLK)
wire(curve(*sv["orange"], j, ry(12), 0.75), ORG)
for x, r, c in [(a, 3, BLK), (a, 4, TEAL), (a, 5, TEAL), (a, 8, BLK), (a, 13, BLK), (i_, 1, RED), (j, 1, RED), (j, 13, BLK), (j, 2, RED), (j, 3, BLK), (j, 12, ORG)] + \
               [(a, 14 + n, IN[3 - n]) for n in range(4)] + [(a, 9 + n, IN[3 - n]) for n in range(4)] + [(j, 14 + n, IN[n]) for n in range(4)]:
    plug(x, r if r > 100 else ry(r), c)
pill(mx - 150, top, 96, 30, RED, "POWER 5V", size=14)

# ---- legend ----
LX = 1195
def para(y, parts, size=21, lh=27):
    for line in parts:
        add(f'<text x="{LX}" y="{y}" font-size="{size}" fill="{INK}">{line}</text>')
        y += lh
    return y
y = para(168, ['<tspan font-weight="bold">IN1 to IN4</tspan> are the four inputs',
               'on a driver board. The Pico turns',
               'them on in order to step the motor.',
               'Y has two motors: right, then left.'])
rows = [(RED, "POWER", "+ or red", "VBUS (servo: VSYS)"),
        (BLK, "GROUND", "− or brown", "any GND pin"),
        (IN[0], "IN1", None, "X GP21 ·  Y GP13, GP9"),
        (IN[1], "IN2", None, "X GP20 ·  Y GP12, GP8"),
        (IN[2], "IN3", None, "X GP19 ·  Y GP11, GP7"),
        (IN[3], "IN4", None, "X GP18 ·  Y GP10, GP6"),
        (ORG, "SIGNAL", "servo orange", "GP22"),
        (TEAL, "SWITCH", "optional", "X: GP2,  Y: GP3")]
y += 6
for col, lab, sub, dest in rows:
    add(f'<rect x="{LX-8}" y="{y}" width="385" height="53" rx="8" fill="#f3f5f8"/>')
    pill(LX + 62, y + 26.5, 132, 44, col, lab, sub, size=16 if sub else 19, stroke=col)
    text(LX + 138, y + 33, "→", 22, INK)
    text(LX + 170, y + 33, dest, 18 if "·" in dest else 19, INK, "bold", extra='xml:space="preserve"')
    y += 58
para(y + 24, ["The Pico's USB cable powers everything.",
              "Wire colors don't matter: match the",
              "label on each plug to the pin name.",
              "Each switch joins its pin to ground."], 19, 25)
add("</svg>")
open("wiring.svg", "w").write("\n".join(o))
