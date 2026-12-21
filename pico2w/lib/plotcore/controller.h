// The controller: command queue between the two cores, drawing jobs stored in
// flash, a reply log, settings, and the HTTP API. Hardware-independent.
#pragma once
#include <string>
#include "names.h"
#include "hal.h"
#include "machine.h"
#include "webstore.h"
#include "autoupdate.h"
#include "devlog.h"


struct HttpRequest {
  std::string method, path, query, body;
  std::string host, origin, requestedWith, ifNoneMatch;
};

struct HttpResponse {
  int code = 200;
  std::string contentType = "application/json";
  std::string body;                 // used when data == nullptr
  const uint8_t *data = nullptr;    // bytes in the firmware (the page shown when the app's files are missing)
  std::string file;                 // or a file in flash to send (a web app file), of len bytes
  uint32_t len = 0;
  bool gzip = false;
  std::string etag;
  std::string cacheControl = "no-store";
  bool anyOrigin = false;           // may be read by a page from somewhere else (only "who are you": nothing that changes anything)
};

// Security headers sent with every response.
struct HeaderPair { const char *name, *value; };
extern const HeaderPair SECURITY_HEADERS[];
extern const int SECURITY_HEADER_COUNT;

enum Source : uint8_t { SRC_WEB = 0, SRC_USB = 1, SRC_JOB = 2, SRC_SYS = 3 };
enum JobState : uint8_t { JOB_NONE, JOB_UPLOADING, JOB_RUNNING, JOB_PAUSING, JOB_PAUSED };

class Controller {
 public:
  Controller(Hal &hal) : hal(hal), machine(hal, cfg), web(hal), upd(hal, web) {}
  Hal &hal;
  DevLog dlog{hal};                          // the plotter's own log (GET /api/devlog)
  Settings cfg;
  Machine machine;
  web::Store web;                            // the web app's files, in flash
  AutoUpdate upd;                            // looks for new releases by itself (setting autoUpdate)

  void begin();                              // either core, before the others: loads settings
  volatile bool ready = false;
  volatile uint32_t restartAtMs = 0;         // non-zero: glue should restart once millis() passes it

  // ---- front core (serial, network) ----
  void frontPoll();                          // feed the job, housekeeping
  // One line from USB. G-code replies arrive later via popSerialReply; an "@..."
  // API request is answered straight away in the return value.
  std::string serialLine(const char *line);
  bool popSerialReply(std::string &out);
  void handleHttp(const HttpRequest &req, HttpResponse &res);      // and notes refused requests and saved settings in the log

  // ---- status light ----
  //   problem (alarm)            SOS in fast Morse
  //   talking                    fast flash while commands or files are being exchanged
  //   connected                  steady on: a device has joined, or a page has asked for status in the last few seconds
  //   calling                    CQ in Morse (-.-. --.-): running its own network, nobody connected yet
  //   waiting                    slow flash: on the saved Wi-Fi network, nobody connected
  enum LedMode : uint8_t { LED_WAITING, LED_CONNECTED, LED_TALKING, LED_PROBLEM, LED_CALLING };
  // linked: something has joined the plotter's own network. ownAp: it is running its own network.
  LedMode ledMode(uint32_t nowMs, bool linked, bool ownAp = false) const;
  bool ledOn(uint32_t nowMs, bool linked, bool ownAp = false) const;   // should the light be lit at this instant?
  // The network code can take the light over: dark (about to change network mode), a fast
  // flash (joining the saved Wi-Fi) or SOS from its first dot (could not join). LED_AUTO hands it back.
  enum LedForce : uint8_t { LED_AUTO, LED_DARK, LED_SOS, LED_FAST };   // LED_FAST: busy joining a network
  static const uint32_t SEEN_MS = 20000;                // a page counts as still there this long after its last request
  void forceLed(LedForce f, uint32_t nowMs) { ledForce_ = f; ledForceMs_ = nowMs; }
  static const uint32_t SOS_MS = 34 * 90;               // one full SOS with its pause
  void noteClient(bool talking);                        // a request arrived (talking: more than a routine status poll)
  bool drawing() const { return job_ != JOB_NONE; }     // a drawing is loaded, running or paused (the network leaves it be)

  // ---- motion core ----
  void backBegin();
  void backPoll();

 private:
  // command queue
  static const int QLEN = 32, LINE_MAX = 96;
  struct Cmd { char line[LINE_MAX]; uint8_t src; uint32_t at; };      // at: millis() when it arrived
  Cmd q_[QLEN];
  volatile int qHead_ = 0, qCount_ = 0;
  bool push(const char *line, uint8_t src);
  bool pop(Cmd &c);
  void clearQueue();
  int queued();
  volatile bool busy_ = false;

  // serial replies
  static const int RLEN = 12;
  char replies_[RLEN][160];
  volatile int rHead_ = 0, rCount_ = 0;
  void pushReply(const std::string &s);

  // log of recent commands, for the web console
  static const int LOGLEN = 40;
  struct LogEntry { uint32_t n; uint8_t src; char line[72]; char reply[120]; };
  LogEntry log_[LOGLEN];
  volatile uint32_t logSeq_ = 0;
  void addLog(uint8_t src, const char *line, const std::string &reply);

  // job
  volatile JobState job_ = JOB_NONE;
  uint32_t jobTotal_ = 0, jobFed_ = 0;
  volatile uint32_t seenMs_ = 0, talkMs_ = 0;   // last request of any kind / last one that was not a status poll
  volatile bool seen_ = false, talked_ = false;
  mutable volatile bool ledLinked_ = false, ledAp_ = false;
  volatile uint8_t ledForce_ = LED_AUTO;
  volatile uint32_t ledForceMs_ = 0;
  bool jobEof_ = false;              // the whole file has been read; the last lines are still being drawn
  volatile uint32_t jobDone_ = 0, jobErrors_ = 0;
  char jobName_[48] = "";
  char pauseMsg_[64] = "";
  char lastError_[120] = "";
  char nowLine_[LINE_MAX] = "";      // the command being carried out right now (shown by the app)
  volatile uint8_t nowSrc_ = 0;
  bool resumePenDown_ = false, resumeRelative_ = false;
  float resumeAngle_ = 0, resumeX_ = 0, resumeY_ = 0;
  uint32_t jobStartMs_ = 0, jobEndMs_ = 0;
  void feedJob();
  void stopAll();
  bool realtime(const char *line, std::string &reply);
  std::string serialApi(const std::string &line);
  void serialLineQueued(const std::string &line);
  bool idle();

  void handleHttpInner(const HttpRequest &req, HttpResponse &res);
  // what the log last said about the job, alarms and updates (frontPoll notes changes)
  uint8_t logJob_ = JOB_NONE;
  std::string logAlarm_, logUpd_;
  uint32_t logJobAt_ = 0;

  // a firmware update being received
  std::string fwFp_;
  uint32_t fwSize_ = 0;

  // http
  std::string statusJson();
  uint32_t cfgMark();
  void ownName();
  std::string logJson(uint32_t since);
  std::string settingsJson();
  std::string applySettingsText(const std::string &body, bool &netChanged);
};
