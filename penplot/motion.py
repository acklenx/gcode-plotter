"""Step generation: coordinated two-axis moves and the pen servo."""
import math
import threading
import time

# Half-step sequence for a 28BYJ-48 on a ULN2003; bit0 = IN1 ... bit3 = IN4.
HALF_STEP = (0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001)


class Motion:
    """Owns the two steppers. Positions are in half-steps."""

    def __init__(self, hw, cfg, clock=time.perf_counter, sleep=time.sleep):
        self.hw = hw
        m = cfg["motion"]
        self.max_speed = float(m["max_speed"])
        self.start_speed = float(m["start_speed"])
        self.accel = float(m["accel"])
        self.idle_release = float(m["idle_release"])
        self.sign = [-1 if cfg[a]["invert"] else 1 for a in ("x", "y")]
        self.pos = [0, 0]
        self.phase = [0, 0]      # index into HALF_STEP, independent of pos
        self.energized = False
        self.clock = clock
        self.sleep = sleep
        self._lock = threading.Lock()
        self._timer = None

    # -- coils ---------------------------------------------------------
    def _write(self, axis):
        self.hw.set_coils("xy"[axis], HALF_STEP[self.phase[axis] % 8])

    def energize(self):
        with self._lock:
            self._cancel_timer()
            if not self.energized:
                self._write(0)
                self._write(1)
                self.energized = True
                self.sleep(0.02)  # let the rotors settle onto the phase

    def release(self):
        with self._lock:
            self._cancel_timer()
            self.hw.set_coils("x", 0)
            self.hw.set_coils("y", 0)
            self.energized = False

    def _cancel_timer(self):
        if self._timer:
            self._timer.cancel()
            self._timer = None

    def _arm_timer(self):
        if self.idle_release > 0:
            with self._lock:
                self._cancel_timer()
                self._timer = threading.Timer(self.idle_release, self.release)
                self._timer.daemon = True
                self._timer.start()

    # -- moves ---------------------------------------------------------
    def set_position(self, x=None, y=None):
        if x is not None:
            self.pos[0] = int(x)
        if y is not None:
            self.pos[1] = int(y)

    def move_to(self, x, y, speed):
        self.move_path([(x, y)], speed)

    def move_path(self, points, speed):
        """Run through absolute step positions as one ramped motion.

        speed is along the path, in half-steps per second.
        """
        speed = min(float(speed), self.max_speed)
        segs = []
        total = 0.0
        px, py = self.pos
        for x, y in points:
            dx, dy = int(x) - px, int(y) - py
            if dx or dy:
                length = math.hypot(dx, dy)
                segs.append((dx, dy, length))
                total += length
                px, py = int(x), int(y)
        if not segs:
            return
        self.energize()
        v0 = min(self.start_speed, speed)
        v0sq, two_a = v0 * v0, 2.0 * self.accel
        clock, wait, pos, phase, sign = self.clock, self._wait_until, self.pos, self.phase, self.sign
        done = 0.0
        t = clock()
        try:
            for dx, dy, length in segs:
                major = 0 if abs(dx) >= abs(dy) else 1
                minor = 1 - major
                d = (dx, dy)
                n, m = abs(d[major]), abs(d[minor])
                smaj = 1 if d[major] > 0 else -1
                smin = 1 if d[minor] > 0 else -1
                ds = length / n
                err = n // 2
                for _ in range(n):
                    pos[major] += smaj
                    phase[major] += smaj * sign[major]
                    self._write(major)
                    err -= m
                    if err < 0:
                        err += n
                        pos[minor] += smin
                        phase[minor] += smin * sign[minor]
                        self._write(minor)
                    mid = done + ds / 2
                    v = math.sqrt(v0sq + two_a * min(mid, total - mid))
                    if v > speed:
                        v = speed
                    done += ds
                    t += ds / v
                    now = clock()
                    if now > t + 0.005:   # fell behind: never burst to catch up
                        t = now
                    wait(t)
        finally:
            self._arm_timer()

    def _wait_until(self, deadline):
        clock, sleep = self.clock, self.sleep
        while True:
            remaining = deadline - clock()
            if remaining <= 0:
                return
            if remaining > 0.0004:
                sleep(remaining - 0.0003)   # then spin for the last bit


def angle_to_us(angle):
    """Arduino Servo.write() mapping: 0..180 degrees -> 544..2400 us."""
    return 544.0 + (2400.0 - 544.0) * angle / 180.0


class Pen:
    """SG90 pen lift with the same eased motion as the original firmware."""

    MIN_DELAY = 0.012
    MAX_DELAY = 0.035
    RAMP = 0.25
    SETTLE = 0.2

    def __init__(self, hw, cfg, sleep=time.sleep):
        self.hw = hw
        self.up_angle = float(cfg["pen"]["up"])
        self.down_angle = float(cfg["pen"]["down"])
        self.sleep = sleep
        self.is_down = False
        self.angle = self.up_angle
        self.hw.set_servo(angle_to_us(self.angle))

    def goto(self, target):
        start = self.angle
        steps = int(round(abs(target - start)))
        for i in range(1, steps + 1):
            p = i / steps
            if p < self.RAMP:
                f = p / self.RAMP
            elif p > 1 - self.RAMP:
                f = (1 - p) / self.RAMP
            else:
                f = 1.0
            self.hw.set_servo(angle_to_us(start + (target - start) * p))
            self.sleep(self.MAX_DELAY + (self.MIN_DELAY - self.MAX_DELAY) * f)
        self.hw.set_servo(angle_to_us(target))
        self.angle = target

    def up(self):
        if self.is_down:
            self.goto(self.up_angle)
            self.is_down = False
            self.sleep(self.SETTLE)

    def down(self):
        if not self.is_down:
            self.goto(self.down_angle)
            self.is_down = True
            self.sleep(self.SETTLE)
