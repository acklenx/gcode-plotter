#!/usr/bin/env python3
"""Generate the demo drawings in web-src/demos/ (SVG, 100 x 100 units) and their index."""
import json
import math
import os
import random

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web-src", "demos")
K, RED, BLUE, GREEN, ORANGE, YELLOW, PURPLE, BROWN, TEAL, PINK, GREY = (
    "#111111", "#d62828", "#1d4ed8", "#2a9d4b", "#f08c00", "#f2b705", "#7b2cbf", "#8d5524", "#0f9d9a", "#e5548f", "#6b7280")
TAU = math.tau
f = lambda v: ("%.2f" % v).rstrip("0").rstrip(".")


class Svg:
    def __init__(self):
        self.items = []

    def path(self, pts, color, close=False, fill=None):
        d = "M" + " L".join(f"{f(x)} {f(y)}" for x, y in pts) + (" Z" if close else "")
        self.items.append(f'<path d="{d}" stroke="{color if not fill or color else "none"}" fill="{fill or "none"}"/>')

    def circle(self, cx, cy, r, color, fill=None):
        self.items.append(f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" stroke="{color or "none"}" fill="{fill or "none"}"/>')

    def ellipse(self, cx, cy, rx, ry, color, rot=0):
        t = f' transform="rotate({f(rot)} {f(cx)} {f(cy)})"' if rot else ""
        self.items.append(f'<ellipse cx="{f(cx)}" cy="{f(cy)}" rx="{f(rx)}" ry="{f(ry)}" stroke="{color}" fill="none"{t}/>')

    def rect(self, x, y, w, h, color, fill=None, r=0):
        rr = f' rx="{f(r)}"' if r else ""
        self.items.append(f'<rect x="{f(x)}" y="{f(y)}" width="{f(w)}" height="{f(h)}"{rr} stroke="{color or "none"}" fill="{fill or "none"}"/>')

    def raw(self, s):
        self.items.append(s)

    def text(self):
        return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" stroke-width="0.6" stroke-linecap="round" '
                'stroke-linejoin="round">\n' + "\n".join(self.items) + "\n</svg>\n")


def arc(cx, cy, r, a0, a1, n=40):
    return [(cx + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def noise(seed):
    rnd = random.Random(seed)
    g = [[rnd.random() for _ in range(64)] for _ in range(64)]

    def n(x, y):
        xi, yi = int(math.floor(x)), int(math.floor(y))
        fx, fy = x - xi, y - yi
        fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        a, b = g[yi % 64][xi % 64], g[yi % 64][(xi + 1) % 64]
        c, d = g[(yi + 1) % 64][xi % 64], g[(yi + 1) % 64][(xi + 1) % 64]
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
    return n


DEMOS = []


def demo(name, note):
    def wrap(fn):
        DEMOS.append((name, note, fn))
        return fn
    return wrap


def inside(p, poly):
    x, y, c = p[0], p[1], False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def hide(pts, poly, step=0.4):
    """The parts of a line that are not behind a shape: the line is cut where it enters poly."""
    fine = []
    for a, b in zip(pts, pts[1:]):
        n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) / step))
        fine += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
    fine.append(pts[-1])
    runs, cur = [], []
    for q in fine:
        if inside(q, poly):
            if len(cur) > 1:
                runs.append(cur)
            cur = []
        else:
            cur.append(q)
    if len(cur) > 1:
        runs.append(cur)
    return runs


def thin(pts, tol=0.05):
    """Drop points that lie on the straight line between their neighbours."""
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        (ax, ay), (bx, by), (cx, cy) = out[-1], pts[i], pts[i + 1]
        if abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) > tol * math.hypot(cx - ax, cy - ay):
            out.append(pts[i])
    return out + [pts[-1]]


def rounded(pts, r, closed=True, n=5):
    """The same outline with each corner cut off by a small curve, at most r along each side (and never more than 0.45 of a side)."""
    m, out = len(pts), []
    for i in range(m):
        b = pts[i]
        if not closed and i in (0, m - 1):
            out.append(b)
            continue
        a, c = pts[i - 1], pts[(i + 1) % m]
        la, lc = math.hypot(a[0] - b[0], a[1] - b[1]), math.hypot(c[0] - b[0], c[1] - b[1])
        if la < 1e-6 or lc < 1e-6:
            continue
        ra, rc = min(r, la * 0.45), min(r, lc * 0.45)
        p, q = (b[0] + (a[0] - b[0]) * ra / la, b[1] + (a[1] - b[1]) * ra / la), (b[0] + (c[0] - b[0]) * rc / lc, b[1] + (c[1] - b[1]) * rc / lc)
        out += [((1 - t) ** 2 * p[0] + 2 * t * (1 - t) * b[0] + t * t * q[0], (1 - t) ** 2 * p[1] + 2 * t * (1 - t) * b[1] + t * t * q[1]) for t in [k / n for k in range(n + 1)]]
    return out


