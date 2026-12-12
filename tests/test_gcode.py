import math

import pytest

from conftest import Rig


def test_replies_match_firmware(rig):
    ex = rig.gc.execute
    assert ex("G0 X1 Y2") == "OK"
    assert ex("G1 X2 Y2 F300") == "OK"
    assert ex("M3") == "OK PEN DOWN"
    assert ex("M114") == "X:2.00 Y:2.00 PEN:DOWN"
    assert ex("M5") == "OK PEN UP"
    assert ex("G28") == "OK HOMED"
    assert ex("G92") == "OK ORIGIN SET"
    assert ex("M17") == "OK"
    assert ex("M18") == "OK MOTORS OFF"
    assert ex("G90") == "OK"
    assert ex("") == "OK"
    assert ex("; just a comment") == "OK"
    assert ex("G99") == "ERR UNKNOWN G99"
    assert ex("M999") == "ERR UNKNOWN M999"
    assert ex("T1") == "ERR UNKNOWN CMD"
    assert ex("hello") == "ERR UNKNOWN CMD"


def test_moves_use_steps_per_mm(rig):
    rig.gc.execute("g1 x10.5 y-3.25 f500 ; lower case and comment")
    assert rig.hw.rotor == {"x": 1050, "y": -325}
    rig.gc.execute("G0 Y0")                 # X omitted: stays put
    assert rig.hw.rotor == {"x": 1050, "y": 0}


def test_no_rounding_drift_over_many_small_moves():
    r = Rig(motion__steps_per_mm=97.3)
    for i in range(1, 501):
        r.gc.execute(f"G1 X{i * 0.03:.2f} F500")
    assert r.hw.rotor["x"] == round(15.0 * 97.3)


def test_feed_rate_sets_speed_and_is_modal(rig):
    rig.gc.execute("G1 X40 F60")            # 1 mm/s = 100 steps/s, below start_speed
    assert rig.fc.t == pytest.approx(40.0, rel=0.02)
    t = rig.fc.t
    rig.gc.execute("G1 X0")                 # F carried over
    assert rig.fc.t - t == pytest.approx(40.0, rel=0.02)


def test_g92_shifts_origin_without_moving(rig):
    rig.gc.execute("G0 X5 Y5")
    assert rig.gc.execute("G92") == "OK ORIGIN SET"
    assert rig.gc.execute("M114") == "X:0.00 Y:0.00 PEN:UP"
    rig.gc.execute("G0 X1 Y1")
    assert rig.hw.rotor == {"x": 600, "y": 600}
    rig.gc.execute("G92 X10")
    assert rig.gc.execute("M114") == "X:10.00 Y:1.00 PEN:UP"


def test_relative_mode(rig):
    rig.gc.execute("G91")
    rig.gc.execute("G0 X2")
    rig.gc.execute("G0 X2 Y1")
    assert rig.hw.rotor == {"x": 400, "y": 100}
    rig.gc.execute("G90")
    rig.gc.execute("G0 X0 Y0")
    assert rig.hw.rotor == {"x": 0, "y": 0}


def _radii(rig, cx, cy):
    return [math.hypot(x - cx, y - cy) for x, y in rig.hw.trace]


def test_full_circle_g2(rig):
    rig.gc.execute("G0 X10 Y0")
    rig.hw.trace.clear()
    assert rig.gc.execute("G2 X10 Y0 I-10 J0 F500") == "OK"
    assert rig.hw.rotor == {"x": 1000, "y": 0}
    radii = _radii(rig, 0, 0)
    assert min(radii) > 1000 - 3 and max(radii) < 1000 + 3
    assert min(y for _, y in rig.hw.trace) < -990 and max(y for _, y in rig.hw.trace) > 990
    # clockwise from (10,0) heads into negative Y first
    assert rig.hw.trace[20][1] < 0


def test_quarter_arc_g3_direction(rig):
    rig.gc.execute("G0 X10 Y0")
    rig.hw.trace.clear()
    rig.gc.execute("G3 X0 Y10 I-10 J0")
    assert rig.hw.rotor == {"x": 0, "y": 1000}
    assert all(x >= -2 and y >= -2 for x, y in rig.hw.trace)   # stays in the first quadrant
    radii = _radii(rig, 0, 0)
    assert min(radii) > 997 and max(radii) < 1003


def test_arc_is_one_ramped_motion(rig):
    rig.gc.execute("G0 X10 Y0")
    t = rig.fc.t
    rig.gc.execute("G3 X-10 Y0 I-10 J0 F480")   # half circle, 31.4 mm at 8 mm/s
    assert rig.fc.t - t < 31.42 / 8 * 1.25


def test_pen_state_through_gcode(rig):
    rig.gc.execute("M3")
    assert rig.pen.is_down
    rig.gc.execute("G28")
    assert not rig.pen.is_down
