#!/usr/bin/env python3
"""Build the lettering fonts for the web app.

  python tools/make_fonts.py SOURCE_DIR      (needs: pip install fonttools)

SOURCE_DIR is a scratch folder; anything missing is downloaded into it:
  hershey.json     the Hershey single-stroke fonts (public domain), from hersheytextjs
  ttf/*.ttf        the outline typefaces listed in OUTLINE below, from github.com/google/fonts

Writes
  web-src/letters/<id>.json   one file per font, fetched when the font is first picked
  web-src/js/fontdata.js      the font list, the built-in default font and the picker previews
  web-src/letters/LICENSES.txt

Every font uses the same units: capital letters are 21 tall, the baseline is y = 22
(y grows downward) and lines are 32 apart. A glyph is [advance, [path, ...]] with each
path a flat list x0,y0,x1,y1... Single-line fonts hold open strokes, outline fonts
hold closed rings (non-zero winding, as in the font).
"""
import json
import math
import os
import sys
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, "web-src", "letters")
JS = os.path.join(HERE, "web-src", "js", "fontdata.js")
HERSHEY_URL = "https://raw.githubusercontent.com/techninja/hersheytextjs/master/hersheytext.json"
GF = "https://raw.githubusercontent.com/google/fonts/main/"
DEFAULT = "futural"
EXTRA = "¡¿ÀÁÂÄÅÆÇÈÉÊËÍÎÏÑÓÔÖØÙÚÛÜßàáâäåæçèéêëíîïñóôöøùúûü£€°"

# id, name shown, Hershey key
LINE = [
    ("futural", "Plain", "futural"),
    ("futuram", "Plain double", "futuram"),
    ("timesr", "Book", "timesr"),
    ("timesi", "Book italic", "timesi"),
    ("timesrb", "Book bold", "timesrb"),
    ("scripts", "Handwriting", "scripts"),
    ("cursive", "Cursive", "cursive"),
    ("scriptc", "Formal script", "scriptc"),
    ("gothiceng", "Old English", "gothiceng"),
    ("gothicger", "Blackletter", "gothicger"),
    ("gothicita", "Uncial", "gothicita"),
]
# id, name shown (descriptive: the typefaces' own names are reserved), file, repo path, typeface, licence
OUTLINE = [
    ("poster", "Poster", "Anton-Regular.ttf", "ofl/anton/", "Anton", "OFL"),
    ("heavy", "Heavy", "ArchivoBlack-Regular.ttf", "ofl/archivoblack/", "Archivo Black", "OFL"),
    ("round", "Bubble", "TitanOne-Regular.ttf", "ofl/titanone/", "Titan One", "OFL"),
    ("friendly", "Friendly", "ComicNeue-Bold.ttf", "ofl/comicneue/", "Comic Neue Bold", "OFL"),
    ("slab", "Slab", "AlfaSlabOne-Regular.ttf", "ofl/alfaslabone/", "Alfa Slab One", "OFL"),
    ("serif", "Classic", "DMSerifDisplay-Regular.ttf", "ofl/dmserifdisplay/", "DM Serif Display", "OFL"),
    ("fat", "Fat serif", "AbrilFatface-Regular.ttf", "ofl/abrilfatface/", "Abril Fatface", "OFL"),
    ("deco", "Deco", "Righteous-Regular.ttf", "ofl/righteous/", "Righteous", "OFL"),
    ("comic", "Comic book", "Bangers-Regular.ttf", "ofl/bangers/", "Bangers", "OFL"),
    ("sign", "Sign", "Bungee-Regular.ttf", "ofl/bungee/", "Bungee", "OFL"),
    ("shadow", "Sign shadow", "BungeeShade-Regular.ttf", "ofl/bungeeshade/", "Bungee Shade", "OFL"),
    ("brush", "Brush script", "Pacifico-Regular.ttf", "ofl/pacifico/", "Pacifico", "OFL"),
    ("retro", "Retro script", "Lobster-Regular.ttf", "ofl/lobster/", "Lobster", "OFL"),
    ("marker", "Marker", "PermanentMarker-Regular.ttf", "apache/permanentmarker/", "Permanent Marker", "Apache-2.0"),
    ("paint", "Paint brush", "CaveatBrush-Regular.ttf", "ofl/caveatbrush/", "Caveat Brush", "OFL"),
    ("stencil", "Stencil", "BlackOpsOne-Regular.ttf", "ofl/blackopsone/", "Black Ops One", "OFL"),
    ("arcade", "Arcade", "PressStart2P-Regular.ttf", "ofl/pressstart2p/", "Press Start 2P", "OFL"),
]
TOL = 0.04