@demo("Maker Lab Kids logo", "4 colours")
def mlk_logo(s):
    # A simplified line drawing of the Maker Lab Kids mark: a gear, a tilted flask in front of it, and a rocket turning away.
    gx, gy, tilt = 38, 61, math.radians(34)
    lift = -1.8      # the bulb is deeper below its widest line than above it: the flask sits this much up its own line, to stay in the middle of the ring
    place = lambda x, y: (gx + x * math.cos(tilt) - (y + lift) * math.sin(tilt), gy + x * math.sin(tilt) + (y + lift) * math.cos(tilt))      # the flask's own frame: neck up (-y)
    A, B, w, top = 16.2, 12.6, 4, -34      # the bulb's upper half is flattened (B deep) where the shoulders come in; its lower half is a true half circle, radius A
    f0, yn = math.radians(52), -19            # where each shoulder meets the bulb (from the neck's line), and where the neck's straight part ends
    ex, ey, tx, ty = A * math.sin(f0), -B * math.cos(f0), A * math.cos(f0), B * math.sin(f0)
    tl = math.hypot(tx, ty)
    cub = lambda p0, p1, p2, p3: [tuple((1 - t) ** 3 * p0[k] + 3 * t * (1 - t) ** 2 * p1[k] + 3 * t * t * (1 - t) * p2[k] + t ** 3 * p3[k] for k in (0, 1)) for t in [i / 14 for i in range(15)]]
    shoulder = cub((w, yn), (w, yn + 5), (ex - tx / tl * 5.5, ey - ty / tl * 5.5), (ex, ey))      # right side: the neck curving out into the bulb
    right = [(w, top)] + shoulder + [(A * math.sin(a), -(B if a < math.pi / 2 else A) * math.cos(a)) for a in [f0 + (math.pi - f0) * i / 36 for i in range(1, 37)]]
    flask = [(-x, y) for x, y in right] + right[-2::-1]
    lip = rounded([(-w - 1.6, top - 2.6), (w + 1.6, top - 2.6), (w + 1.6, top), (-w - 1.6, top)], 1.1)
    F, L = [place(*q) for q in flask], [place(*q) for q in lip]
    front = F + L[::-1]
    # the gear, its corners a little round, and the one ring inside it: both hidden where the flask is in front
    teeth, r0, r1, gear = 8, 24.5, 30.5, []
    for k in range(teeth):
        a = TAU * k / teeth
        for da, r in [(-0.27, r0), (-0.17, r1), (0.17, r1), (0.27, r0)]:
            gear.append((gx + r * math.cos(a + da), gy + r * math.sin(a + da)))
        gear += arc(gx, gy, r0, a + 0.27, a + TAU / teeth - 0.27, 2)[1:-1]
    gear = rounded(gear, 1.3)
    gear.append(gear[0])
    for line, col in [(gear, BLUE), (arc(gx, gy, 20, 0, TAU, 90), GREY)]:
        for run in hide(line, front):
            s.path(thin(run), col)
    s.path(F, K)
    s.path(L, K, close=True)
    # the liquid: one wave across the flask, high on the left and low on the right, with foam on the low side
    # It is drawn in its own frame, turned wv clockwise about the bulb's middle, and kept inside the glass.
    R, wv = 16, math.radians(15)
    turn = lambda x, y: (gx + x * math.cos(wv) - y * math.sin(wv), gy + x * math.sin(wv) + y * math.cos(wv))
    glass = [(gx + (q[0] - gx) * 0.97, gy + (q[1] - gy) * 0.97) for q in F]
    level = lambda x: 0.5 - 2.6 * math.sin(math.pi * (x + R) / R)
    s.path([q for q in [turn(x, level(x)) for x in [-R - 3 + i * 0.5 for i in range(int(4 * R) + 13)]] if inside(q, glass)], TEAL)
    for x, r in [(3.6, 1.6), (7.2, 2), (10.6, 1.4)]:      # three bumps, side by side
        s.path([turn(x + r * math.cos(a), level(x) + 0.2 + r * math.sin(a)) for a in [math.pi + math.pi * i / 12 for i in range(13)]], GREEN)
    for x, y, r in [(-7, 6.5, 1.4), (-0.5, 8, 1.8), (5.5, 6.5, 1.1), (-3, 4, 0.9)]:
        s.circle(*turn(x, y), r, TEAL)
    for x, y, r in [(0.6, -11, 1.2), (-1, -19, 1.6), (0.8, -27, 1.1)]:      # rising up the neck
        s.circle(*place(x, y), r, TEAL)
    for x, y, r in [(-1.8, top - 5.4, 1.9), (2.2, top - 6.6, 2.3), (0.4, top - 10, 1.6)]:      # and frothing out of the top
        s.circle(*place(x, y), r, GREEN)
    s.circle(*place(-4, top - 10.5), 1, TEAL)
    # the rocket: round nose, round body, round fins, nose up and to the left, close to the flask's froth
    rx, ry, lean = 76, 21, math.radians(-30)
    rk = lambda x, y: (rx + x * math.cos(lean) - y * math.sin(lean), ry + x * math.sin(lean) + y * math.cos(lean))
    a1 = math.asin(8.5 / 11.5)      # the body is an egg (an ellipse 5.8 by 11.5 about y = -1), cut off flat at the tail
    body = [(5.8 * math.cos(a), -1 + 11.5 * math.sin(a)) for a in [a1 + (-math.pi - 2 * a1) * i / 48 for i in range(49)]]
    n0, tip, sharp = -5, -13.7, 1.8      # the nose: above n0 the egg is drawn in to a tip, a little pointed (sharp = 2 would be round, 1 a cone)
    wn = 5.8 * math.sqrt(1 - ((n0 + 1) / 11.5) ** 2)
    def nose(x, y):
        if y >= n0:
            return (x, y)
        y2 = n0 + (y - n0) * (n0 - tip) / (n0 + 12.5)      # stretched to reach the tip
        return (math.copysign(wn * (1 - min(1, (n0 - y2) / (n0 - tip)) ** sharp), x), y2)
    body = [nose(x, y) for x, y in body]
    s.path([rk(x, y) for x, y in body], K, close=True)
    s.path([rk(4.6 * math.cos(a), -5.6 - 1.4 * math.sin(a)) for a in [math.pi * i / 12 for i in range(13)]], K)      # the nose cone's seam, curved
    s.circle(*rk(0, -1), 2.3, BLUE)
    for m in (-1, 1):
        fin = rounded([(5.5, 2), (9.6, 6.2), (9.2, 11.2), (5.6, 9.2), (3.7, 7.5)], 2.2, closed=False)
        s.path([rk(m * x, y) for x, y in fin], GREEN)
    s.path([rk(x, y) for x, y in rounded([(-2, 7.5), (-2.2, 10.5), (0, 14), (2.2, 10.5), (2, 7.5)], 1.6, closed=False)], GREEN)
    # the exhaust: the path of a rocket that has been turning, so three arcs of one circle that leave the tail along the rocket's own line
    tail, turn = rk(0, 15.5), 24
    hx, hy = rk(0, -1)[0] - rk(0, 0)[0], rk(0, -1)[1] - rk(0, 0)[1]      # the way the nose points
    cx, cy = tail[0] + turn * hy, tail[1] - turn * hx                      # the middle of the turn: to the left of the flight
    a0 = math.atan2(tail[1] - cy, tail[0] - cx)
    for off, da, db in [(-2.9, 0.14, 1.50), (0, 0, 1.70), (2.9, 0.10, 1.42)]:
        s.path(arc(cx, cy, turn + off, a0 + da, a0 + db, 24), K)


