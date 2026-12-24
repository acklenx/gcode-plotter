#include "machine.h"
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

void settingsDefaults(Settings &s) {
  memset(&s, 0, sizeof(s));
  s.magic = SETTINGS_MAGIC;
  s.version = SETTINGS_VERSION;
  s.size = sizeof(Settings);
  s.stepsPerMmX = s.stepsPerMmY = DEFAULT_STEPS_PER_MM;
  s.areaW = DEFAULT_AREA_W;
  s.areaH = DEFAULT_AREA_H;
  s.invertX = DEFAULT_INVERT_X;
  s.invertY = DEFAULT_INVERT_Y;
  s.maxSpeed = 8;
  s.drawSpeed = 8;
  s.startSpeed = 2.5f;
  s.accel = 15;
  s.penUp = DEFAULT_PEN_UP;
  s.penDown = DEFAULT_PEN_DOWN;
  s.penLoad = DEFAULT_PEN_LOAD;
  s.penSettleMs = 150;
  s.penRate = 70;
  s.endstops = 0;
  s.endstopNC = 0;
  s.homeDirX = DEFAULT_HOME_DIR_X;
  s.homeDirY = DEFAULT_HOME_DIR_Y;
  s.homeSpeed = 4;
  s.homeBackoff = 3;
  s.softLimits = 0;
  s.hardLimits = 1;
  s.idleReleaseS = 5;
  strcpy(s.name, "Pen Plotter");
  s.apPass[0] = 0;                     // the plotter's own network has no password unless one is chosen
  s.ipLast = 200;
  s.btWifi = BTWIFI_PAUSE;
  s.autoUpdate = 0;
  s.hwRev = DEFAULT_HW_REV;
  s.cloudLog = 1;
  s.logDetail = DEFAULT_LOG_DETAIL;
  s.wiring = DEFAULT_WIRING;
  memset(s.spare, 0, sizeof(s.spare));
}

// One step at a time, each version to the next, so settings from any older firmware arrive with their values kept:
// Version 3 had no ipLast; it sits in what was the unused last byte, so the size did not change.
// Version 4 had no backlash: the two values are added after everything else, and start at none.
// Version 5 had no btWifi: added after everything else, at its default (Wi-Fi paused while Bluetooth is connected).
// Version 6 had no autoUpdate or hwRev: they sit in what was padding (whatever the flash held); updates start off, and the
// plotter counts as the machine as built. Version 7 had no cloudLog (the last padding byte): on.
// Version 8 had no logDetail: added after its end with three spare bytes; the short log.
void settingsUpgrade(Settings &s) {
  if (s.magic != SETTINGS_MAGIC) return;
  if (s.size == SETTINGS_SIZE_V4 && s.version == 3) { s.ipLast = 200; s.version = 4; }
  if (s.size == SETTINGS_SIZE_V4 && s.version == 4) { s.backlashX = s.backlashY = 0; s.size = SETTINGS_SIZE_V5; s.version = 5; }
  if (s.size == SETTINGS_SIZE_V5 && s.version == 5) { s.btWifi = BTWIFI_PAUSE; s.size = SETTINGS_SIZE_V6; s.version = 6; }
  if (s.size == SETTINGS_SIZE_V6 && s.version == 6) { s.autoUpdate = 0; s.hwRev = DEFAULT_HW_REV; s.version = 7; }
  if (s.size == SETTINGS_SIZE_V6 && s.version == 7) { s.cloudLog = 1; s.version = 8; }
  if (s.size == SETTINGS_SIZE_V6 && s.version == 8) {
    s.logDetail = DEFAULT_LOG_DETAIL;
    s.wiring = WIRING_FLAT;            // a plotter that old was wired the earlier way
    memset(s.spare, 0, sizeof(s.spare));
    s.size = sizeof(Settings);
    s.version = 9;
  }
  // penLoad took a spare byte: 0 in everything saved before it existed. 0 is not a setting, so it becomes the default here, once, at load.
  if (s.size == sizeof(Settings) && s.version == 9 && s.penLoad == 0) s.penLoad = DEFAULT_PEN_LOAD;
}

