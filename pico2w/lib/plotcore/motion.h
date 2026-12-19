// Coordinated two-axis half-step motion for 28BYJ-48 motors.
//
// Both axes are stepped together along the true path (Bresenham); a whole line
// or arc is one motion with a single speed ramp. Speeds are in half-steps/s.
#pragma once
#include <math.h>
#include <stdlib.h>
#include "hal.h"

class Motion {
 public:
  explicit Motion(Hal &hal) : hal_(hal) {}

  float maxSpeed = 800.0f, startSpeed = 250.0f, accel = 1500.0f;
  long pos[2] = {0, 0};
  int dirSign[2] = {1, 1};              // -1 reverses that motor
  int y2Sign = -1;                      // the second Y motor against the first: -1 = mirrored (they face each other), 1 = the same way
  bool energized = false;
  volatile bool *abortFlag = nullptr;   // set true elsewhere to cut a move short
  volatile float *overridePct = nullptr;  // live speed scale, 100 = normal
  // Hard limits: stop if this axis' switch triggers while moving in limitDir.
  bool limitEnabled = false;
  int limitDir[2] = {-1, -1};
  bool endstopNC = false;
  int limitTripped = -1;                // axis that tripped, or -1
  // Backlash: the slack in each axis' drive, in steps. When an axis sets off the other way from its last move, the motor first turns this many
  // steps that are not counted in pos: they only take the slack up. Nothing is done before an axis' first move (which way the slack lies is not known).
  long backlash[2] = {0, 0};

  bool endstopTriggered(int axis) { return hal_.endstopClosed(axis) != endstopNC; }

  void energize() {
    if (energized) return;
    write(0);
    write(1);
    energized = true;
    waitUs(20000);
  }

  void release() {
    hal_.coils(0, 0);
    hal_.coils(1, 0);
    hal_.coils(2, 0);
    energized = false;
  }

  void setPosition(long x, long y) { pos[0] = x; pos[1] = y; }

  static float segLength(long x0, long y0, long x1, long y1) {
    return hypotf((float)(x1 - x0), (float)(y1 - y0));
  }

  void pathBegin(float totalLength, float speed) {
    total_ = totalLength;
    done_ = 0.0f;
    speed_ = speed > maxSpeed ? maxSpeed : speed;
    if (speed_ < 1.0f) speed_ = 1.0f;
    v0_ = startSpeed < speed_ ? startSpeed : speed_;
    limitTripped = -1;
    energize();
    next_ = hal_.micros();
    frac_ = 0.0f;
  }

  // Returns false if the move was cut short (abort or limit switch).
  bool pathTo(long x, long y) {
    long d[2] = {x - pos[0], y - pos[1]};
    if (d[0] == 0 && d[1] == 0) return true;
    for (int a = 0; a < 2; a++)
      if (d[a] && !turnTo(a, d[a] > 0 ? 1 : -1)) return false;
    int major = labs(d[0]) >= labs(d[1]) ? 0 : 1;
    int minor = 1 - major;
    long n = labs(d[major]), m = labs(d[minor]);
    int smaj = d[major] > 0 ? 1 : -1;
    int smin = d[minor] > 0 ? 1 : -1;
    float ds = hypotf((float)d[0], (float)d[1]) / (float)n;
    long err = n / 2;
    for (long k = 0; k < n; k++) {
      if (stopped()) return false;
      if (limitEnabled) {
        if (smaj == limitDir[major] && endstopTriggered(major)) { limitTripped = major; return false; }
        if (m && smin == limitDir[minor] && endstopTriggered(minor)) { limitTripped = minor; return false; }
      }
      stepAxis(major, smaj);
      err -= m;
      if (err < 0) {
        err += n;
        stepAxis(minor, smin);
      }
      float mid = done_ + ds * 0.5f;
      float rem = total_ - mid;
      float ramp = mid < rem ? mid : rem;
      if (ramp < 0.0f) ramp = 0.0f;
      float v = sqrtf(v0_ * v0_ + 2.0f * accel * ramp);
      if (v > speed_) v = speed_;
      if (overridePct) {
        float o = *overridePct;
        if (o < 10.0f) o = 10.0f;
        v *= o * 0.01f;
        if (v > maxSpeed * 1.5f) v = maxSpeed * 1.5f;
      }
      done_ += ds;
      waitInterval(ds / v * 1e6f);
    }
    return true;
  }

  bool lineTo(long x, long y, float speed) {
    pathBegin(segLength(pos[0], pos[1], x, y), speed);
    return pathTo(x, y);
  }

