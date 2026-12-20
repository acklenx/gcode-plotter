// The plotter's own log: what happened on the plotter and when (commands with how long they waited and ran, connections and
// drops, Wi-Fi changes, main-loop hold-ups, alarms, drawings, refused requests, updates). The last LINES lines, in memory only
// (writing flash would pause the motors), so it starts again at each restart. GET /api/devlog hands it to the app, which shows
// it next to its own log on the phone's clock. Either core may write to it, without a lock: a line takes its number from an
// atomic counter, so the motor core never waits for someone reading the log (reading took the lock both cores share, and a
// move could not start meanwhile). A reader may see a line being written as it reads it, at worst half old: fine for a log.
#pragma once
#include <stdarg.h>
#include <stdint.h>
#include <atomic>
#include <string>
#include "hal.h"

class DevLog {
 public:
  static const int LINES = 200, WIDTH = 120;
  explicit DevLog(Hal &hal) : hal_(hal) {}
  void add(const char *fmt, ...)
#if defined(__GNUC__)
      __attribute__((format(printf, 2, 3)))
#endif
      ;
  // {"now":<ms since start>,"seq":<last>,"lines":[[seq,ms,"text"],...]}: the lines after since
  std::string json(uint32_t since);
  uint32_t seq() const { return done_.load(); }

 private:
  Hal &hal_;
  char text_[LINES][WIDTH];
  uint32_t ms_[LINES];
  std::atomic<uint32_t> seq_{0};  // lines numbered so far; line n sits at (n - 1) % LINES
  std::atomic<uint32_t> done_{0}; // lines written whole (a reader stops at the last of these)
};

// "1.234 s" from milliseconds, without printf's float support (the Pico's C library leaves it out)
std::string secs(uint32_t ms);