bool settingsValid(const Settings &s) {
  return s.magic == SETTINGS_MAGIC && s.version == SETTINGS_VERSION && s.size == sizeof(Settings) &&
         s.stepsPerMmX >= 1 && s.stepsPerMmY >= 1 && s.maxSpeed > 0 &&
         s.backlashX >= 0 && s.backlashX <= BACKLASH_MAX && s.backlashY >= 0 && s.backlashY <= BACKLASH_MAX && s.btWifi <= BTWIFI_OFF && s.autoUpdate <= 1 && s.hwRev >= 1 && s.cloudLog <= 1 && s.logDetail <= 1 && s.wiring <= WIRING_UPRIGHT && s.penLoad <= PEN_LOAD_MAX;
}

// ---------- helpers ----------
static std::string fnum(float v, int dec = 2) { return fmtNum(v, dec); }

// Value of a G-code word (letter followed by a number) after the command itself.
static bool word(const char *line, char letter, float &out) {
  const char *p = line;
  while (*p && !isspace((unsigned char)*p)) p++;      // skip the command token
  for (; *p; p++) {
    if (*p == letter) {
      const char *q = p + 1;
      while (*q == ' ') q++;
      char *end;
      float v = strtof(q, &end);
      if (end != q) {
        out = v;
        return true;
      }
    }
  }
  return false;
}
static float wordOr(const char *line, char letter, float def) {
  float v;
  return word(line, letter, v) ? v : def;
}
static bool has(const char *line, char letter) {
  float v;
  return word(line, letter, v);
}
static float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

long Machine::sx(float mm) const { return lroundf(mm * cfg.stepsPerMmX); }
long Machine::sy(float mm) const { return lroundf(mm * cfg.stepsPerMmY); }

void Machine::syncFromSteps() {
  x = motion.pos[0] / cfg.stepsPerMmX;
  y = motion.pos[1] / cfg.stepsPerMmY;
}

void Machine::applySettings() {
  float s = spm();
  motion.maxSpeed = cfg.maxSpeed * s;
  motion.startSpeed = cfg.startSpeed * s;
  motion.accel = cfg.accel * s;
  motion.dirSign[0] = cfg.invertX ? -1 : 1;
  motion.dirSign[1] = cfg.invertY ? -1 : 1;
  motion.y2Sign = cfg.reverseY2 ? 1 : -1;
  motion.backlash[0] = lroundf(cfg.backlashX * cfg.stepsPerMmX);
  motion.backlash[1] = lroundf(cfg.backlashY * cfg.stepsPerMmY);
  motion.endstopNC = cfg.endstopNC;
  motion.limitEnabled = cfg.endstops && cfg.hardLimits;
  motion.limitDir[0] = cfg.homeDirX >= 0 ? 1 : -1;
  motion.limitDir[1] = cfg.homeDirY >= 0 ? 1 : -1;
  motion.setPosition(sx(x), sy(y));
}

void Machine::begin() {
  x = homeX();                       // the pen is expected to be parked at home when switched on
  y = homeY();
  applySettings();
  motion.release();
  penAngle = cfg.penUp;
  hal.servo(cfg.penUp);              // lift the pen at power-up
  penIsDown = false;
  lastActive_ = hal.millis();
}

// ---------- pen ----------
void Machine::penTo(float target) {
  target = clampf(target, SERVO_MIN, SERVO_MAX);
  float start = penAngle, dist = fabsf(target - start);
  if (dist > 0.01f) {
    float rate = cfg.penRate < 5 ? 5 : cfg.penRate;          // deg/s at cruise
    int steps = (int)ceilf(dist);
    for (int i = 1; i <= steps && !abortReq; i++) {
      float p = (float)i / steps;
      float ease = p < 0.25f ? p / 0.25f : (p > 0.75f ? (1.0f - p) / 0.25f : 1.0f);
      hal.servo(start + (target - start) * p);
      float msPerDeg = 1000.0f / rate;
      hal.delayMs((uint32_t)(msPerDeg * (1.0f + 2.0f * (1.0f - ease)) * dist / steps));
    }
    hal.servo(target);
    hal.delayMs(cfg.penSettleMs);
  }
  penAngle = target;
}