@demo("Maker Lab Kids", "4 colours")
def mlk_words(s):
    # The two lines of the Maker Lab Kids name as outlined block letters, each in the logo's colour for it.
    # The outlines are in mlk_letters.json beside this file (made once from Liberation Sans Bold): per letter, its width and its contours, cap height 1.
    G = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "mlk_letters.json")))
    lines = [("MAKER", [ORANGE, GREEN, BLUE, YELLOW, GREEN]), ("LAB KIDS", [ORANGE, GREEN, BLUE, None, YELLOW, GREEN, BLUE, YELLOW])]
    h, gap, left, wide = 25, 7, 3, 94
    for row, (word, cols) in enumerate(lines):
        adv = [G[c]["w"] if c != " " else 0.32 for c in word]
        kx, x, y0 = wide / sum(adv), left, 50 - gap / 2 - h + row * (h + gap) + h      # each line fills the width; y0 is its baseline
        for c, col, a in zip(word, cols, adv):
            if c != " ":
                for cont in G[c]["c"]:
                    s.path([(x + px * kx, y0 - py * h) for px, py in cont], col, close=True)
            x += a * kx


@demo("Eagle Globe and Anchor", "1 colour")
def ega(s):
    # The Marine Corps emblem as an outline: the edges of a solid black stencil picture, traced once with potrace and thinned
    # (ega_rings.json beside this file: closed outlines in this drawing's own 100 x 100 units). The continents and the lines of latitude are kept.
    for ring in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ega_rings.json"))):
        s.path(ring, K, close=True)
    # The globe's own edge where the stencil leaves it out: the white of north-west Canada runs off the rim there. The circle is the one
    # that fits the rest of the traced rim (middle 48.19, 64.29, radius 20.95); the gap in it is from 229.5 to 245.5 degrees.
    s.path(arc(48.19, 64.29, 20.95, math.radians(229.5), math.radians(245.5), 10), K)


@demo("Smiley", "2 colours")
def smiley(s):
    s.circle(50, 50, 40, YELLOW)
    s.circle(36, 40, 5, K, fill=K)
    s.circle(64, 40, 5, K, fill=K)
    s.path(arc(50, 50, 24, 0.15 * math.pi, 0.85 * math.pi), K)


