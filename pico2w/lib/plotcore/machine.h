// The G-code machine: turns one line of G-code into motion and a reply.
// Runs on the motion core only.
#pragma once
#include <string>
#include "hal.h"
#include "motion.h"

class Machine {
 public:
  Machine(Hal &hal, Settings &cfg) : hal(hal), cfg(cfg), motion(hal) {
    motion.abortFlag = &abortReq;
    motion.overridePct = &overridePct;
  }

  Hal &hal;
  Settings &cfg;
  Motion motion;

  // state readable from the other core
  volatile bool abortReq = false;
  volatile float overridePct = 100.0f;
  volatile float x = 0, y = 0;        // mm
  volatile bool penIsDown = false;
  volatile float penAngle = 0;
  float penLoadAngle() const;         // the angle for loading a pen: cfg.penLoad degrees short of pen down, never past pen up
  volatile bool homed = false;
  volatile bool relative = false;
  volatile bool homing = false;
  volatile bool cfgDirty = false;      // settings changed by a command and not yet saved to flash
  char alarm[48] = "";                // non-empty = moves refused until cleared
  char message[48] = "";              // M117 text

  void begin();                       // after settings are loaded
  void applySettings();               // push cfg into the motion engine
  std::string execute(const char *line);
  void afterAbort();                  // resync position, lift pen
  void idleTick();                    // release coils when idle long enough
  void syncFromSteps();               // X and Y in mm, from the motors' step counts
  std::string settingsReport() const;
  std::string endstopReport();

 private:
  float feed_ = 0;                    // mm/min, modal; 0 = use cfg.drawSpeed
  bool inches_ = false;
  uint32_t lastActive_ = 0;

  float spm() const { return 0.5f * (cfg.stepsPerMmX + cfg.stepsPerMmY); }
  // Home is the corner the pen parks in: the low or the high end of each axis (homeDirX/Y).
  // X and Y are always measured from the bottom-left corner, so home at the top-left is X0 Y<height>.
  float homeX() const { return cfg.homeDirX >= 0 ? cfg.areaW : 0; }
  float homeY() const { return cfg.homeDirY >= 0 ? cfg.areaH : 0; }
  long sx(float mm) const;
  long sy(float mm) const;
  void penTo(float angle);
  void penUp();
  void penDown(float angle);
  void penLoad();
  bool dwell(uint32_t ms);
  std::string home(bool doX, bool doY);
  std::string homeAxis(int axis);
  std::string moveResult(bool ok, float tx, float ty);
};
