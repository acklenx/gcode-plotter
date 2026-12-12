import copy
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from penplot import config
from penplot.gcode import Interpreter
from penplot.hw import MockHardware
from penplot.motion import HALF_STEP, Motion, Pen


class FakeClock:
    """Time that only moves when someone sleeps (plus a tick per reading)."""

    def __init__(self):
        self.t = 0.0

    def clock(self):
        self.t += 1e-7
        return self.t

    def sleep(self, d):
        self.t += max(0.0, d)


class Tracker(MockHardware):
    """Decodes coil patterns back into rotor positions, checking every step."""

    def __init__(self):
        super().__init__()
        self.rotor = {"x": 0, "y": 0}
        self.last = {"x": None, "y": None}
        self.trace = []     # (x, y) after every coil change

    def set_coils(self, axis, bits):
        super().set_coils(axis, bits)
        if bits == 0:
            return
        idx = HALF_STEP.index(bits)
        if self.last[axis] is not None:
            d = (idx - self.last[axis]) % 8
            assert d in (0, 1, 7), f"{axis} skipped a phase: {self.last[axis]} -> {idx}"
            self.rotor[axis] += {0: 0, 1: 1, 7: -1}[d]
        self.last[axis] = idx
        self.trace.append((self.rotor["x"], self.rotor["y"]))


class Rig:
    def __init__(self, **overrides):
        self.cfg = copy.deepcopy(config.DEFAULTS)
        self.cfg["motion"]["idle_release"] = 0
        for key, value in overrides.items():
            section, name = key.split("__")
            self.cfg[section][name] = value
        self.fc = FakeClock()
        self.hw = Tracker()
        self.motion = Motion(self.hw, self.cfg, clock=self.fc.clock, sleep=self.fc.sleep)
        self.pen = Pen(self.hw, self.cfg, sleep=self.fc.sleep)
        self.gc = Interpreter(self.motion, self.pen, self.cfg)


@pytest.fixture
def rig():
    return Rig()
