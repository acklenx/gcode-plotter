// Hardware abstraction + persistent settings for the pen plotter core.
// Everything in lib/plotcore is plain C++17: it builds for the Pico and for a PC.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string>
#include <vector>

#define PLOTTER_VERSION "2.0.0"
#ifndef FW_ID
#define FW_ID "dev"      // a fingerprint of the firmware's sources, set by the build (tools/fw_id.py); "dev" when built without it
#endif
// What a release must match to be installed (release.h). BOARD: the board the firmware is built for. FLASH_LAYOUT: where firmware,
// file system and settings sit; changed only with a release that has to be flashed by cable. API_LEVEL: raise it when the
// app needs something new from the firmware (a release's app says which level it needs).
#ifndef BOARD_NAME
#define BOARD_NAME "rpipico2w"      // what PlatformIO's Pico build defines it as anyway (-DBOARD_NAME="$BOARD"), so a real plotter
                                    // says rpipico2w. Until 2026-12-21 this said pico2w, releases were stamped pico2w, and every plotter
                                    // refused them as "not for this plotter": firmware never updated itself on real hardware.
#endif
#define FLASH_LAYOUT 1
#define API_LEVEL 1
#ifndef DEFAULT_HW_REV
#define DEFAULT_HW_REV 1      // the machine as built (docs/hardware.md)
#endif
#ifndef CLOUD_BASE
#define CLOUD_BASE "https://penplotter-logs.cloudflare-com-cc6.workers.dev/"      // the logs Worker (pico2w/cloud)
#endif
#ifndef UPDATE_BASE
#define UPDATE_BASE "https://playground.axidesigns.com/penplotter/site/"      // where releases are published (www/ and fw/)
#endif

struct Hal {
  // motors / pen / switches (used from the motion core)
  virtual void coils(int axis, uint8_t bits) = 0;   // bit0..3 = IN1..IN4. axis 0 = X, 1 = Y (the right-hand Y motor), 2 = the second, left-hand Y motor
  virtual uint32_t micros() = 0;
  virtual uint32_t millis() = 0;
  virtual void delayMs(uint32_t ms) = 0;
  virtual void servo(float angleDeg) = 0;
  virtual bool endstopClosed(int axis) = 0;          // true = switch contact closed (pin pulled to GND)
  // short critical sections shared by the two cores
  virtual void lock() = 0;
  virtual void unlock() = 0;
  // storage
  virtual bool loadSettings(void *dst, size_t n) = 0;
  virtual bool saveSettings(const void *src, size_t n) = 0;
  virtual bool jobOpen(bool forWrite) = 0;
  virtual bool jobWrite(const char *data, size_t n) = 0;
  virtual int jobReadLine(char *dst, size_t n) = 0;  // length, or -1 at end of file
  virtual void jobClose() = 0;
  // misc
  // Files in flash (LittleFS on the plotter, a folder in the simulator); paths start with "/". The web app lives here (webstore.h).
  virtual long fileSize(const char *path) { (void)path; return -1; }                       // -1: no such file
  virtual bool fileRead(const char *path, uint32_t off, uint8_t *dst, uint32_t n) { (void)path; (void)off; (void)dst; (void)n; return false; }
  virtual bool fileWrite(const char *path, const uint8_t *src, uint32_t n, bool append) { (void)path; (void)src; (void)n; (void)append; return false; }
  virtual bool fileRemove(const char *path) { (void)path; return false; }
  virtual bool fileRename(const char *from, const char *to) { (void)from; (void)to; return false; }      // replaces "to" if it is there
  virtual void fileList(const char *dir, std::vector<std::string> &names) { (void)dir; (void)names; }  // the names in dir
  virtual uint32_t fsFree() { return 0; }
  virtual uint32_t fsTotal() { return 0; }
  // Have the firmware in this file (gzipped) installed at the next restart (PicoOTA on the plotter). false: cannot here.
  virtual bool installFirmware(const char *path) { (void)path; return false; }
  // The internet, for automatic updates (autoupdate.h). online: on a network that can reach it (the saved home Wi-Fi).
  virtual bool online() { return false; }
  virtual std::string updateBase() { return UPDATE_BASE; }
  // One download at a time: httpOpen answers the HTTP status (or < 0: could not connect) and the length (-1: not given);
  // httpRead gives what has arrived without waiting: bytes read, 0 = nothing yet, -1 = the end.
  virtual int httpOpen(const char *url, long &length) { (void)url; length = -1; return -1; }
  virtual int httpRead(uint8_t *dst, uint32_t n) { (void)dst; (void)n; return -1; }
  virtual void httpClose() {}
  // A short POST (the cloud log): the answer's status (or < 0: could not connect) and body. Blocks for a second or two.
  virtual int httpPost(const char *url, const std::string &body, std::string &reply) { (void)url; (void)body; reply.clear(); return -1; }
  virtual std::string cloudBase() { return CLOUD_BASE; }
  virtual uint32_t freeHeap() { return 0; }          // bytes of RAM free (self test)
  virtual bool bluetoothUp() { return false; }       // the Bluetooth stack started (self test)
  virtual std::string machineId() { return ""; }     // something only this board has (its chip's serial number): the page uses it to tell plotters apart
  virtual std::string netJson() = 0;                 // {"ap":true,"ssid":"..","ip":".."}
  virtual void restart() = 0;
  virtual ~Hal() {}
};