void Machine::penUp() {
  penTo(cfg.penUp);
  penIsDown = false;
}

void Machine::penDown(float angle) {
  penTo(angle);
  penIsDown = true;
}

float Machine::penLoadAngle() const {
  float span = cfg.penUp - cfg.penDown, d = cfg.penLoad ? cfg.penLoad : DEFAULT_PEN_LOAD;
  if (d > fabsf(span)) d = fabsf(span);
  return cfg.penDown + (span < 0 ? -d : d);
}

// The pen is not down for drawing: moves after this do not count as lines.
void Machine::penLoad() {
  penTo(penLoadAngle());
  penIsDown = false;
}

bool Machine::dwell(uint32_t ms) {
  uint32_t t0 = hal.millis();
  while ((uint32_t)(hal.millis() - t0) < ms) {
    if (abortReq) return false;
    hal.delayMs(ms - (hal.millis() - t0) > 10 ? 10 : 1);
  }
  return true;
}

// ---------- homing ----------
std::string Machine::homeAxis(int axis) {
  int dir = (axis == 0 ? cfg.homeDirX : cfg.homeDirY) >= 0 ? 1 : -1;
  float s = axis == 0 ? cfg.stepsPerMmX : cfg.stepsPerMmY;
  float travel = (axis == 0 ? cfg.areaW : cfg.areaH) * 1.5f + 40.0f;
  long maxSteps = lroundf(travel * s);
  long back = lroundf(cfg.homeBackoff * s);
  float fast = cfg.homeSpeed * s, slow = fast * 0.25f;
  const char *name = axis == 0 ? "X" : "Y";
  // already on the switch: move off it first
  if (motion.endstopTriggered(axis) && motion.seek(axis, -dir, fast, back * 4 + 50, false) < 0)
    return std::string("ERR HOMING ") + name + ": switch stays on";
  if (motion.seek(axis, dir, fast, maxSteps, true) < 0)
    return std::string("ERR HOMING ") + name + ": switch not found";
  if (motion.seek(axis, -dir, fast, back * 4 + 50, false) < 0)
    return std::string("ERR HOMING ") + name + ": switch stays on";
  if (!motion.nudge(axis, -dir, 20, fast)) return "ERR STOPPED";     // a little clear of it
  if (motion.seek(axis, dir, slow, back * 4 + 200, true) < 0)
    return std::string("ERR HOMING ") + name + ": lost the switch";
  if (!motion.nudge(axis, -dir, back, fast)) return "ERR STOPPED";   // back off to the working position
  motion.pos[axis] = dir < 0 ? 0 : lroundf((axis == 0 ? cfg.areaW : cfg.areaH) * s);
  return "";
}

std::string Machine::home(bool doX, bool doY) {
  penUp();
  if (!cfg.endstops) {
    // No switches fitted: "home" declares this spot the home corner.
    if (doX) { x = homeX(); }
    if (doY) { y = homeY(); }
    motion.setPosition(sx(x), sy(y));
    homed = true;
    alarm[0] = 0;
    return "OK HOMED (no switches: home set here)";
  }
  homing = true;
  bool savedLimit = motion.limitEnabled;
  motion.limitEnabled = false;
  std::string err;
  if (doX) err = homeAxis(0);
  if (err.empty() && doY) err = homeAxis(1);
  motion.limitEnabled = savedLimit;
  homing = false;
  syncFromSteps();
  if (!err.empty()) {
    homed = false;
    if (err != "ERR STOPPED") snprintf(alarm, sizeof(alarm), "%s", err.c_str() + 4);
    return err;
  }
  homed = true;
  alarm[0] = 0;
  return "OK HOMED";
}

std::string Machine::moveResult(bool ok, float tx, float ty) {
  if (ok) {
    x = tx;
    y = ty;
    return "OK";
  }
  syncFromSteps();
  if (motion.limitTripped >= 0) {
    snprintf(alarm, sizeof(alarm), "limit switch %s hit", motion.limitTripped == 0 ? "X" : "Y");
    homed = false;
    hal.servo(cfg.penUp);
    penAngle = cfg.penUp;
    penIsDown = false;
    return std::string("ERR LIMIT ") + (motion.limitTripped == 0 ? "X" : "Y");
  }
  return "ERR STOPPED";
}

