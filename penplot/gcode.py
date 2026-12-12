"""G-code interpreter. Commands and replies match the PenPlotter_Pico firmware."""
import math
import re

BANNER = "OK PLOTTER READY"
_WORD = re.compile(r"([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))")
_PAREN = re.compile(r"\([^)]*\)")

ARC_SEGMENT_MM = 0.25


class Interpreter:
    def __init__(self, motion, pen, cfg):
        self.motion = motion
        self.pen = pen
        self.spm = float(cfg["motion"]["steps_per_mm"])
        self.x = 0.0
        self.y = 0.0
        self.feed = 500.0       # mm/min, firmware default
        self.relative = False

    # -- helpers -------------------------------------------------------
    def _steps(self, mm):
        return int(round(mm * self.spm))

    def _target(self, words):
        if self.relative:
            return self.x + words.get("X", 0.0), self.y + words.get("Y", 0.0)
        return words.get("X", self.x), words.get("Y", self.y)

    def _feed_speed(self, words):
        if "F" in words and words["F"] > 0:
            self.feed = words["F"]
        return max(10.0, self.feed * self.spm / 60.0)

    # -- entry point ---------------------------------------------------
    def execute(self, line):
        """Run one line of G-code and return the firmware-style reply."""
        line = _PAREN.sub("", line.split(";", 1)[0]).strip().upper()
        if not line:
            return "OK"
        found = _WORD.findall(line)
        if not found or found[0][0] not in "GM":
            return "ERR UNKNOWN CMD"
        letter, code = found[0][0], int(float(found[0][1]))
        words = {k: float(v) for k, v in found[1:]}
        handler = getattr(self, f"_{letter}{code}", None)
        if handler is None:
            return f"ERR UNKNOWN {letter}{code}"
        return handler(words) or "OK"

    # -- G codes -------------------------------------------------------
    def _G0(self, w):
        x, y = self._target(w)
        self.motion.move_to(self._steps(x), self._steps(y), self.motion.max_speed)
        self.x, self.y = x, y

    def _G1(self, w):
        x, y = self._target(w)
        self.motion.move_to(self._steps(x), self._steps(y), self._feed_speed(w))
        self.x, self.y = x, y

    def _arc(self, w, clockwise):
        ex, ey = self._target(w)
        oi, oj = w.get("I", 0.0), w.get("J", 0.0)
        speed = self._feed_speed(w)
        r = math.hypot(oi, oj)
        if r < 0.01:
            self.motion.move_to(self._steps(ex), self._steps(ey), speed)
            self.x, self.y = ex, ey
            return
        cx, cy = self.x + oi, self.y + oj
        a0 = math.atan2(self.y - cy, self.x - cx)
        a1 = math.atan2(ey - cy, ex - cx)
        if clockwise:
            sweep = a0 - a1
            if sweep <= 0:
                sweep += 2 * math.pi
            sweep = -sweep
        else:
            sweep = a1 - a0
            if sweep <= 0:
                sweep += 2 * math.pi
        n = max(4, math.ceil(abs(sweep) * r / ARC_SEGMENT_MM))
        pts = []
        for i in range(1, n):
            a = a0 + sweep * i / n
            pts.append((self._steps(cx + r * math.cos(a)), self._steps(cy + r * math.sin(a))))
        pts.append((self._steps(ex), self._steps(ey)))
        self.motion.move_path(pts, speed)
        self.x, self.y = ex, ey

    def _G2(self, w):
        self._arc(w, True)

    def _G3(self, w):
        self._arc(w, False)

    def _G28(self, w):
        # No limit switches: "home" means "here is the origin", as in the firmware.
        self.motion.set_position(0, 0)
        self.x = self.y = 0.0
        self.pen.up()
        return "OK HOMED"

    def _G90(self, w):
        self.relative = False

    def _G91(self, w):
        self.relative = True

    def _G92(self, w):
        if "X" not in w and "Y" not in w:
            w = {"X": 0.0, "Y": 0.0}
        if "X" in w:
            self.x = w["X"]
            self.motion.set_position(x=self._steps(self.x))
        if "Y" in w:
            self.y = w["Y"]
            self.motion.set_position(y=self._steps(self.y))
        return "OK ORIGIN SET"

    # -- M codes -------------------------------------------------------
    def _M3(self, w):
        self.pen.down()
        return "OK PEN DOWN"

    def _M5(self, w):
        self.pen.up()
        return "OK PEN UP"

    def _M17(self, w):
        self.motion.energize()

    def _M18(self, w):
        self.motion.release()
        return "OK MOTORS OFF"

    def _M114(self, w):
        return f"X:{self.x:.2f} Y:{self.y:.2f} PEN:{'DOWN' if self.pen.is_down else 'UP'}"