struct Settings {
  uint32_t magic;
  uint16_t version;
  uint16_t size;
  // geometry
  float stepsPerMmX, stepsPerMmY;
  float areaW, areaH;                 // mm
  uint8_t invertX, invertY;
  uint8_t reverseY2;                  // the left Y motor faces the other way, so it normally turns opposite to the right one. 1 = turn it the same way instead.
                                      // (It sits in what was an unused byte, always 0, so settings saved by older firmware stay valid.)
  // speed (mm/s, mm/s^2)
  float maxSpeed, drawSpeed, startSpeed, accel;
  // pen
  float penUp, penDown;               // servo degrees
  uint16_t penSettleMs;
  float penRate;                      // degrees per second at cruise
  // switches
  uint8_t endstops;                   // 0 = none fitted
  uint8_t endstopNC;                  // 1 = normally-closed switches
  int8_t homeDirX, homeDirY;          // -1 toward 0, +1 toward the far end
  float homeSpeed, homeBackoff;       // mm/s, mm
  uint8_t softLimits, hardLimits;
  uint16_t idleReleaseS;              // 0 = hold forever
  // network
  char name[24];
  char ssid[33], pass[65];
  char apPass[33];
  uint8_t ipLast;                     // on the saved Wi-Fi, ask for the address ending in this number (0 = whatever the router gives)
  // backlash (version 5): the slack in each axis' drive, in mm. When an axis turns round, the motor takes this up before the pen is counted as moving.
  float backlashX, backlashY;
  // Wi-Fi beside Bluetooth (version 6). The two share one radio chip, and a slow web client can hold up the main loop, so
  // by default Wi-Fi is switched off while a phone is connected by Bluetooth and comes back when it goes.
  uint8_t btWifi;                     // BTWIFI_PAUSE, BTWIFI_KEEP or BTWIFI_OFF (no Wi-Fi at all: Bluetooth and USB only)
  // version 7: look for and install updates by itself (autoupdate.h). Off unless chosen. In what was padding after btWifi.
  uint8_t autoUpdate;
  uint8_t hwRev;                      // which hardware this plotter is (docs/hardware.md): updates install only if they list it as working
  // version 8: send its log and self test to the cloud log (pico2w/cloud) and run the tests queued there. In the last padding byte.
  uint8_t cloudLog;
  // version 9: the log in detail (every command, with how long it waited and ran) or, off, only what matters: start, drawings
  // started, finished and stopped, alarms, connections, settings saved, updates. Off unless chosen. Added after version 8's end.
  uint8_t logDetail;
  // Which pins the three driver boards are on (src/main.cpp has the lists). In what was the first spare byte, 0 in everything
  // saved before 2026-12-23, so a plotter wired the earlier way keeps working: WIRING_FLAT = X GP18-21, right Y GP10-13,
  // left Y GP6-9; WIRING_UPRIGHT (new plotters) = X GP6-9, left Y GP10-13, right Y GP18-21.
  uint8_t wiring;
  // Pen load: how many degrees SHORT of pen down the servo stops for loading a pen (toward pen up). Put a card under the pen, send M282, let the pen
  // rest on the card and clamp it: pen down then pushes these degrees further. In what was a spare byte, so 0 on older plotters = DEFAULT_PEN_LOAD.
  uint8_t penLoad;
  uint8_t spare[1];                   // room for one more one-byte setting without changing the size again (0 until used)
};
enum : uint8_t { WIRING_FLAT = 0, WIRING_UPRIGHT = 1 };
#ifndef DEFAULT_WIRING
#define DEFAULT_WIRING WIRING_UPRIGHT
#endif
enum : uint8_t { BTWIFI_PAUSE = 0, BTWIFI_KEEP = 1, BTWIFI_OFF = 2 };

