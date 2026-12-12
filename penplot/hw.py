"""Hardware backends: real GPIO through lgpio, and a mock for dry runs/tests."""
import os
import time

AXES = ("x", "y")


class MockHardware:
    """Records what would have been sent to the pins."""

    def __init__(self, cfg=None):
        self.coils = {"x": 0, "y": 0}
        self.coil_log = []      # (axis, bits)
        self.servo_us = None
        self.servo_log = []
        self.closed = False

    def set_coils(self, axis, bits):
        self.coils[axis] = bits
        self.coil_log.append((axis, bits))

    def set_servo(self, us):
        self.servo_us = us
        self.servo_log.append(us)

    def close(self):
        self.closed = True


class SysfsPWM:
    """Hardware PWM via /sys/class/pwm (needs dtoverlay=pwm in config.txt)."""

    CHANNEL = {12: 0, 18: 0, 13: 1, 19: 1}
    PERIOD_NS = 20_000_000  # 50 Hz

    def __init__(self, pin, chip="/sys/class/pwm/pwmchip0"):
        if pin not in self.CHANNEL:
            raise OSError(f"GPIO {pin} has no hardware PWM")
        ch = self.CHANNEL[pin]
        self.dir = f"{chip}/pwm{ch}"
        if not os.path.isdir(self.dir):
            self._write(f"{chip}/export", ch)
        # udev needs a moment to fix permissions on the new node
        deadline = time.monotonic() + 2.0
        while True:
            try:
                self._write(f"{self.dir}/period", self.PERIOD_NS)
                break
            except OSError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.05)
        self.enabled = False

    @staticmethod
    def _write(path, value):
        with open(path, "w") as f:
            f.write(str(value))

    def set(self, us):
        if us is None:
            self._write(f"{self.dir}/enable", 0)
            self.enabled = False
            return
        self._write(f"{self.dir}/duty_cycle", int(us * 1000))
        if not self.enabled:
            self._write(f"{self.dir}/enable", 1)
            self.enabled = True


class LgpioHardware:
    """Drives two ULN2003 boards and a servo from the Pi's GPIO header."""

    def __init__(self, cfg):
        import lgpio
        self.lg = lgpio
        self.h = lgpio.gpiochip_open(0)
        self.pins = {a: list(cfg[a]["pins"]) for a in AXES}
        self.coils = {a: 0 for a in AXES}
        for a in AXES:
            for p in self.pins[a]:
                lgpio.gpio_claim_output(self.h, p, 0)
        self.servo_pin = cfg["pen"]["pin"]
        self.pwm = None
        driver = cfg["pen"]["driver"]
        if driver in ("auto", "pwm"):
            try:
                self.pwm = SysfsPWM(self.servo_pin)
            except OSError:
                if driver == "pwm":
                    raise
        if self.pwm is None:
            lgpio.gpio_claim_output(self.h, self.servo_pin, 0)
        self.servo_driver = "pwm" if self.pwm else "lgpio"

    def set_coils(self, axis, bits):
        changed = bits ^ self.coils[axis]
        for i, pin in enumerate(self.pins[axis]):
            if changed >> i & 1:
                self.lg.gpio_write(self.h, pin, bits >> i & 1)
        self.coils[axis] = bits

    def set_servo(self, us):
        if self.pwm:
            self.pwm.set(us)
        else:
            self.lg.tx_servo(self.h, self.servo_pin, int(us) if us else 0)

    def close(self):
        for a in AXES:
            self.set_coils(a, 0)
        self.set_servo(None)
        self.lg.gpiochip_close(self.h)


def open_hardware(cfg, dry=False):
    return MockHardware(cfg) if dry else LgpioHardware(cfg)