def heart(cx, cy, w, n=160):
    """A heart w wide, centred on cx, cy, as a closed list of points starting and ending at its bottom tip."""
    k = w / 32
    pts = []
    for i in range(n + 1):
        t = math.pi + TAU * i / n
        pts.append((cx + k * 16 * math.sin(t) ** 3,
                    cy - k * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t) + 2.5)))
    return pts


def along(pts, n):
    """n + 1 points evenly spaced along a line of points."""
    d = [0]
    for a, b in zip(pts, pts[1:]):
        d.append(d[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    out, j = [], 0
    for i in range(n + 1):
        s = d[-1] * i / n
        while j < len(d) - 2 and d[j + 1] < s:
            j += 1
        f_ = (s - d[j]) / ((d[j + 1] - d[j]) or 1)
        out.append((pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f_, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f_))
    return out


@demo("Heart", "1 colour")
def heart_simple(s):
    s.path(heart(50, 50, 78), RED, close=True)


@demo("Hearts in hearts", "2 colours")
def heart_nested(s):
    for i in range(9):
        w = 84 - i * 9.5
        s.path(heart(50, 50 + i * 0.9, w), RED if i % 2 == 0 else PINK, close=True)


@demo("Lace heart", "3 colours, filled middle")
def heart_lace(s):
    edge = heart(50, 51, 70, 400)
    s.path(edge, RED, close=True)
    # the lace: a row of small arches standing on the outline, each bulging away from the middle
    knots = along(edge, 44)
    for a, b in zip(knots, knots[1:]):
        mx, my, r = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, math.hypot(b[0] - a[0], b[1] - a[1]) / 2
        a0 = math.atan2(a[1] - my, a[0] - mx)
        up = arc(mx, my, r, a0, a0 + math.pi, 10)
        down = arc(mx, my, r, a0, a0 - math.pi, 10)
        far = lambda q: math.hypot(q[5][0] - 50, q[5][1] - 51)
        if abs(mx - 50) < 4 and my < 45:
            continue                 # no lace down in the notch: the arches would lie on top of each other there
        s.path(up if far(up) > far(down) else down, PINK)
    # a row of pearls inside, and a small filled heart in the middle
    for x, y in along(heart(50, 51, 55, 400), 30)[:-1]:
        if abs(x - 50) > 3:          # none at the notch or the tip, where they would touch the hearts beside them
            s.circle(x, y, 1.3, PURPLE)
    s.path(heart(50, 51, 40), RED, close=True)
    s.path(heart(50, 51.5, 20), RED, close=True, fill=RED)


@demo("Rocket", "4 colours")
def rocket(s):
    body = [(50, 8)] + [(50 + 14 * math.sin(t * math.pi / 2) ** 0.8, 8 + 22 * t) for t in [i / 10 for i in range(1, 11)]]
    body += [(64, 62), (36, 62)] + [(50 - 14 * math.sin(t * math.pi / 2) ** 0.8, 8 + 22 * t) for t in [i / 10 for i in range(10, 0, -1)]]
    s.path(body, K, close=True)
    s.circle(50, 36, 6.5, BLUE)
    s.circle(50, 36, 3.5, BLUE)
    s.path([(36, 46), (24, 66), (36, 62)], RED, close=True)
    s.path([(64, 46), (76, 66), (64, 62)], RED, close=True)
    s.path([(42, 62), (58, 62), (55, 68), (45, 68)], K, close=True)
    for k, (w, h, c) in enumerate([(9, 24, ORANGE), (5, 14, RED)]):
        s.path([(50 - w, 68), (50 - w * .5, 68 + h * .55), (50, 68 + h), (50 + w * .5, 68 + h * .55), (50 + w, 68)], c)
    for x, y in [(14, 18), (82, 26), (20, 44), (86, 58), (12, 78)]:
        s.path([(x - 3, y), (x + 3, y)], ORANGE)
        s.path([(x, y - 3), (x, y + 3)], ORANGE)


@demo("Sailboat", "4 colours")
def sailboat(s):
    s.path([(18, 66), (82, 66), (72, 80), (28, 80)], BROWN, close=True)
    s.path([(50, 66), (50, 12)], K)
    s.path([(52, 14), (52, 60), (82, 60)], RED, close=True)
    s.path([(48, 22), (48, 60), (24, 60)], ORANGE, close=True)
    s.path([(50, 12), (58, 15), (50, 18)], RED, close=True)
    for row in range(3):
        y = 86 + row * 4
        s.path([(8 + i * 1.4, y + 1.6 * math.sin(i * 0.45 + row)) for i in range(61)], BLUE)
    s.circle(80, 20, 8, YELLOW)


@demo("Robot", "3 colours, filled eyes")
def robot(s):
    s.rect(30, 16, 40, 30, K, r=4)
    s.rect(26, 50, 48, 32, K, r=4)
    s.circle(41, 30, 5, BLUE, fill=BLUE)
    s.circle(59, 30, 5, BLUE, fill=BLUE)
    s.path([(40, 39), (44, 39), (44, 41), (48, 41), (48, 39), (52, 39), (52, 41), (56, 41), (56, 39), (60, 39)], K)
    s.path([(50, 16), (50, 8)], K)
    s.circle(50, 6, 2.2, RED, fill=RED)
    s.path([(26, 56), (14, 60), (14, 74)], K)
    s.path([(74, 56), (86, 60), (86, 74)], K)
    s.rect(38, 82, 8, 12, K)
    s.rect(54, 82, 8, 12, K)
    s.rect(34, 58, 32, 14, RED, r=2)
    for i in range(5):
        s.path([(38 + i * 6, 60), (38 + i * 6, 70)], RED)


@demo("House and tree", "5 colours")
def house(s):
    s.rect(18, 48, 40, 34, K)
    s.path([(14, 48), (38, 24), (62, 48)], RED, close=True)
    s.rect(33, 62, 10, 20, BROWN)
    s.rect(22, 54, 8, 8, BLUE)
    s.rect(46, 54, 8, 8, BLUE)
    s.path([(26, 54), (26, 62)], BLUE)
    s.path([(50, 54), (50, 62)], BLUE)
    s.rect(46, 26, 5, 12, K)
    s.rect(76, 58, 5, 24, BROWN)
    for cx, cy, r in [(78, 50, 12), (70, 44, 8), (86, 44, 8), (78, 36, 9)]:
        s.circle(cx, cy, r, GREEN)
    s.path([(4, 82), (96, 82)], GREEN)
    s.circle(84, 14, 7, YELLOW)
    for i in range(8):
        a = TAU * i / 8
        s.path([(84 + 9 * math.cos(a), 14 + 9 * math.sin(a)), (84 + 12 * math.cos(a), 14 + 12 * math.sin(a))], YELLOW)


@demo("Butterfly", "3 colours")
def butterfly(s):
    for sign in (1, -1):
        pts = []
        for i in range(241):
            t = TAU * i / 240 / 2
            r = math.exp(math.cos(t)) - 2 * math.cos(4 * t) + math.sin(t / 12) ** 5
            pts.append((50 + sign * 9.5 * r * math.sin(t), 52 - 9.5 * r * math.cos(t)))
        s.path(pts, PURPLE)
        s.circle(50 + sign * 17, 36, 5, ORANGE)
        s.circle(50 + sign * 12, 66, 3.5, ORANGE)
        s.path([(50, 30), (50 + sign * 4, 22), (50 + sign * 8, 18)], K)
    s.ellipse(50, 50, 2.2, 15, K)


@demo("Mandala", "3 colours")
def mandala(s):
    for ring, (n, r0, r1, c) in enumerate([(8, 6, 16, RED), (12, 16, 28, BLUE), (16, 28, 40, PURPLE)]):
        for i in range(n):
            a = TAU * i / n + ring * 0.2
            w = math.pi / n * 0.85
            pts = [(50 + r0 * math.cos(a), 50 + r0 * math.sin(a))]
            for j in range(1, 20):
                t = j / 20
                rr = r0 + (r1 - r0) * math.sin(t * math.pi) ** 0.9 * (1 if t < .5 else 1)
                pts.append((50 + (r0 + (r1 - r0) * t) * math.cos(a + w * math.sin(t * math.pi)), 50 + (r0 + (r1 - r0) * t) * math.sin(a + w * math.sin(t * math.pi))))
            pts.append((50 + r1 * math.cos(a), 50 + r1 * math.sin(a)))
            for j in range(19, 0, -1):
                t = j / 20
                pts.append((50 + (r0 + (r1 - r0) * t) * math.cos(a - w * math.sin(t * math.pi)), 50 + (r0 + (r1 - r0) * t) * math.sin(a - w * math.sin(t * math.pi))))
            s.path(pts, c, close=True)
    s.circle(50, 50, 5, RED)
    s.circle(50, 50, 43, PURPLE)


@demo("Spirograph", "2 colours")
def spiro(s):
    for R, r, d, c in [(40, 15, 13, BLUE), (40, 9, 16, PINK)]:
        turns = r // math.gcd(R, r)
        n = turns * 120
        s.path([(50 + (R - r) * math.cos(TAU * turns * i / n) + d * math.cos((R - r) / r * TAU * turns * i / n),
                 50 + (R - r) * math.sin(TAU * turns * i / n) - d * math.sin((R - r) / r * TAU * turns * i / n)) for i in range(n + 1)], c)


@demo("Five rings", "5 colours")
def rings(s):
    for (cx, cy), c in zip([(26, 42), (50, 42), (74, 42), (38, 58), (62, 58)], [BLUE, K, RED, YELLOW, GREEN]):
        s.circle(cx, cy, 11, c)
        s.circle(cx, cy, 9.4, c)


@demo("Rainbow", "7 colours")
def rainbow(s):
    for i, c in enumerate([RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE]):
        s.path(arc(50, 70, 40 - i * 4, math.pi, TAU, 60), c)
    for cx in (16, 84):
        for dx, dy, r in [(-6, 0, 6), (0, -4, 8), (7, 0, 6), (0, 3, 6)]:
            s.circle(cx + dx, 72 + dy, r, GREY)


@demo("Mountains", "1 colour")
def mountains(s):
    n = noise(5)
    horizon = [1e9] * 201
    for j in range(26):
        base = 92 - j * 3.1
        cur = []
        for i in range(0, 201, 2):
            x = i / 2
            env = math.exp(-((x - 50) / 24) ** 2)
            y = base - env * 22 * (n(x / 11, j * 0.4) * 1.3 + n(x / 3, j) * 0.25)
            if y < horizon[i]:
                horizon[i] = y
                cur.append((x, y))
            elif cur:
                if len(cur) > 1:
                    s.path(cur, K)
                cur = []
        if len(cur) > 1:
            s.path(cur, K)


@demo("City at night", "3 colours, filled windows")
def city(s):
    rnd = random.Random(11)
    x = 4
    while x < 92:
        w = rnd.choice([8, 10, 12, 14])
        h = rnd.randint(22, 66)
        w = min(w, 96 - x)
        s.rect(x, 88 - h, w, h, K)
        for wy in range(int(88 - h + 4), 84, 7):
            for wx in range(int(x + 2), int(x + w - 3), 4):
                if rnd.random() < 0.55:
                    s.rect(wx, wy, 2.4, 3.6, None, fill=YELLOW)
        x += w
    s.path([(2, 88), (98, 88)], K)
    s.path(arc(80, 16, 8, 0.6, 0.6 + math.pi * 1.25), BLUE)
    s.path(arc(77, 14, 7, 0.95, 0.95 + math.pi * 0.95), BLUE)
    for sx, sy in [(14, 12), (30, 22), (46, 8), (58, 20), (22, 34)]:
        s.path([(sx - 1.5, sy), (sx + 1.5, sy)], BLUE)
        s.path([(sx, sy - 1.5), (sx, sy + 1.5)], BLUE)


@demo("Flowers", "4 colours")
def flowers(s):
    for cx, cy, n, c, h in [(28, 34, 60, RED, 86), (52, 24, 90, ORANGE, 90), (74, 38, 60, PINK, 84)]:
        ga = math.pi * (3 - math.sqrt(5))
        R = 13 if n == 60 else 16
        for i in range(1, n + 1):
            r, a = R * math.sqrt(i / n), i * ga
            s.circle(cx + r * math.cos(a), cy + r * math.sin(a), 0.5 + 0.9 * i / n, c)
        stem = [(cx + 3 * math.sin(t * 2.4) , cy + R + 1 + (h - cy - R) * t) for t in [i / 20 for i in range(21)]]
        s.path(stem, GREEN)
        mid = stem[11]
        s.path([mid, (mid[0] + 9, mid[1] - 5), (mid[0] + 12, mid[1] - 10), (mid[0] + 5, mid[1] - 6), mid], GREEN)


@demo("Maze", "3 colours")
def maze(s):
    n, rnd = 14, random.Random(3)
    seen, right, top = [0] * (n * n), [1] * (n * n), [1] * (n * n)
    stack = [0]
    seen[0] = 1
    while stack:
        c = stack[-1]
        x, y = c % n, c // n
        o = [d for d, ok in ((c - 1, x > 0), (c + 1, x < n - 1), (c - n, y > 0), (c + n, y < n - 1)) if ok and not seen[d]]
        if not o:
            stack.pop()
            continue
        d = rnd.choice(o)
        if d == c + 1: right[c] = 0
        elif d == c - 1: right[d] = 0
        elif d == c + n: top[c] = 0
        else: top[d] = 0
        seen[d] = 1
        stack.append(d)
    q = 84 / n
    P = lambda x, y: (8 + x * q, 8 + y * q)
    for y in range(n - 1):
        st = None
        for x in range(n + 1):
            w = x < n and top[y * n + x]
            if w and st is None: st = x
            if not w and st is not None:
                s.path([P(st, y + 1), P(x, y + 1)], K)
                st = None
    for x in range(n - 1):
        st = None
        for y in range(n + 1):
            w = y < n and right[y * n + x]
            if w and st is None: st = y
            if not w and st is not None:
                s.path([P(x + 1, st), P(x + 1, y)], K)
                st = None
    s.path([P(1, 0), P(n, 0), P(n, n - 1)], K)
    s.path([P(n - 1, n), P(0, n), P(0, 1)], K)
    s.circle(8 + q / 2, 8 + q / 2, q * 0.28, GREEN)
    s.path([(8 + q * (n - 0.75), 8 + q * (n - 0.75)), (8 + q * (n - 0.25), 8 + q * (n - 0.25))], RED)
    s.path([(8 + q * (n - 0.25), 8 + q * (n - 0.75)), (8 + q * (n - 0.75), 8 + q * (n - 0.25))], RED)


@demo("Hilbert curve", "1 colour")
def hilbert(s):
    n, pts = 32, []
    for d in range(n * n):
        x = y = 0
        t, q = d, 1
        while q < n:
            rx, ry = 1 & (t // 2), 1 & (t ^ (1 & (t // 2)))
            if not ry:
                if rx: x, y = q - 1 - x, q - 1 - y
                x, y = y, x
            x += q * rx
            y += q * ry
            t //= 4
            q *= 2
        pts.append((6 + x * 88 / (n - 1), 6 + y * 88 / (n - 1)))
    s.path(pts, TEAL)


@demo("Fish", "3 colours")
def fish(s):
    rnd = random.Random(8)
    for k in range(9):
        cx, cy, L = rnd.uniform(14, 82), rnd.uniform(14, 86), rnd.uniform(9, 16)
        c = rnd.choice([BLUE, ORANGE, TEAL])
        body = [(cx + L * math.cos(t) * 0.5, cy + L * 0.24 * math.sin(t)) for t in [TAU * i / 30 for i in range(31)]]
        s.path(body, c, close=True)
        s.path([(cx - L * 0.5, cy), (cx - L * 0.8, cy - L * 0.22), (cx - L * 0.8, cy + L * 0.22)], c, close=True)
        s.circle(cx + L * 0.3, cy - L * 0.05, 0.6, c)
    for k in range(7):
        x = rnd.uniform(8, 92)
        for j in range(3):
            s.circle(x + rnd.uniform(-2, 2), 12 + j * 9 + rnd.uniform(0, 6), 1 + j * 0.5, BLUE)


@demo("Solar system", "5 colours, filled planets")
def solar(s):
    s.circle(50, 50, 6, None, fill=YELLOW)
    s.circle(50, 50, 6, YELLOW)
    for i, (r, c, pr, a) in enumerate([(12, GREY, 1.2, 0.6), (18, ORANGE, 1.8, 2.4), (25, BLUE, 2, 4.1), (32, RED, 1.6, 5.3), (41, BROWN, 3.4, 1.4)]):
        s.ellipse(50, 50, r, r * 0.62, GREY, rot=-18)
        ca, sa = math.cos(math.radians(-18)), math.sin(math.radians(-18))
        x, y = r * math.cos(a), r * 0.62 * math.sin(a)
        px, py = 50 + x * ca - y * sa, 50 + x * sa + y * ca
        s.circle(px, py, pr, None, fill=c)
        s.circle(px, py, pr, c)
        if i == 4:
            s.ellipse(px, py, pr * 1.9, pr * 0.5, BROWN, rot=-18)


@demo("Snowflakes", "1 colour")
def snow(s):
    rnd = random.Random(2)
    for cx, cy, R in [(28, 30, 20), (72, 28, 13), (64, 68, 22), (22, 76, 11)]:
        for i in range(6):
            a = TAU * i / 6
            ex, ey = cx + R * math.cos(a), cy + R * math.sin(a)
            s.path([(cx, cy), (ex, ey)], BLUE)
            for t in (0.45, 0.7):
                bx, by, bl = cx + R * t * math.cos(a), cy + R * t * math.sin(a), R * 0.28 * (1.2 - t)
                for sgn in (1, -1):
                    s.path([(bx, by), (bx + bl * math.cos(a + sgn * 1.05), by + bl * math.sin(a + sgn * 1.05))], BLUE)
        s.path([(cx + R * 0.22 * math.cos(TAU * i / 6), cy + R * 0.22 * math.sin(TAU * i / 6)) for i in range(7)], BLUE)


@demo("Circuit board", "3 colours, filled pads")
def circuit(s):
    rnd = random.Random(21)
    used = set()
    for k in range(26):
        x, y = rnd.randrange(2, 23) * 4 + 2, rnd.randrange(2, 23) * 4 + 2
        if (x, y) in used:
            continue
        pts = [(x, y)]
        d = rnd.choice([(4, 0), (0, 4), (-4, 0), (0, -4)])
        for step in range(rnd.randint(4, 12)):
            if rnd.random() < 0.3:
                d = rnd.choice([(d[1], d[0]), (-d[1], -d[0])])
            nx, ny = pts[-1][0] + d[0], pts[-1][1] + d[1]
            if not (6 <= nx <= 94 and 6 <= ny <= 94) or (nx, ny) in used:
                break
            used.add((nx, ny))
            pts.append((nx, ny))
        if len(pts) > 2:
            s.path(pts, GREEN)
            for p in (pts[0], pts[-1]):
                s.circle(p[0], p[1], 1.5, None, fill=YELLOW)
                s.circle(p[0], p[1], 1.5, YELLOW)
    s.rect(38, 40, 24, 20, K, r=1)
    for i in range(6):
        s.path([(40 + i * 4, 40), (40 + i * 4, 36)], K)
        s.path([(40 + i * 4, 60), (40 + i * 4, 64)], K)
    s.circle(42, 44, 1.2, K)
    s.rect(3, 3, 94, 94, GREEN, r=3)


@demo("Contour map", "2 colours")
def contours(s):
    n = noise(13)
    N = 80
    fld = [[n(x / 14, y / 14) * 0.7 + n(x / 6 + 9, y / 6 + 4) * 0.3 for x in range(N + 1)] for y in range(N + 1)]
    for li, lvl in enumerate([0.3, 0.38, 0.46, 0.54, 0.62, 0.7]):
        segs = {}

        def add(p, q):
            segs.setdefault((round(p[0], 3), round(p[1], 3)), []).append(q)
            segs.setdefault((round(q[0], 3), round(q[1], 3)), []).append(p)
        for y in range(N):
            for x in range(N):
                a, b, c, d = fld[y][x] - lvl, fld[y][x + 1] - lvl, fld[y + 1][x + 1] - lvl, fld[y + 1][x] - lvl
                idx = (8 if a > 0 else 0) | (4 if b > 0 else 0) | (2 if c > 0 else 0) | (1 if d > 0 else 0)
                if idx in (0, 15):
                    continue
                T, R = (x + a / (a - b), y), (x + 1, y + b / (b - c))
                B, L = (x + d / (d - c), y + 1), (x, y + a / (a - d))
                for p, q in {1: [(L, B)], 2: [(B, R)], 3: [(L, R)], 4: [(T, R)], 5: [(L, T), (B, R)], 6: [(T, B)], 7: [(L, T)], 8: [(T, L)],
                             9: [(T, B)], 10: [(T, R), (B, L)], 11: [(T, R)], 12: [(R, L)], 13: [(R, B)], 14: [(B, L)]}[idx]:
                    add(p, q)
        used = set()
        key = lambda p: (round(p[0], 3), round(p[1], 3))
        for start in list(segs):
            for nxt in segs[start]:
                if (start, key(nxt)) in used:
                    continue
                pts = [start, nxt]
                used.add((start, key(nxt)))
                used.add((key(nxt), start))
                while True:
                    k = key(pts[-1])
                    cand = [q for q in segs.get(k, []) if (k, key(q)) not in used]
                    if not cand:
                        break
                    used.add((k, key(cand[0])))
                    used.add((key(cand[0]), k))
                    pts.append(cand[0])
                if len(pts) > 6:
                    s.path([(6 + p[0] * 88 / N, 6 + p[1] * 88 / N) for p in pts[::2] + [pts[-1]]], BROWN if li % 2 == 0 else GREEN)
    s.rect(6, 6, 88, 88, BROWN)


@demo("Compass rose", "2 colours")
def compass(s):
    s.circle(50, 50, 40, K)
    s.circle(50, 50, 37, K)
    for i in range(16):
        a = TAU * i / 16 - math.pi / 2
        R = 34 if i % 4 == 0 else (24 if i % 2 == 0 else 15)
        w = TAU / 32 * (1.6 if i % 4 == 0 else 1.2)
        s.path([(50 + R * math.cos(a), 50 + R * math.sin(a)), (50 + 6 * math.cos(a + w), 50 + 6 * math.sin(a + w)), (50, 50),
                (50 + 6 * math.cos(a - w), 50 + 6 * math.sin(a - w))], RED if i == 0 else K, close=True)
    for i in range(72):
        a = TAU * i / 72
        r0 = 37 if i % 6 else 35
        s.path([(50 + r0 * math.cos(a), 50 + r0 * math.sin(a)), (50 + 40 * math.cos(a), 50 + 40 * math.sin(a))], K)
    s.path([(47, 6), (47, 1), (53, 6), (53, 1)], RED)


@demo("Guilloche", "2 colours")
def guilloche(s):
    for c, (R, k, amp, ph) in zip([TEAL, PURPLE], [(30, 12, 9, 0), (30, 12, 9, math.pi / 12)]):
        for j in range(5):
            pts = []
            for i in range(289):
                t = TAU * i / 288
                r = R + amp * math.sin(k * t + ph + j * 0.5) * (0.5 + j * 0.12)
                pts.append((50 + r * math.cos(t), 50 + r * math.sin(t)))
            s.path(pts, c, close=True)
    s.circle(50, 50, 12, TEAL)
    s.circle(50, 50, 44, PURPLE)


def main():
    os.makedirs(OUT, exist_ok=True)
    for old in os.listdir(OUT):
        os.remove(os.path.join(OUT, old))
    index, total = [], 0
    for name, note, fn in DEMOS:
        s = Svg()
        fn(s)
        fname = name.lower().replace(" ", "-") + ".svg"
        data = s.text()
        open(os.path.join(OUT, fname), "w").write(data)
        total += len(data)
        import re
        n = len(set(re.findall(r'(?:stroke|fill)="(#[0-9a-f]{6})"', data)))
        extra = note.split(",", 1)[1] if "," in note else ""
        index.append({"file": fname, "name": name, "note": f"{n} colour{'s' if n > 1 else ''}" + ("," + extra if extra else "")})
    json.dump(index, open(os.path.join(OUT, "index.json"), "w"), indent=0)
    print(f"{len(index)} demos, {total / 1024:.0f} KB")


if __name__ == "__main__":
    main()