static_assert(offsetof(Settings, maxSpeed) == 28, "reverseY2 must stay inside the old padding");
static_assert(sizeof(Settings) <= 480, "Settings must fit the 512-byte EEPROM area");
static const uint32_t SETTINGS_MAGIC = 0x504C4F54;   // "PLOT"
static const uint16_t SETTINGS_VERSION = 9;
static const uint16_t SETTINGS_SIZE_V4 = 232;         // the size of versions 3 and 4, which had no backlash
#define BACKLASH_MAX 3.0f
static_assert(offsetof(Settings, backlashX) == SETTINGS_SIZE_V4, "what versions 3 and 4 saved must stay where it was");
static const uint16_t SETTINGS_SIZE_V5 = 240;         // the size of version 5, which had no btWifi
static_assert(offsetof(Settings, btWifi) == SETTINGS_SIZE_V5, "what version 5 saved must stay where it was");
static const uint16_t SETTINGS_SIZE_V6 = 244;         // the size of version 6: autoUpdate sits in its padding, so the size did not change
static_assert(offsetof(Settings, logDetail) == SETTINGS_SIZE_V6, "autoUpdate, hwRev and cloudLog must stay inside version 6's padding (6 to 8 share its size)");
static const uint16_t SETTINGS_SIZE_V9 = 248;         // version 9 added logDetail and three spare bytes after version 8's end
static_assert(sizeof(Settings) == SETTINGS_SIZE_V9, "version 9's size");

// The log's detail on a new plotter and on one upgraded from version 8. The default meant for good is 0, the short log; 1 FOR
// NOW (2026-12-21, while the Bluetooth and timing work goes on). Set it back to 0 here and in web-src/js/diag.js (DETAIL_DEFAULT).
#ifndef DEFAULT_LOG_DETAIL
#define DEFAULT_LOG_DETAIL 1
#endif

#ifndef DEFAULT_INVERT_X
#define DEFAULT_INVERT_X 0
#endif
#ifndef DEFAULT_INVERT_Y
#define DEFAULT_INVERT_Y 0
#endif
// the home corner a new plotter starts with: -1 = the low end of that axis, 1 = the far end (-1, -1 is the bottom left)
#ifndef DEFAULT_HOME_DIR_X
#define DEFAULT_HOME_DIR_X -1
#endif
#ifndef DEFAULT_HOME_DIR_Y
#define DEFAULT_HOME_DIR_Y -1
#endif
#ifndef DEFAULT_PEN_UP
#define DEFAULT_PEN_UP 60
#endif
#ifndef DEFAULT_PEN_LOAD
#define DEFAULT_PEN_LOAD 6
#endif
static const uint8_t PEN_LOAD_MAX = 90;
#ifndef DEFAULT_PEN_DOWN
#define DEFAULT_PEN_DOWN 80
#endif
// The largest speed (mm/s) and acceleration (mm/s^2) a setting may hold. Not a limit on the machine: only a guard
// against typing errors and corrupt settings. What the motors can really do is found with Test speed on the Settings page.
// The servo angles a setting or command may hold. On the usual scale 0 is a 1.0 ms pulse and 180 a 2.0 ms pulse; a hobby servo takes
// 0.5 to 2.5 ms, which on that scale is -90 to 270. (Before 2026-12-17 the limits were 0 and 180, half of what the servo can turn.)
#define SERVO_MIN -90.0f
#define SERVO_MAX 270.0f
#define SPEED_CEILING 1000.0f
#define ACCEL_CEILING 20000.0f
// the drawing area a new plotter starts with, in mm (platformio.ini sets the machine's own; the simulator and tests keep 80 x 80)
#ifndef DEFAULT_AREA_W
#define DEFAULT_AREA_W 80
#endif
#ifndef DEFAULT_AREA_H
#define DEFAULT_AREA_H 80
#endif
#ifndef DEFAULT_STEPS_PER_MM
#define DEFAULT_STEPS_PER_MM 100.0f
#endif

// Fixed-point number formatting that does not rely on printf's float support
// (the Pico's C library leaves that out unless asked).
inline std::string fmtNum(double v, int dec = 2) {
  if (v != v) return "0";
  bool neg = v < 0;
  if (neg) v = -v;
  if (v > 4e15) v = 4e15;
  double scale = 1;
  for (int i = 0; i < dec; i++) scale *= 10;
  unsigned long long n = (unsigned long long)(v * scale + 0.5);
  unsigned long long whole = n / (unsigned long long)scale, frac = n % (unsigned long long)scale;
  std::string out = std::to_string(whole);
  if (dec > 0) {
    std::string f = std::to_string(frac);
    out += "." + std::string(dec - f.size(), '0') + f;
  }
  if (neg && n != 0) out = "-" + out;
  return out;
}

void settingsDefaults(Settings &s);
bool settingsValid(const Settings &s);
void settingsUpgrade(Settings &s);    // bring settings saved by an older firmware up to date, keeping their values
