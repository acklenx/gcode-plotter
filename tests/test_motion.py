import math

import pytest

from conftest import Rig
from penplot.motion import angle_to_us


def test_axis_moves_exact_steps(rig):
    rig.motion.move_to(1234, 0, 800)
    assert rig.hw.rotor == {"x": 1234, "y": 0}
    rig.motion.move_to(-50, 0, 800)
    assert rig.hw.rotor == {"x": -50, "y": 0}
    assert rig.motion.pos == [-50, 0]


@pytest.mark.parametrize("target", [(1000, 1000), (1000, 370), (-333, 900), (7, -1000), (1, 1)])
def test_line_is_straight(rig, target):
    tx, ty = target
    rig.motion.move_to(tx, ty, 800)
    assert rig.hw.rotor == {"x": tx, "y": ty}
    length = math.hypot(tx, ty)
    worst = max(abs(x * ty - y * tx) / length for x, y in rig.hw.trace)
    assert worst <= 1.0     # never more than one half-step off the ideal line


def test_invert_reverses_rotation():
    r = Rig(x__invert=True)
    r.motion.move_to(100, 100, 800)
    assert r.hw.rotor == {"x": -100, "y": 100}
    assert r.motion.pos == [100, 100]


def test_long_move_time_matches_trapezoid(rig):
    v, v0, a, n = 800.0, 200.0, 1000.0, 8000
    rig.motion.move_to(n, 0, v)
    ramp_t = (v - v0) / a
    ramp_d = (v * v - v0 * v0) / (2 * a)
    expected = 2 * ramp_t + (n - 2 * ramp_d) / v
    assert rig.fc.t == pytest.approx(expected, rel=0.02)


def test_step_rate_never_exceeds_limits(rig):
    times = []
    orig = rig.hw.set_coils

    def spy(axis, bits):
        times.append(rig.fc.t)
        orig(axis, bits)

    rig.hw.set_coils = spy
    rig.motion.move_to(3000, 0, 5000)       # asks for more than max_speed
    gaps = [b - a for a, b in zip(times[3:], times[4:])]
    assert min(gaps) >= 1 / 800 * 0.99      # capped at max_speed
    assert gaps[0] <= 1 / 200 * 1.01        # starts at start_speed, not from rest
    assert gaps[0] > 2 * min(gaps)          # and really does ramp


def test_slow_feed_runs_at_constant_speed(rig):
    rig.motion.move_to(100, 0, 50)          # below start_speed: no ramp
    assert rig.fc.t == pytest.approx(100 / 50, rel=0.02)


def test_diagonal_speed_is_along_the_path(rig):
    rig.motion.move_to(4000, 4000, 100)
    assert rig.fc.t == pytest.approx(math.hypot(4000, 4000) / 100, rel=0.02)


def test_set_position_does_not_jerk_the_motor(rig):
    rig.motion.move_to(13, 5, 800)
    rig.motion.set_position(0, 0)
    rig.motion.move_to(10, 10, 800)         # Tracker asserts no phase skips
    assert rig.hw.rotor == {"x": 23, "y": 15}


def test_release_and_reenergize_keeps_phase(rig):
    rig.motion.move_to(5, 3, 800)
    rig.motion.release()
    assert rig.hw.coils == {"x": 0, "y": 0}
    rig.motion.move_to(6, 3, 800)
    assert rig.hw.rotor == {"x": 6, "y": 3}


def test_pen_angles_and_easing(rig):
    assert rig.hw.servo_us == pytest.approx(angle_to_us(80))
    rig.pen.down()
    assert rig.pen.is_down
    assert rig.hw.servo_us == pytest.approx(angle_to_us(95))
    moves = rig.hw.servo_log[1:]
    assert moves == sorted(moves) and len(moves) >= 15     # one degree at a time
    n = len(rig.hw.servo_log)
    rig.pen.down()                                         # already down: nothing
    assert len(rig.hw.servo_log) == n
    rig.pen.up()
    assert rig.hw.servo_us == pytest.approx(angle_to_us(80))


def test_servo_pulse_mapping():
    assert angle_to_us(0) == 544 and angle_to_us(180) == 2400
    assert angle_to_us(90) == pytest.approx(1472)
