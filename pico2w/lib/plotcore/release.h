// What a published release says about itself, and whether it is for this plotter (fw/index.txt on the update site).
//
//   <fingerprint> <size> <firmware id>          the firmware image (fw/firmware.gz); always the first line
//   board pico2w                                the firmware is built for this board only
//   layout 1                                    flash layout (where the firmware, the app's files and the settings sit):
//                                               a different one can only be flashed with the USB cable
//   api 1                                       the API level the release's firmware speaks
//   appneeds 1                                  the release's app needs firmware of at least this API level
//   works 1 | <text>                            hardware revisions it installs on by itself
//   manual 2,3 | <text>                         revisions it works on after setting up by hand: offered, never installed by itself
//   no - | <text>                               what it does not work on at all ("-": no revision numbers, only the words)
//
// A revision that is in none of the three lists is treated as "no": nothing is installed on hardware the release does not
// name. The words are for people (Settings, About and the docs); the numbers decide. This plotter's revision is the setting
// hwRev (1: the machine as built, see docs/hardware.md).
#pragma once
#include <string>
#include <vector>

struct Release {
  std::string fp, id;
  unsigned long size = 0;
  std::string board;
  int layout = -1, api = -1, appNeeds = -1;
  struct Group { std::vector<int> revs; std::string note; };
  Group works, manual, no;
};
bool parseRelease(const std::string &text, Release &out);      // false: no readable first line

enum Fit { FIT_AUTO, FIT_MANUAL, FIT_NO, FIT_BOARD, FIT_LAYOUT };
// Is this release for a plotter of this board, flash layout and hardware revision? why: the words to show.
Fit releaseFit(const Release &r, const char *board, int layout, int hwRev, std::string &why);
const char *fitName(Fit f);