  // Arc in mm space: from (curX, curY) to (ex, ey) about centre (cx, cy).
  bool arc(float curX, float curY, float ex, float ey, float cx, float cy,
           bool clockwise, float spmX, float spmY, float speed) {
    float r = hypotf(curX - cx, curY - cy);
    long endX = lroundf(ex * spmX), endY = lroundf(ey * spmY);
    if (r < 0.01f) return lineTo(endX, endY, speed);
    float a0 = atan2f(curY - cy, curX - cx);
    float a1 = atan2f(ey - cy, ex - cx);
    float sweep;
    if (clockwise) {
      sweep = a0 - a1;
      if (sweep <= 1e-6f) sweep += 2.0f * (float)M_PI;
      sweep = -sweep;
    } else {
      sweep = a1 - a0;
      if (sweep <= 1e-6f) sweep += 2.0f * (float)M_PI;
    }
    long n = (long)ceilf(fabsf(sweep) * r / 0.25f);   // 0.25 mm chords
    if (n < 4) n = 4;
    for (int pass = 0; pass < 2; pass++) {            // 0 measures, 1 runs
      long px = pos[0], py = pos[1];
      float total = 0.0f;
      for (long i = 1; i <= n; i++) {
        long x, y;
        if (i == n) {
          x = endX;
          y = endY;
        } else {
          float a = a0 + sweep * (float)i / (float)n;
          x = lroundf((cx + r * cosf(a)) * spmX);
          y = lroundf((cy + r * sinf(a)) * spmY);
        }
        if (pass == 0) {
          total += segLength(px, py, x, y);
          px = x;
          py = y;
        } else if (!pathTo(x, y)) {
          return false;
        }
      }
      if (pass == 0) pathBegin(total, speed);
    }
    return true;
  }

  // Step one axis at a steady speed until its switch reads `until`, or maxSteps.
  // Returns steps taken, or -1 if it ran out or was aborted.
  long seek(int axis, int dir, float speed, long maxSteps, bool until) {
    energize();
    next_ = hal_.micros();
    frac_ = 0.0f;
    float v = startSpeed < speed ? startSpeed : speed;
    for (long k = 0; k < maxSteps; k++) {
      if (stopped()) return -1;
      if (endstopTriggered(axis) == until) return k;
      lastDir_[axis] = dir;                   // homing takes no slack up, but it does leave the slack on a known side
      stepAxis(axis, dir);
      if (v < speed) v += accel / v;          // gentle ramp
      if (v > speed) v = speed;
      waitInterval(1e6f / v);
    }
    return -1;
  }

  // Exactly n steps on one axis at a steady speed. False if aborted.
  bool nudge(int axis, int dir, long n, float speed) {
    energize();
    next_ = hal_.micros();
    frac_ = 0.0f;
    if (speed > startSpeed) speed = startSpeed;
    lastDir_[axis] = dir;
    for (long k = 0; k < n; k++) {
      if (stopped()) return false;
      stepAxis(axis, dir);
      waitInterval(1e6f / speed);
    }
    return true;
  }

  void waitUs(uint32_t us) {
    uint32_t start = hal_.micros();
    while ((uint32_t)(hal_.micros() - start) < us) {
    }
  }

 private:
  Hal &hal_;
  int phase_[2] = {0, 0};
  int lastDir_[2] = {0, 0};             // which way each axis last moved (0 = not yet)
public:
  // which of the eight half-steps each motor is on, and the coil pattern that goes with it (0 when resting)
  int phase(int axis) const { return phase_[axis] & 7; }
private:
  float total_ = 0, done_ = 0, speed_ = 0, v0_ = 0, frac_ = 0;
  uint32_t next_ = 0;

  bool stopped() { return abortFlag && *abortFlag; }

  void write(int axis) {
    static const uint8_t SEQ[8] = {0x1, 0x3, 0x2, 0x6, 0x4, 0xC, 0x8, 0x9};
    hal_.coils(axis, SEQ[phase_[axis] & 7]);
    if (axis == 1) hal_.coils(2, SEQ[(y2Sign * phase_[1]) & 7]);      // both Y motors always step together
  }

  // The axis is about to move in dir. If that is a turn-round, take the slack up first: steps the position does not count. False if stopped.
  bool turnTo(int axis, int dir) {
    int was = lastDir_[axis];
    lastDir_[axis] = dir;
    if (!was || was == dir || backlash[axis] <= 0) return true;
    float v = startSpeed > 20.0f ? startSpeed : 20.0f;      // from rest and back to rest: the speed that needs no ramp
    for (long k = 0; k < backlash[axis]; k++) {
      if (stopped()) return false;
      phase_[axis] += dir * dirSign[axis];
      write(axis);
      waitUs((uint32_t)(1e6f / v));
    }
    next_ = hal_.micros();      // the path's own clock starts again from here
    return true;
  }

  void stepAxis(int axis, int dir) {
    pos[axis] += dir;
    phase_[axis] += dir * dirSign[axis];
    write(axis);
  }

  void waitInterval(float us) {
    us += frac_;
    uint32_t whole = (uint32_t)us;
    frac_ = us - (float)whole;
    next_ += whole;
    uint32_t now = hal_.micros();
    if ((int32_t)(now - next_) > 5000) next_ = now;   // fell behind: never burst
    while ((int32_t)(hal_.micros() - next_) < 0) {
    }
  }
};