def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        print("downloading", url)
        with urllib.request.urlopen(url) as r, open(path, "wb") as f:
            f.write(r.read())


def rnd(v, q=100):
    v = round(v * q) / q
    return int(v) if v == int(v) else v


def clean(pts, closed, tol):
    """Drop repeated points and points that sit on a straight run."""
    out = []
    for p in pts:
        if not out or math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 0.02:
            out.append(p)
    if closed and len(out) > 1 and math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) <= 0.02:
        out.pop()
    changed = True
    while changed and len(out) > 3:
        changed = False
        keep = [out[0]] if not closed else []
        rng = range(1, len(out) - 1) if not closed else range(len(out))
        skip = False
        for i in rng:
            if skip:
                skip = False
                keep.append(out[i])
                continue
            a, b, c = out[i - 1], out[i], out[(i + 1) % len(out)]
            L = math.hypot(c[0] - a[0], c[1] - a[1])
            d = abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / L if L > 1e-9 else 1
            if d < tol * 0.5 and L > 1e-9 and (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0:
                changed = skip = True
            else:
                keep.append(b)
        if not closed:
            keep.append(out[-1])
        out = keep
    return out


def flat(pts, q=100):
    return [rnd(v, q) for p in pts for v in p]


def hershey_fonts(src):
    data = json.load(open(os.path.join(src, "hershey.json"), encoding="utf-8"))
    fonts = {}
    for fid, name, key in LINE:
        glyphs = {" ": [16, []]}
        for i, ch in enumerate(data[key]["chars"][:95]):
            paths = []
            for part in ch["d"].split("M")[1:]:
                nums = [float(v) for v in part.replace("L", " ").replace(",", " ").split()]
                pts = [(nums[j], nums[j + 1]) for j in range(0, len(nums) - 1, 2)]
                if len(pts) == 1:
                    pts.append((pts[0][0] + 0.4, pts[0][1]))
                if len(pts) > 1:
                    paths.append(flat(pts))
            glyphs[chr(33 + i)] = [int(ch["o"]) * 2, paths]
        if fid in JOINED:
            join_up(glyphs)
        fonts[fid] = {"name": name, "kind": "line", "glyphs": glyphs}
    return fonts


# Connected scripts: every lowercase letter leaves by a stroke that ends at one height on its right edge, and the next
# letter starts at that height on its left edge (x = 0). The source's widths ("o") do not match those exits (off by -3
# to +5 units), so the letters did not touch. A letter that leaves at the join height advances to exactly its exit.
JOINED = {"scripts", "cursive", "scriptc"}


def join_up(glyphs):
    lows = [g for c, g in glyphs.items() if "a" <= c <= "z" and g[1]]
    def exit_y(paths):      # the height of the rightmost stroke end
        ends = [(p[j], p[j + 1]) for p in paths for j in (0, len(p) - 2)]
        return max(ends)[1]
    ys = [exit_y(paths) for _, paths in lows]
    join = max(set(ys), key=ys.count)      # the height most lowercase letters leave at
    for c, g in glyphs.items():
        paths = g[1]
        if not paths:
            continue
        maxx = max(p[i] for p in paths for i in range(0, len(p), 2))
        exits = [p[j] for p in paths for j in (0, len(p) - 2) if abs(p[j + 1] - join) < 0.01]
        if exits and abs(max(exits) - maxx) < 0.5:
            g[0] = rnd(max(exits))


def outline_font(path):
    from fontTools.pens.basePen import BasePen
    from fontTools.ttLib import TTFont

    font = TTFont(path)
    gs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font["hmtx"]

    class Pen(BasePen):
        def __init__(self):
            super().__init__(gs)
            self.rings, self.cur = [], None

        def _moveTo(self, p):
            self.cur = [p]
            self.rings.append(self.cur)

        def _lineTo(self, p):
            self.cur.append(p)

        def _curveToOne(self, p1, p2, p3):
            p0 = self.cur[-1]
            m = max(math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]),
                    math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]))
            n = max(1, min(40, math.ceil(math.sqrt(0.75 * m / self.tol))))
            for i in range(1, n + 1):
                t = i / n
                u = 1 - t
                self.cur.append((u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
                                 u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]))

    def rings_of(ch, tol_units):
        pen = Pen()
        pen.tol = tol_units
        gs[cmap[ord(ch)]].draw(pen)
        return [r for r in pen.rings if len(r) > 2]

    cap = max(p[1] for r in rings_of("H", 1) for p in r)
    s = 21.0 / cap
    glyphs = {}
    for ch in " " + "".join(chr(c) for c in range(33, 127)) + EXTRA:
        if ord(ch) not in cmap:
            continue
        rings = []
        for r in rings_of(ch, TOL / s) if ch != " " else []:
            pts = clean([(p[0] * s, 22 - p[1] * s) for p in r], True, TOL)
            if len(pts) > 2:
                rings.append(flat(pts))
        glyphs[ch] = [rnd(hmtx[cmap[ord(ch)]][0] * s), rings]
    return glyphs