void Machine::afterAbort() {
  syncFromSteps();
  bool was = abortReq;
  abortReq = false;                    // let the pen move
  penUp();
  relative = false;
  (void)was;
}

void Machine::idleTick() {
  if (cfg.idleReleaseS && motion.energized &&
      (uint32_t)(hal.millis() - lastActive_) > (uint32_t)cfg.idleReleaseS * 1000u)
    motion.release();
}

std::string Machine::settingsReport() const {
  return "OK STEPS/MM X:" + fnum(cfg.stepsPerMmX) + " Y:" + fnum(cfg.stepsPerMmY) + " AREA:" + fnum(cfg.areaW, 0) + "x" +
         fnum(cfg.areaH, 0) + " MAX:" + fnum(cfg.maxSpeed, 1) + " DRAW:" + fnum(cfg.drawSpeed, 1) + " START:" +
         fnum(cfg.startSpeed, 1) + " ACCEL:" + fnum(cfg.accel, 0) + " PENUP:" + fnum(cfg.penUp, 0) + " PENDOWN:" +
         fnum(cfg.penDown, 0) + " PENLOAD:" + fnum(cfg.penLoad ? cfg.penLoad : DEFAULT_PEN_LOAD, 0) + " ENDSTOPS:" + std::to_string((int)cfg.endstops) + " SOFT:" + std::to_string((int)cfg.softLimits);
}

std::string Machine::endstopReport() {
  if (!cfg.endstops) return "OK ENDSTOPS: none fitted";
  return std::string("OK X:") + (motion.endstopTriggered(0) ? "TRIGGERED" : "open") +
         " Y:" + (motion.endstopTriggered(1) ? "TRIGGERED" : "open");
}

