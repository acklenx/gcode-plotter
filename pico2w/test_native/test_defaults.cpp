// The first-boot settings of the firmware as it is built (the DEFAULT_ flags in platformio.ini).
#include <stdio.h>
#include "machine.h"

int main() {
  Settings s;
  settingsDefaults(s);
  int fails = 0;
  auto check = [&](bool ok, const char *what) { if (!ok) { fails++; printf("FAIL %s\n", what); } };
  check(s.homeDirX == -1 && s.homeDirY == 1, "a new plotter's home corner is the top left");
  check(s.invertX == 1 && s.invertY == 0, "X reversed, Y not: the ribbons sit on the pins IN4 to IN1 (2026-12-18)");
  check(s.stepsPerMmX > 54 && s.stepsPerMmX < 54.2f, "54.1 steps per mm");
  check(s.areaW == 65 && s.areaH == 55, "a 65 x 55 mm drawing area");
  check(settingsValid(s), "the defaults are valid settings");
  printf(fails ? "%d default checks FAILED\n" : "all default checks passed\n", fails);
  return fails ? 1 : 0;
}