def preview(font, q=10):
    """'Abc' as coarse paths for the font picker."""
    x, out = 0, []
    for ch in "Abc":
        adv, paths = font["glyphs"][ch]
        for p in paths:
            pts = clean([(p[i] + x, p[i + 1]) for i in range(0, len(p), 2)], font["kind"] == "outline", 0.5)
            out.append(flat(pts, q))
        x += adv
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    fetch(HERSHEY_URL, os.path.join(src, "hershey.json"))
    fonts = hershey_fonts(src)
    for fid, name, file, repo, face, lic in OUTLINE:
        fetch(GF + repo + file, os.path.join(src, "ttf", file))
        fonts[fid] = {"name": name, "kind": "outline", "glyphs": outline_font(os.path.join(src, "ttf", file))}

    os.makedirs(OUT, exist_ok=True)
    for n in os.listdir(OUT):
        os.remove(os.path.join(OUT, n))
    index = []
    for fid, f in fonts.items():
        index.append({"id": fid, "name": f["name"], "kind": f["kind"], "file": f"letters/{fid}.json", "prev": preview(f)})
        if fid != DEFAULT:
            with open(os.path.join(OUT, fid + ".json"), "w", encoding="utf-8") as fh:
                json.dump({"kind": f["kind"], "glyphs": f["glyphs"]}, fh, separators=(",", ":"), ensure_ascii=False)
            print(f"{fid:10s} {f['kind']:8s} {len(f['glyphs']):3d} glyphs {os.path.getsize(os.path.join(OUT, fid + '.json')) // 1024:4d} KB")
    with open(os.path.join(OUT, "LICENSES.txt"), "w", encoding="utf-8") as fh:
        fh.write("Lettering data in this folder, made by tools/make_fonts.py\n\n"
                 "Single-line styles: the Hershey fonts (Dr. A. V. Hershey, U.S. National Bureau of Standards), public domain,\n"
                 "via https://github.com/techninja/hersheytextjs\n\n"
                 "Outline styles are outlines converted to straight segments from these typefaces. They are shown in the app\n"
                 "under descriptive names because the original names are reserved. Sources: https://github.com/google/fonts\n\n")
        for fid, name, file, repo, face, lic in OUTLINE:
            lic_text = "SIL Open Font License 1.1 (https://openfontlicense.org)" if lic == "OFL" else "Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0)"
            fh.write(f"{fid}.json  \"{name}\"  from {face}  ({repo}{file})  {lic_text}\n")
    # the list keeps every file path as a plain string so the build can swap in hashed names
    lines = ["// Made by tools/make_fonts.py: do not edit. Font list, picker previews and the built-in default font.",
             "export const FONT_INDEX = ["]
    for e in index:
        file = "null" if e["id"] == DEFAULT else json.dumps(e["file"])
        lines.append(f'  {{id: {json.dumps(e["id"])}, name: {json.dumps(e["name"])}, kind: {json.dumps(e["kind"])}, file: {file}, prev: {json.dumps(e["prev"], separators=(",", ":"))}}},')
    lines.append("];")
    lines.append("export const BUILTIN = " + json.dumps({"kind": "line", "glyphs": fonts[DEFAULT]["glyphs"]}, separators=(",", ":")) + ";")
    with open(JS, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    print("fontdata.js", os.path.getsize(JS) // 1024, "KB")


if __name__ == "__main__":
    main()