// ---------- the interpreter ----------
std::string Machine::execute(const char *rawLine) {
  lastActive_ = hal.millis();
  // M117 keeps its text as typed
  {
    const char *p = rawLine;
    while (*p == ' ') p++;
    if ((p[0] == 'M' || p[0] == 'm') && strncmp(p + 1, "117", 3) == 0 && (p[4] == ' ' || p[4] == 0)) {
      p += 4;
      while (*p == ' ') p++;
      snprintf(message, sizeof(message), "%s", p);
      return "OK";
    }
  }
  char line[100];
  size_t n = 0;
  bool paren = false;
  for (const char *p = rawLine; *p && n < sizeof(line) - 1; p++) {
    if (*p == ';') break;
    if (*p == '(') { paren = true; continue; }
    if (*p == ')') { paren = false; continue; }
    if (paren) continue;
    line[n++] = (char)toupper((unsigned char)*p);
  }
  while (n && isspace((unsigned char)line[n - 1])) n--;
  line[n] = 0;
  const char *l = line;
  while (*l == ' ') l++;
  if (!*l) return "OK";
  if (*l == 'N' && isdigit((unsigned char)l[1])) {     // line numbers: skip
    while (*l && *l != ' ') l++;
    while (*l == ' ') l++;
  }
  if (*l == '?') {
    return std::string("X:") + fnum(x) + " Y:" + fnum(y) + " PEN:" + (penIsDown ? "DOWN" : "UP") +
           " HOMED:" + (homed ? "1" : "0") + (alarm[0] ? std::string(" ALARM:") + alarm : "");
  }
  char cmd = *l;
  if ((cmd != 'G' && cmd != 'M') || !isdigit((unsigned char)l[1])) return "ERR UNKNOWN CMD";
  int code = atoi(l + 1);
  float unit = inches_ ? 25.4f : 1.0f;
  float sp = spm();

  if (cmd == 'G') {
    switch (code) {
      case 0:
      case 1:
      case 2:
      case 3: {
        if (alarm[0]) return std::string("ERR ALARM: ") + alarm + " (home or send M999)";
        float tx, ty;
        if (relative) {
          tx = x + wordOr(l, 'X', 0) * unit;
          ty = y + wordOr(l, 'Y', 0) * unit;
        } else {
          tx = has(l, 'X') ? wordOr(l, 'X', 0) * unit : (float)x;
          ty = has(l, 'Y') ? wordOr(l, 'Y', 0) * unit : (float)y;
        }
        float f;
        if (word(l, 'F', f) && f > 0) feed_ = f * unit;
        if (cfg.softLimits && (tx < -0.01f || ty < -0.01f || tx > cfg.areaW + 0.01f || ty > cfg.areaH + 0.01f))
          return "ERR SOFT LIMIT";
        float speed = code == 0 ? motion.maxSpeed : (feed_ > 0 ? feed_ / 60.0f : cfg.drawSpeed) * sp;
        if (speed < 5) speed = 5;
        if (code <= 1) return moveResult(motion.lineTo(sx(tx), sy(ty), speed), tx, ty);
        float cx, cy;
        float r;
        if (word(l, 'R', r)) {
          // centre from radius: the shorter arc for R > 0, the longer for R < 0
          r *= unit;
          float dx = tx - x, dy = ty - y, d = hypotf(dx, dy);
          if (d < 1e-4f || d > 2 * fabsf(r) + 1e-3f) return "ERR ARC RADIUS";
          float h = sqrtf(fmaxf(0.0f, r * r - d * d / 4));
          float mx = x + dx / 2, my = y + dy / 2;
          float sgn = ((code == 2) != (r < 0)) ? -1.0f : 1.0f;
          cx = mx - sgn * h * dy / d;
          cy = my + sgn * h * dx / d;
        } else {
          cx = x + wordOr(l, 'I', 0) * unit;
          cy = y + wordOr(l, 'J', 0) * unit;
        }
        return moveResult(motion.arc(x, y, tx, ty, cx, cy, code == 2, cfg.stepsPerMmX, cfg.stepsPerMmY, speed), tx, ty);
      }
      case 4: {
        float ms = has(l, 'S') ? wordOr(l, 'S', 0) * 1000.0f : wordOr(l, 'P', 0);
        return dwell((uint32_t)clampf(ms, 0, 600000)) ? "OK" : "ERR STOPPED";
      }
      case 20:
        inches_ = true;
        return "OK";
      case 21:
        inches_ = false;
        return "OK";
      case 28: {
        bool hx = strchr(l + 3, 'X') != nullptr, hy = strchr(l + 3, 'Y') != nullptr;
        if (!hx && !hy) hx = hy = true;
        return home(hx, hy);
      }
      case 90:
        relative = false;
        return "OK";
      case 91:
        relative = true;
        return "OK";
      case 92: {
        bool hx = has(l, 'X'), hy = has(l, 'Y');
        if (!hx && !hy) {
          x = 0;
          y = 0;
        } else {
          if (hx) x = wordOr(l, 'X', 0) * unit;
          if (hy) y = wordOr(l, 'Y', 0) * unit;
        }
        motion.setPosition(sx(x), sy(y));
        homed = true;
        return "OK ORIGIN SET";
      }
    }
    return std::string("ERR UNKNOWN G") + std::to_string(code);
  }

  switch (code) {
    case 0:
    case 1:
      return "OK";                       // pauses are handled by the job runner
    case 3:
    case 4: {
      float a = wordOr(l, 'S', cfg.penDown);
      penDown(a);
      return abortReq ? "ERR STOPPED" : "OK PEN DOWN";
    }
    case 5:
      penUp();
      return abortReq ? "ERR STOPPED" : "OK PEN UP";
    case 17:
      motion.energize();
      return "OK";
    case 18:
    case 84:
      motion.release();
      return "OK MOTORS OFF";
    case 92: {
      float v;
      if (word(l, 'S', v) && v >= 1 && v <= 4000) cfg.stepsPerMmX = cfg.stepsPerMmY = v;
      if (word(l, 'X', v) && v >= 1 && v <= 4000) cfg.stepsPerMmX = v;
      if (word(l, 'Y', v) && v >= 1 && v <= 4000) cfg.stepsPerMmY = v;
      if (has(l, 'S') || has(l, 'X') || has(l, 'Y')) cfgDirty = true;
      applySettings();
      return settingsReport();
    }
    case 114:
      return std::string("X:") + fnum(x) + " Y:" + fnum(y) + " PEN:" + (penIsDown ? "DOWN" : "UP");
    case 115:
      return "OK FIRMWARE_NAME:PenPlotter-Pico2W FIRMWARE_VERSION:" PLOTTER_VERSION " MACHINE_TYPE:XY-pen-plotter";
    case 119:
      return endstopReport();
    case 203:
      cfg.maxSpeed = clampf(wordOr(l, 'S', cfg.maxSpeed), 0.5f, SPEED_CEILING);
      cfgDirty = cfgDirty || has(l, 'S');
      applySettings();
      return settingsReport();
    case 204:
      cfg.accel = clampf(wordOr(l, 'S', cfg.accel), 0.5f, ACCEL_CEILING);
      cfgDirty = cfgDirty || has(l, 'S');
      applySettings();
      return settingsReport();
    case 205:
      cfg.startSpeed = clampf(wordOr(l, 'S', cfg.startSpeed), 0.1f, SPEED_CEILING);
      cfgDirty = cfgDirty || has(l, 'S');
      applySettings();
      return settingsReport();
    case 211: {
      float v;
      if (word(l, 'S', v)) { cfg.softLimits = v != 0; cfgDirty = true; }
      return std::string("OK SOFT LIMITS ") + (cfg.softLimits ? "ON" : "OFF");
    }
    case 220:
      overridePct = clampf(wordOr(l, 'S', 100), 10, 200);
      return std::string("OK SPEED ") + fnum(overridePct, 0) + "%";
    case 280: {
      float a = clampf(wordOr(l, 'S', penAngle), SERVO_MIN, SERVO_MAX);
      penTo(a);
      return std::string("OK SERVO ") + fnum(a, 0);
    }
    case 281:
      cfg.penUp = clampf(wordOr(l, 'U', cfg.penUp), SERVO_MIN, SERVO_MAX);
      cfg.penDown = clampf(wordOr(l, 'D', cfg.penDown), SERVO_MIN, SERVO_MAX);
      if (has(l, 'L')) cfg.penLoad = (uint8_t)clampf(wordOr(l, 'L', DEFAULT_PEN_LOAD), 1, PEN_LOAD_MAX);
      cfgDirty = cfgDirty || has(l, 'U') || has(l, 'D') || has(l, 'L');
      penTo(penIsDown ? cfg.penDown : cfg.penUp);
      return settingsReport();
    case 282:
      penLoad();
      return std::string("OK PEN LOAD ") + fnum(penAngle, 0);
    case 400:
      return "OK";
    case 500:
      if (!hal.saveSettings(&cfg, sizeof(cfg))) return "ERR SAVE FAILED";
      cfgDirty = false;
      return "OK SAVED (kept through power cycles)";
    case 501: {
      Settings s;
      if (!hal.loadSettings(&s, sizeof(s))) return "ERR NOTHING SAVED";
      settingsUpgrade(s);
      if (!settingsValid(s)) return "ERR NOTHING SAVED";
      cfg = s;
      cfgDirty = false;
      applySettings();
      return settingsReport();
    }
    case 502: {
      char ssid[33], pass[65];
      memcpy(ssid, cfg.ssid, sizeof(ssid));
      memcpy(pass, cfg.pass, sizeof(pass));
      settingsDefaults(cfg);
      memcpy(cfg.ssid, ssid, sizeof(ssid));
      memcpy(cfg.pass, pass, sizeof(pass));
      cfgDirty = true;
      applySettings();
      return settingsReport();
    }
    case 503:
      return settingsReport();
    case 552:
      return std::string("OK NET ") + hal.netJson();
    case 999:
      alarm[0] = 0;
      return "OK ALARM CLEARED";
  }
  return std::string("ERR UNKNOWN M") + std::to_string(code);
}
