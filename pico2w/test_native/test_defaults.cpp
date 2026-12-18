// The first-boot settings of the firmware as it is built (the DEFAULT_ flags in platformio.ini).
#include <stdio.h>
#include "machine.h"

int main() {
  Settings s;
  settingsDefaults(s);
  int fails = 0;
  auto check = [&](bool ok, const char *what) { if (!ok) { fails++; printf("FAIL %s\n", what); } };
  check(s.homeDirX == -1 && s.homeDirY == 1, "a new plotter's home corner is the top left");
  check(s.invertY == 1 && s.invertX == 0, "Y reversed, X not, as before the home corner moved");
  check(s.stepsPerMmX > 54 && s.stepsPerMmX < 54.2f, "54.1 steps per mm");
  check(settingsValid(s), "the defaults are valid settings");
  printf(fails ? "%d default checks FAILED\n" : "all default checks passed\n", fails);
  return fails ? 1 : 0;
}
