// Automatic updates (setting autoUpdate, off unless chosen): the plotter itself looks at the published app and firmware
// (the playground site, UPDATE_BASE) every 5 minutes while nobody is using it, and brings itself up to date.
//
// Releases say which hardware they are for (release.h): the plotter reads that first, and installs a firmware by itself only if
// the release lists its board, flash layout and hardware revision as working; "manual" ones are only reported (the app offers
// them, with what to set up), the rest never. The app's files are fetched only if this firmware speaks the API the app needs.
//
// It always compares itself with the newest whole release, never with the one before it, so missing any number of releases
// does not matter:
//   app       www/index.txt lists every file of the newest app by fingerprint; only the files the plotter lacks are fetched,
//             each checked against its fingerprint, then the new list is switched to in one step (webstore.h).
//   firmware  fw/index.txt is "<fingerprint> <size> <id>"; if id is not this firmware's FW_ID, the whole gzipped image is
//             fetched and checked, and installed (PicoOTA, at a restart) only once nobody has used the plotter for a while.
//
// Never while in use: a look starts only when nothing has asked the plotter anything for QUIET_MS and it is not drawing or
// moving; anything that arrives in the meantime (a request over Wi-Fi, Bluetooth or USB, a drawing) stops it, and it tries
// again later. Flash writes pause both cores for a moment, so none happen while the motors are needed.
// It needs the internet, so only on the saved (home) Wi-Fi, not on the plotter's own network.
#pragma once
#include <stdint.h>
#include <string>
#include <vector>
#include "hal.h"
#include "webstore.h"
#include "release.h"

class AutoUpdate {
 public:
  AutoUpdate(Hal &hal, web::Store &store) : hal_(hal), store_(store) {}
  static const uint32_t FIRST_MS = 3 * 60000UL;          // the first look, this long after joining the home Wi-Fi
  static const uint32_t EVERY_MS = 5 * 60000UL;          // then every 5 minutes (two small files over HTTPS each time)
  static const uint32_t RETRY_MS = 5 * 60000UL;          // after a look that failed or was interrupted
  static const uint32_t QUIET_MS = 2 * 60000UL;          // nobody has asked anything for this long: the plotter is not in use
  static const uint32_t INSTALL_QUIET_MS = 10 * 60000UL; // a new firmware restarts the plotter: wait longer before that
  static const uint32_t STALL_MS = 20000;                 // a download that sends nothing for this long has failed

  void begin();      // after the file system and the store are up
  // Called from the main loop. enabled: the setting. idle: not drawing or moving. quietMs: since the last request of any kind.
  // Returns true when a new firmware has been handed to the boot loader: the caller restarts the plotter.
  bool tick(uint32_t now, bool enabled, bool idle, uint32_t quietMs, int hwRev = DEFAULT_HW_REV);
  void checkNow() { manual_ = true; }                     // "Check now": once, even if the setting is off, even while in use
  bool busy() const { return st_ != IDLE && st_ != WAIT_INSTALL; }   // downloading: manual updates wait
  std::string json(uint32_t now, bool enabled) const;    // GET /api/update
  const std::string &result() const { return result_; }

 private:
  enum St : uint8_t { IDLE, WEB_INDEX, WEB_FILE, FW_INDEX, FW_FILE, WAIT_INSTALL };
  Hal &hal_;
  web::Store &store_;
  St st_ = IDLE;
  bool manual_ = false, running_manual_ = false;
  bool wasOnline_ = false, armed_ = false;
  uint32_t nextAt_ = 0;
  bool checked_ = false;
  uint32_t lastAt_ = 0;
  std::string result_ = "not checked yet";
  std::string triedId_;                // a firmware handed to the boot loader before the last restart (/upd.txt)
  // the update being fetched
  std::vector<web::File> need_;
  size_t needAt_ = 0;
  uint32_t appFiles_ = 0;
  std::string fwFp_, fwId_;
  uint32_t fwSize_ = 0;
  Release rel_;                       // what the newest release says about itself (release.h)
  Fit fit_ = FIT_NO;
  std::string fitWhy_;
  bool haveRel_ = false;
  std::string appNote_;               // what happened to the app this look
  // the download under way
  bool open_ = false;
  std::string url_, intoFile_, text_, wantFp_;
  bool toText_ = false;
  long length_ = -1;
  uint32_t got_ = 0, lastByte_ = 0;
  web::Sha256 sha_;
  uint32_t doneBytes_ = 0, totalBytes_ = 0;

  bool startFetch(const std::string &rel, const std::string &file, const std::string &fp, uint32_t size);
  int pump(uint32_t now);              // 1: finished and checked, 0: more to come, -1: failed (result_ says why)
  void stopFetch();
  void finish(uint32_t now, const std::string &result, bool ok);
  void nextFile(uint32_t now);
  void releaseDone(uint32_t now, int hwRev);
  void firmwareStep(uint32_t now);
};
