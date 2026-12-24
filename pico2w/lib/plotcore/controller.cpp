#include "controller.h"
#include <ctype.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const HeaderPair SECURITY_HEADERS[] = {
    {"Content-Security-Policy",
     "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https:; "
     "connect-src 'self' http: https://playground.axidesigns.com https://penplotter-logs.cloudflare-com-cc6.workers.dev; font-src 'self'; worker-src 'self' blob:; manifest-src 'self'; "
     "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"},
    {"X-Content-Type-Options", "nosniff"},
    {"X-Frame-Options", "DENY"},
    {"Referrer-Policy", "no-referrer"},
    {"Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"},
    {"Cross-Origin-Opener-Policy", "same-origin"},
    {"Cross-Origin-Resource-Policy", "same-origin"},
};
const int SECURITY_HEADER_COUNT = sizeof(SECURITY_HEADERS) / sizeof(SECURITY_HEADERS[0]);

namespace {
struct Guard {
  Hal &h;
  explicit Guard(Hal &h) : h(h) { h.lock(); }
  ~Guard() { h.unlock(); }
};

// Shown when the web app's files are not on the plotter (a firmware flashed without them, or storage wiped). The app on the web
// can put them back over Bluetooth, from Settings.
static const char NO_APP_PAGE[] =
  "<!DOCTYPE html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Pen Plotter</title>"
  "<body style='font:17px/1.5 system-ui,sans-serif;max-width:34em;margin:2em auto;padding:0 1em'><h1>Pen Plotter</h1>"
  "<p>The plotter is working, but the app's files are not on it.</p>"
  "<p>Open the app on the web, connect by Bluetooth, and use <b>Settings, Update the app on the plotter</b>: "
  "<a href='https://playground.axidesigns.com/penplotter/site/'>playground.axidesigns.com/penplotter/site</a>.</p>"
  "<p>Or flash the firmware file again (it carries the app).</p></body></html>";

std::string jstr(const char *s) {
  std::string o = "\"";
  for (; *s; s++) {
    unsigned char c = (unsigned char)*s;
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c == '\n') o += "\\n";
    else if (c < 0x20) o += ' ';
    else o += (char)c;
  }
  return o + "\"";
}
std::string fnum(double v, int dec = 2) { return fmtNum(v, dec); }
std::string trim(const std::string &s) {
  size_t a = 0, b = s.size();
  while (a < b && isspace((unsigned char)s[a])) a++;
  while (b > a && isspace((unsigned char)s[b - 1])) b--;
  return s.substr(a, b - a);
}
bool startsWithCode(const char *l, char letter, int code) {
  while (*l == ' ') l++;
  if (toupper((unsigned char)*l) != letter || !isdigit((unsigned char)l[1])) return false;
  char *end;
  long v = strtol(l + 1, &end, 10);
  return v == code && (*end == 0 || isspace((unsigned char)*end) || *end == ';');
}
std::string queryArg(const std::string &q, const char *key) {
  std::string k = std::string(key) + "=";
  size_t p = 0;
  while (p < q.size()) {
    size_t e = q.find('&', p);
    if (e == std::string::npos) e = q.size();
    if (q.compare(p, k.size(), k) == 0) return q.substr(p + k.size(), e - p - k.size());
    p = e + 1;
  }
  return "";
}

// ---- settings table: one row per field the web page can read and write ----
enum FType { F_FLOAT, F_U8, F_I8, F_U16, F_STR, F_SECRET };
struct Field { const char *name; FType type; size_t off; size_t len; float lo, hi; };
#define FLD(n, t, lo, hi) {#n, t, offsetof(Settings, n), sizeof(((Settings *)0)->n), lo, hi}
const Field FIELDS[] = {
    FLD(stepsPerMmX, F_FLOAT, 1, 4000),  FLD(stepsPerMmY, F_FLOAT, 1, 4000),
    FLD(areaW, F_FLOAT, 5, 2000),        FLD(areaH, F_FLOAT, 5, 2000),
    FLD(invertX, F_U8, 0, 1),            FLD(invertY, F_U8, 0, 1),
    FLD(reverseY2, F_U8, 0, 1),
    FLD(maxSpeed, F_FLOAT, 0.5f, SPEED_CEILING),   FLD(drawSpeed, F_FLOAT, 0.5f, SPEED_CEILING),
    FLD(startSpeed, F_FLOAT, 0.1f, SPEED_CEILING), FLD(accel, F_FLOAT, 0.5f, ACCEL_CEILING),
    FLD(penUp, F_FLOAT, SERVO_MIN, SERVO_MAX), FLD(penDown, F_FLOAT, SERVO_MIN, SERVO_MAX),
    FLD(penSettleMs, F_U16, 0, 2000),    FLD(penRate, F_FLOAT, 5, 1000),
    FLD(endstops, F_U8, 0, 1),           FLD(endstopNC, F_U8, 0, 1),
    FLD(homeDirX, F_I8, -1, 1),          FLD(homeDirY, F_I8, -1, 1),
    FLD(homeSpeed, F_FLOAT, 0.5f, 20),   FLD(homeBackoff, F_FLOAT, 0, 20),
    FLD(softLimits, F_U8, 0, 1),         FLD(hardLimits, F_U8, 0, 1),
    FLD(idleReleaseS, F_U16, 0, 3600),   FLD(ipLast, F_U8, 0, 254),
    FLD(backlashX, F_FLOAT, 0, BACKLASH_MAX), FLD(backlashY, F_FLOAT, 0, BACKLASH_MAX),
    FLD(btWifi, F_U8, 0, 2),             FLD(autoUpdate, F_U8, 0, 1),
    FLD(hwRev, F_U8, 1, 255),            FLD(cloudLog, F_U8, 0, 1),
    FLD(logDetail, F_U8, 0, 1),          FLD(wiring, F_U8, 0, 1),
    FLD(penLoad, F_U8, 1, PEN_LOAD_MAX),
    FLD(name, F_STR, 0, 0),              FLD(ssid, F_STR, 0, 0),
    FLD(pass, F_SECRET, 0, 0),           FLD(apPass, F_SECRET, 0, 0),
};
const int FIELD_COUNT = sizeof(FIELDS) / sizeof(FIELDS[0]);
}  // namespace

// ================= queue / log =================
bool Controller::push(const char *line, uint8_t src) {
  if (strlen(line) >= (size_t)LINE_MAX) return false;
  Guard g(hal);
  if (qCount_ >= QLEN) return false;
  Cmd &c = q_[(qHead_ + qCount_) % QLEN];
  strcpy(c.line, line);
  c.src = src;
  c.at = hal.millis();
  qCount_ = qCount_ + 1;
  return true;
}

bool Controller::pop(Cmd &c) {
  Guard g(hal);
  if (qCount_ == 0) return false;
  c = q_[qHead_];
  qHead_ = (qHead_ + 1) % QLEN;
  qCount_ = qCount_ - 1;
  busy_ = true;                    // set under the lock so idle() never sees a gap
  return true;
}

void Controller::clearQueue() {
  Guard g(hal);
  qCount_ = 0;
  qHead_ = 0;
}

int Controller::queued() { return qCount_; }

void Controller::pushReply(const std::string &s) {
  Guard g(hal);
  if (rCount_ >= RLEN) return;
  snprintf(replies_[(rHead_ + rCount_) % RLEN], sizeof(replies_[0]), "%s", s.c_str());
  rCount_ = rCount_ + 1;
}

bool Controller::popSerialReply(std::string &out) {
  Guard g(hal);
  if (rCount_ == 0) return false;
  out = replies_[rHead_];
  rHead_ = (rHead_ + 1) % RLEN;
  rCount_ = rCount_ - 1;
  return true;
}

void Controller::addLog(uint8_t src, const char *line, const std::string &reply) {
  Guard g(hal);
  uint32_t n = logSeq_ + 1;
  LogEntry &e = log_[n % LOGLEN];
  e.n = n;
  e.src = src;
  snprintf(e.line, sizeof(e.line), "%s", line);
  snprintf(e.reply, sizeof(e.reply), "%s", reply.c_str());
  logSeq_ = n;
}

bool Controller::idle() {
  return !busy_ && qCount_ == 0 && job_ == JOB_NONE && !machine.abortReq;
}

// ================= lifecycle =================
void Controller::begin() {
  Settings s;
  bool got = hal.loadSettings(&s, sizeof(s));
  if (got) settingsUpgrade(s);
  if (got && settingsValid(s)) {
    s.name[sizeof(s.name) - 1] = s.ssid[sizeof(s.ssid) - 1] = 0;
    s.pass[sizeof(s.pass) - 1] = s.apPass[sizeof(s.apPass) - 1] = 0;
    cfg = s;
  } else {
    settingsDefaults(cfg);
  }
  ownName();
  web.begin();
  upd.begin();
  dlog.add("started: firmware %s (%s), %s, hardware revision %d, %lu KB free for files", FW_ID, PLOTTER_VERSION, got ? "settings loaded" : "factory settings",
           cfg.hwRev, (unsigned long)(hal.fsFree() / 1024));
  ready = true;
}

// A plotter still called by the name they all had gets its own, from its chip. (It is not saved by this: it comes out the same every time.)
void Controller::ownName() {
  if (cfg.name[0] && strcmp(cfg.name, DEFAULT_NAME) != 0) return;
  std::string n = plotterName(hal.machineId());
  strncpy(cfg.name, n.c_str(), sizeof(cfg.name) - 1);
  cfg.name[sizeof(cfg.name) - 1] = 0;
}

void Controller::backBegin() { machine.begin(); }

void Controller::backPoll() {
  Cmd c;
  if (pop(c)) {
    {
      Guard g(hal);
      snprintf(nowLine_, sizeof(nowLine_), "%s", c.line);
      nowSrc_ = c.src;
    }
    uint32_t t0 = hal.millis();
    std::string reply = machine.abortReq ? std::string("ERR STOPPED") : machine.execute(c.line);
    bool err = reply.compare(0, 3, "ERR") == 0;
    // every command in the detailed log, only the failed ones in the short one (logDetail 0); a drawing's thousands of
    // lines are summed up instead (frontPoll)
    if ((c.src != SRC_JOB && cfg.logDetail) || err) {
      static const char *FROM[] = {"app", "USB", "drawing", "plotter"};
      uint32_t t1 = hal.millis(), w = t0 - c.at, r = t1 - t0;      // plain numbers: no allocation on the motor core
      dlog.add("%s %s -> %.40s (waited %lu.%02lu s, ran %lu.%02lu s)", FROM[c.src & 3], c.line, reply.c_str(), (unsigned long)(w / 1000), (unsigned long)(w % 1000 / 10),
               (unsigned long)(r / 1000), (unsigned long)(r % 1000 / 10));
    }
    if (c.src != SRC_JOB || err) addLog(c.src, c.line, reply);
    if (c.src == SRC_USB) pushReply(reply);
    if (c.src == SRC_JOB) {
      jobDone_ = jobDone_ + 1;
      if (err && !machine.abortReq) {
        jobErrors_ = jobErrors_ + 1;
        snprintf(lastError_, sizeof(lastError_), "%s -> %s", c.line, reply.c_str());
      }
    }
    {
      Guard g(hal);
      nowLine_[0] = 0;
    }
    busy_ = false;
  } else if (machine.abortReq) {
    busy_ = true;
    machine.afterAbort();
    busy_ = false;
  } else {
    machine.idleTick();
    hal.delayMs(1);
  }
}

// ================= jobs =================
void Controller::stopAll() {
  if (job_ != JOB_NONE) {
    hal.jobClose();
    job_ = JOB_NONE;
    jobEof_ = false;
    jobEndMs_ = hal.millis();
  }
  machine.abortReq = true;
  Cmd c;
  for (;;) {
    {
      Guard g(hal);
      if (qCount_ == 0) break;
      c = q_[qHead_];
      qHead_ = (qHead_ + 1) % QLEN;
      qCount_ = qCount_ - 1;
    }
    if (c.src == SRC_USB) pushReply("ERR STOPPED");
  }
  pauseMsg_[0] = 0;
}

void Controller::feedJob() {
  if (job_ == JOB_RUNNING) {
    // a limit hit or alarm ends the job: nothing after it can be trusted
    if (machine.alarm[0]) {
      snprintf(lastError_, sizeof(lastError_), "Stopped: %s", machine.alarm);
      hal.jobClose();
      job_ = JOB_NONE;
      jobEof_ = false;
      jobEndMs_ = hal.millis();
      clearQueue();
      return;
    }
    // the file is read a few lines ahead of the pen: the drawing is finished
    // when the last of those lines has been carried out, not when it was read
    if (jobEof_) {
      if (qCount_ == 0 && !busy_) {
        jobEof_ = false;
        job_ = JOB_NONE;
        jobEndMs_ = hal.millis();
      }
      return;
    }
    char buf[LINE_MAX + 8];
    while (queued() < 6) {
      int n = hal.jobReadLine(buf, sizeof(buf));
      if (n < 0) {
        hal.jobClose();
        jobEof_ = true;
        return;
      }
      jobFed_++;
      if (n == 0) { jobDone_ = jobDone_ + 1; continue; }
      if (startsWithCode(buf, 'M', 0) || startsWithCode(buf, 'M', 1) || startsWithCode(buf, 'M', 600)) {
        const char *p = buf;
        while (*p && !isspace((unsigned char)*p)) p++;
        while (*p == ' ') p++;
        snprintf(pauseMsg_, sizeof(pauseMsg_), "%s", *p ? p : "Paused by the drawing");
        jobDone_ = jobDone_ + 1;
        job_ = JOB_PAUSING;
        return;
      }
      if (!push(buf, SRC_JOB)) { jobDone_ = jobDone_ + 1; jobErrors_ = jobErrors_ + 1; }
    }
  } else if (job_ == JOB_PAUSING && qCount_ == 0 && !busy_) {
    resumePenDown_ = machine.penIsDown;
    resumeAngle_ = machine.penAngle;
    resumeRelative_ = machine.relative;
    resumeX_ = machine.x;
    resumeY_ = machine.y;
    if (resumePenDown_) push("M5", SRC_SYS);
    job_ = JOB_PAUSED;
  }
}

void Controller::frontPoll() {
  feedJob();
  // the log: a drawing starting, ending, pausing; an alarm; an update's outcome
  uint8_t j = job_;
  if (j != logJob_) {
    static const char *JN[] = {"none", "uploading", "running", "pausing", "paused"};
    uint32_t t = hal.millis();
    if (j == JOB_RUNNING && logJob_ != JOB_PAUSED && logJob_ != JOB_PAUSING) { logJobAt_ = t; dlog.add("drawing \"%s\" started: %lu lines", jobName_, (unsigned long)jobTotal_); }
    else if (j == JOB_NONE && (logJob_ == JOB_RUNNING || logJob_ == JOB_PAUSING || logJob_ == JOB_PAUSED))
      dlog.add("drawing ended after %s: %lu of %lu lines done, %lu errors%s%s", secs(t - logJobAt_).c_str(), (unsigned long)jobDone_, (unsigned long)jobTotal_,
               (unsigned long)jobErrors_, lastError_[0] ? ": " : "", lastError_);
    else if (j != JOB_UPLOADING) dlog.add("drawing %s%s%s", JN[j], pauseMsg_[0] ? ": " : "", pauseMsg_);
    logJob_ = j;
  }
  if (logAlarm_ != machine.alarm) {
    logAlarm_ = machine.alarm;
    dlog.add(logAlarm_.empty() ? "alarm cleared" : "ALARM: %s", logAlarm_.c_str());
  }
  uint32_t now = hal.millis();
  uint32_t quiet = seen_ ? now - seenMs_ : 0xFFFFFFFFu;      // since anything (Wi-Fi, Bluetooth, USB) last asked the plotter anything
  if (upd.result() != logUpd_) { logUpd_ = upd.result(); dlog.add("update: %.100s", logUpd_.c_str()); }
  if (upd.tick(now, cfg.autoUpdate != 0, idle(), quiet, cfg.hwRev)) {
    restartAtMs = now + 1500;
    if (!restartAtMs) restartAtMs = 1;
  }
}

// Commands that act at once instead of waiting in the queue.
bool Controller::realtime(const char *line, std::string &reply) {
  if (startsWithCode(line, 'M', 112)) {
    stopAll();
    reply = "OK STOPPED";
    return true;
  }
  if (startsWithCode(line, 'M', 220)) {
    const char *s = strpbrk(line + 1, "Ss");
    float v = s ? strtof(s + 1, nullptr) : 100.0f;
    if (v < 10) v = 10;
    if (v > 200) v = 200;
    machine.overridePct = v;
    reply = "OK SPEED " + fnum(v, 0) + "%";
    return true;
  }
  return false;
}

// "@GET /api/status" or "@POST /api/gcode <body>" runs the HTTP API over USB.
// In the body, "\n" stands for a newline and "\\" for a backslash. The answer
// is one line: "@<status code> <body>".
std::string Controller::serialApi(const std::string &line) {
  HttpRequest req;
  size_t s1 = line.find(' '), s2 = line.find(' ', s1 == std::string::npos ? 0 : s1 + 1);
  if (s1 == std::string::npos) return "@400 {\"error\":\"bad request\"}";
  req.method = line.substr(1, s1 - 1);
  std::string target = line.substr(s1 + 1, s2 == std::string::npos ? std::string::npos : s2 - s1 - 1);
  size_t qm = target.find('?');
  req.path = target.substr(0, qm);
  if (qm != std::string::npos) req.query = target.substr(qm + 1);
  if (s2 != std::string::npos) {
    for (size_t i = s2 + 1; i < line.size(); i++) {
      if (line[i] == '\\' && i + 1 < line.size()) {
        i++;
        req.body += line[i] == 'n' ? '\n' : line[i];
      } else {
        req.body += line[i];
      }
    }
  }
  req.requestedWith = "plotter";           // the USB cable is the trust boundary
  HttpResponse res;
  if (req.path.compare(0, 5, "/api/") != 0) return "@404 {\"error\":\"api only\"}";
  handleHttp(req, res);
  return "@" + std::to_string(res.code) + " " + res.body;
}

// ================= status light =================
void Controller::noteClient(bool talking) {
  uint32_t now = hal.millis();
  seenMs_ = now;
  seen_ = true;
  if (talking) { talkMs_ = now; talked_ = true; }
}

Controller::LedMode Controller::ledMode(uint32_t now, bool linked, bool ownAp) const {
  if (machine.alarm[0]) return LED_PROBLEM;
  if (job_ == JOB_UPLOADING || (talked_ && now - talkMs_ < 350)) return LED_TALKING;
  // An open page asks for status every second (every few seconds when its tab is in the background)
  if (linked || (seen_ && now - seenMs_ < SEEN_MS)) return LED_CONNECTED;
  return ownAp ? LED_CALLING : LED_WAITING;
}

static bool sosAt(uint32_t ms) {
  // ... --- ... in 90 ms units: dot 1, dash 3, gap inside a letter 1, between letters 3, then a pause of 7
  static const char SOS[] = "1010100011101110111000101010000000";
  return SOS[(ms / 90) % (sizeof(SOS) - 1)] == '1';
}

bool Controller::ledOn(uint32_t now, bool linked, bool ownAp) const {
  ledLinked_ = linked;                 // remembered so the status report can say which pattern is showing
  ledAp_ = ownAp;
  if (ledForce_ == LED_DARK) return false;
  if (ledForce_ == LED_SOS) return sosAt(now - ledForceMs_);
  if (ledForce_ == LED_FAST) return (now / 60) % 2 == 0;
  switch (ledMode(now, linked, ownAp)) {
    case LED_CALLING: {
      // CQ, "calling anyone": -.-. --.- in 110 ms units, then a pause
      static const char CQ[] = "111010111010001110111010111" "0000000";
      return CQ[(now / 110) % (sizeof(CQ) - 1)] == '1';
    }
    case LED_PROBLEM: return sosAt(now);
    case LED_TALKING: return (now / 60) % 2 == 0;          // about 8 flashes a second
    case LED_CONNECTED: return true;
    default: return (now % 2000) < 1000;                   // one second on, one second off
  }
}

std::string Controller::serialLine(const char *rawLine) {
  std::string line = trim(rawLine);
  if (line.empty()) return "";
  if (line[0] == '@') return serialApi(line);
  noteClient(true);
  serialLineQueued(line);
  return "";
}

void Controller::serialLineQueued(const std::string &line) {
  std::string reply;
  if (realtime(line.c_str(), reply)) {
    addLog(SRC_USB, line.c_str(), reply);
    pushReply(reply);
    return;
  }
  if (job_ != JOB_NONE && job_ != JOB_PAUSED) {
    pushReply("ERR BUSY: a drawing is running");
    return;
  }
  if (line.size() >= (size_t)LINE_MAX) {
    pushReply("ERR LINE TOO LONG");
    return;
  }
  if (!push(line.c_str(), SRC_USB)) pushReply("ERR QUEUE FULL");
}

// ================= JSON =================
// A number that is different whenever the settings are: the page compares it with the one it got its settings with, and fetches them
// again when it is not the same. (FNV-1a over the settings as they are held.)
uint32_t Controller::cfgMark() {
  uint32_t h = 2166136261u;
  const uint8_t *p = (const uint8_t *)&cfg;
  for (size_t i = 0; i < sizeof(cfg); i++) { h ^= p[i]; h *= 16777619u; }
  return h;
}

std::string Controller::statusJson() {
  const char *state = "idle";
  if (machine.alarm[0]) state = "alarm";
  else if (machine.homing) state = "homing";
  else if (job_ == JOB_PAUSED) state = "paused";
  else if (job_ == JOB_PAUSING) state = "pausing";
  else if (job_ == JOB_UPLOADING) state = "uploading";
  else if (job_ == JOB_RUNNING) state = "drawing";
  else if (busy_ || qCount_ > 0 || machine.abortReq) state = "moving";
  uint32_t now = hal.millis();
  uint32_t elapsed = job_ != JOB_NONE ? now - jobStartMs_ : jobEndMs_ - jobStartMs_;
  std::string j = "{\"state\":\"";
  j += state;
  // While a move is under way the position comes straight from the step counters, so the page can
  // follow the pen along a long stroke; at rest it is the exact position that was asked for.
  bool live = busy_ && !machine.homing;
  float px = live ? machine.motion.pos[0] / cfg.stepsPerMmX : (float)machine.x;
  float py = live ? machine.motion.pos[1] / cfg.stepsPerMmY : (float)machine.y;
  j += "\",\"x\":" + fnum(px) + ",\"y\":" + fnum(py);
  // for the lights on the page: the half-step each motor is on, whether the coils are powered, and the status light
  j += ",\"ph\":[" + std::to_string(machine.motion.phase(0)) + "," + std::to_string(machine.motion.phase(1)) + "]";
  j += ",\"motors\":" + std::string(machine.motion.energized ? "1" : "0");
  j += ",\"rel\":" + std::string(machine.relative ? "1" : "0");
  j += ",\"led\":" + std::to_string(ledForce_ == LED_AUTO ? (int)ledMode(hal.millis(), ledLinked_, ledAp_) : 4 + (int)ledForce_);
  j += ",\"pen\":" + std::string(machine.penIsDown ? "1" : "0") + ",\"penAngle\":" + fnum(machine.penAngle, 0);
  j += ",\"homed\":" + std::string(machine.homed ? "true" : "false");
  j += ",\"queued\":" + std::to_string((int)qCount_) + ",\"free\":" + std::to_string(QLEN - (int)qCount_);
  j += ",\"override\":" + fnum(machine.overridePct, 0);
  j += ",\"endstops\":" + std::string(cfg.endstops ? "true" : "false");
  j += ",\"endstopX\":" + std::string(cfg.endstops && machine.motion.endstopTriggered(0) ? "true" : "false");
  j += ",\"endstopY\":" + std::string(cfg.endstops && machine.motion.endstopTriggered(1) ? "true" : "false");
  j += ",\"alarm\":" + jstr(machine.alarm) + ",\"message\":" + jstr(machine.message);
  j += ",\"unsaved\":" + std::string(machine.cfgDirty ? "true" : "false");
  j += ",\"id\":" + jstr(hal.machineId().c_str()) + ",\"cfg\":" + std::to_string(cfgMark());      // which plotter this is, and a mark that changes whenever any setting does
  j += ",\"name\":" + jstr(cfg.name);
  j += ",\"job\":{\"active\":" + std::string(job_ != JOB_NONE && job_ != JOB_UPLOADING ? "true" : "false");
  j += ",\"name\":" + jstr(jobName_) + ",\"total\":" + std::to_string(jobTotal_);
  j += ",\"done\":" + std::to_string((uint32_t)jobDone_) + ",\"errors\":" + std::to_string((uint32_t)jobErrors_);
  j += ",\"pauseMessage\":" + jstr(pauseMsg_) + ",\"elapsed\":" + std::to_string(elapsed / 1000) + "}";
  {
    char nl[LINE_MAX];
    uint8_t ns;
    {
      Guard g(hal);
      memcpy(nl, nowLine_, sizeof(nl));
      ns = nowSrc_;
    }
    nl[sizeof(nl) - 1] = 0;
    j += ",\"now\":" + jstr(nl) + ",\"nowJob\":" + std::string(nl[0] && ns == SRC_JOB ? "true" : "false");
  }
  j += ",\"lastError\":" + jstr(lastError_) + ",\"logSeq\":" + std::to_string((uint32_t)logSeq_);
  j += ",\"uptime\":" + std::to_string(now / 1000) + "}";
  return j;
}

std::string Controller::logJson(uint32_t since) {
  static const char *SRC[] = {"web", "usb", "job", "sys"};
  std::string j = "{\"seq\":";
  Guard g(hal);
  uint32_t seq = logSeq_;
  j += std::to_string(seq) + ",\"entries\":[";
  uint32_t first = seq > (uint32_t)LOGLEN ? seq - LOGLEN + 1 : 1;
  if (since + 1 > first) first = since + 1;
  bool any = false;
  for (uint32_t n = first; n <= seq; n++) {
    const LogEntry &e = log_[n % LOGLEN];
    if (e.n != n) continue;
    if (any) j += ",";
    any = true;
    j += "{\"n\":" + std::to_string(n) + ",\"src\":\"" + SRC[e.src & 3] + "\",\"line\":" + jstr(e.line) +
         ",\"reply\":" + jstr(e.reply) + "}";
  }
  return j + "]}";
}

std::string Controller::settingsJson() {
  std::string j = "{";
  const char *base = (const char *)&cfg;
  for (int i = 0; i < FIELD_COUNT; i++) {
    const Field &f = FIELDS[i];
    if (f.type == F_SECRET) continue;
    if (j.size() > 1) j += ",";
    j += "\"" + std::string(f.name) + "\":";
    const char *p = base + f.off;
    switch (f.type) {
      case F_FLOAT: { float v; memcpy(&v, p, sizeof(v)); j += fnum(v, 3); break; }
      case F_U8: j += std::to_string(*(const uint8_t *)p); break;
      case F_I8: j += std::to_string(*(const int8_t *)p); break;
      case F_U16: { uint16_t v; memcpy(&v, p, sizeof(v)); j += std::to_string(v); break; }
      default: j += jstr(p);
    }
  }
  j += ",\"id\":" + jstr(hal.machineId().c_str()) + ",\"cfg\":" + std::to_string(cfgMark());
  j += std::string(",\"apOpen\":") + (apPassword(cfg.apPass).empty() ? "true" : "false");      // whether its own network has a password (the password itself is never sent)
  j += ",\"version\":\"" PLOTTER_VERSION "\",\"net\":" + hal.netJson() + "}";
  return j;
}

// Body: one "name=value" per line. Unknown names and out-of-range values are skipped.
std::string Controller::applySettingsText(const std::string &body, bool &netChanged) {
  char *base = (char *)&cfg;
  std::string bad;
  size_t p = 0;
  while (p < body.size()) {
    size_t e = body.find('\n', p);
    if (e == std::string::npos) e = body.size();
    std::string line = body.substr(p, e - p);
    p = e + 1;
    size_t eq = line.find('=');
    if (eq == std::string::npos) continue;
    std::string key = trim(line.substr(0, eq)), val = line.substr(eq + 1);
    if (!val.empty() && val.back() == '\r') val.pop_back();
    bool found = false;
    uint8_t ipWas = cfg.ipLast;
    for (int i = 0; i < FIELD_COUNT; i++) {
      const Field &f = FIELDS[i];
      if (key != f.name) continue;
      found = true;
      char *dst = base + f.off;
      if (f.type == F_STR || f.type == F_SECRET) {
        if (val.size() >= f.len) { bad += key + " "; break; }
        if (key == "apPass" && val == "none") val = "";      // "none" takes the password off the plotter's own network (an empty box on the page means "leave it")
        if (key == "apPass" && !val.empty() && val.size() < 8) { bad += key + " "; break; }
        if (strcmp(dst, val.c_str()) != 0 && key != "name") netChanged = true;
        memset(dst, 0, f.len);
        memcpy(dst, val.c_str(), val.size());
        break;
      }
      char *end;
      float v = strtof(val.c_str(), &end);
      if (end == val.c_str() || !(v >= f.lo && v <= f.hi)) { bad += key + " "; break; }
      switch (f.type) {
        case F_FLOAT: memcpy(dst, &v, sizeof(v)); break;
        case F_U8: *(uint8_t *)dst = (uint8_t)v; break;
        case F_I8: *(int8_t *)dst = (int8_t)(v < 0 ? -1 : 1); break;
        case F_U16: { uint16_t u = (uint16_t)v; memcpy(dst, &u, sizeof(u)); break; }
        default: break;
      }
      break;
    }
    if (!found) bad += key + " ";
    if (cfg.ipLast != ipWas) netChanged = true;        // takes effect the next time it joins the network
  }
  return bad;
}

// ================= HTTP =================
static bool hostAllowed(const std::string &hostHeader) {
  if (hostHeader.empty()) return true;
  std::string h = hostHeader.substr(0, hostHeader.find(':'));
  for (auto &c : h) c = (char)tolower((unsigned char)c);
  if (h == "localhost") return true;
  if (h.size() > 6 && h.compare(h.size() - 6, 6, ".local") == 0) return true;
  bool ip = !h.empty();
  for (char c : h) if (!isdigit((unsigned char)c) && c != '.') ip = false;
  return ip;                         // anything else is a DNS-rebinding attempt
}

void Controller::handleHttp(const HttpRequest &req, HttpResponse &res) {
  handleHttpInner(req, res);
  bool api = req.path.compare(0, 5, "/api/") == 0;
  if (api && res.code >= 400) {
    std::string why = res.body.size() > 60 ? res.body.substr(0, 60) : res.body;
    dlog.add("refused %s %s: %d %s", req.method.c_str(), req.path.c_str(), res.code, why.c_str());
  } else if (req.method == "POST" && (req.path == "/api/settings" || req.path == "/api/settings/reset")) {
    std::string keys;      // the names only: never a password
    for (size_t p = 0; p < req.body.size();) {
      size_t e = req.body.find_first_of("&\n", p), eq = req.body.find('=', p);
      if (e == std::string::npos) e = req.body.size();
      if (eq != std::string::npos && eq < e) keys += (keys.empty() ? "" : " ") + req.body.substr(p, eq - p);
      p = e + 1;
    }
    dlog.add("settings saved: %.90s", req.path == "/api/settings/reset" ? "reset to factory values" : keys.c_str());
  } else if (req.method == "POST" && (req.path == "/api/stop" || req.path == "/api/pause" || req.path == "/api/resume")) {
    dlog.add("%s", req.path.c_str() + 5);
  }
}

void Controller::handleHttpInner(const HttpRequest &req, HttpResponse &res) {
  // a page left open asks for status and the log about once a second: that is "connected", not "talking"
  noteClient(!(req.path == "/api/status" || req.path == "/api/log"));
  auto fail = [&](int code, const char *msg) {
    res.code = code;
    res.body = std::string("{\"error\":") + jstr(msg) + "}";
  };
  if (!hostAllowed(req.host)) return fail(403, "unexpected host name");
  bool post = req.method == "POST";
  if (!post && req.method != "GET" && req.method != "HEAD") return fail(405, "method not allowed");
  if (post) {
    // A custom header cannot be sent cross-site without a CORS preflight, which we never grant.
    if (req.requestedWith != "plotter") return fail(403, "missing X-Requested-With");
    if (!req.origin.empty()) {
      size_t s = req.origin.find("://");
      std::string oh = s == std::string::npos ? req.origin : req.origin.substr(s + 3);
      if (oh != req.host) return fail(403, "cross-site request refused");
    }
  }
  const std::string &p = req.path;

  if (p.compare(0, 5, "/api/") != 0) {
    if (post) return fail(404, "not found");
    std::string want = p == "/" ? "/index.html" : p;
    const web::File *f = web.find(want);
    if (f) {
      res.contentType = web::mimeFor(f->path);
      res.etag = "\"" + f->fp + "\"";
      bool hashed = f->path.find(".h-") != std::string::npos;      // content-hashed name: cache forever
      res.cacheControl = hashed ? "public, max-age=31536000, immutable" : "no-cache";
      if (!req.ifNoneMatch.empty() && req.ifNoneMatch == res.etag) {
        res.code = 304;
        return;
      }
      res.file = web.blobPath(*f);
      res.len = f->size;
      res.gzip = f->gz;
      return;
    }
    if (want == "/index.html") {      // the app's files are not on the plotter (or not whole): say where to get them
      res.contentType = "text/html; charset=utf-8";
      res.data = (const uint8_t *)NO_APP_PAGE;
      res.len = strlen(NO_APP_PAGE);
      return;
    }
    res.contentType = "text/plain; charset=utf-8";
    res.code = 404;
    res.body = "Not found";
    return;
  }

  if (!post) {
    if (p == "/api/status") { res.body = statusJson(); return; }
    if (p == "/api/who") {      // "who are you": for a page looking for plotters on the network. Says nothing that needs keeping from anyone there
      res.anyOrigin = true;
      res.body = std::string("{\"plotter\":true,\"name\":") + jstr(cfg.name) + ",\"id\":" + jstr(hal.machineId().c_str()) + ",\"host\":" + jstr((hostSlug(cfg.name) + ".local").c_str()) +
                 ",\"version\":\"" PLOTTER_VERSION "\",\"busy\":" + (idle() ? "false" : "true") + "}";
      return;
    }
    if (p == "/api/log") { res.body = logJson((uint32_t)strtoul(queryArg(req.query, "since").c_str(), nullptr, 10)); return; }
    if (p == "/api/settings") { res.body = settingsJson(); return; }
    if (p == "/api/web") { res.code = web.list(res.body); return; }
    if (p == "/api/devlog") { res.body = dlog.json((uint32_t)strtoul(queryArg(req.query, "since").c_str(), nullptr, 10)); return; }
    if (p == "/api/update") { res.body = upd.json(hal.millis(), cfg.autoUpdate != 0); return; }
    if (p == "/api/fw") {      // which firmware this is (a fingerprint of its sources), and whether it can take one over the air
      res.body = std::string("{\"id\":\"" FW_ID "\",\"version\":\"" PLOTTER_VERSION "\",\"board\":\"" BOARD_NAME "\",\"layout\":") + std::to_string(FLASH_LAYOUT) +
                 ",\"api\":" + std::to_string(API_LEVEL) + ",\"hw\":" + std::to_string(cfg.hwRev) + ",\"free\":" + std::to_string(hal.fsFree()) + ",\"up\":" + std::to_string(hal.millis() / 1000) + "}";
      return;
    }
    return fail(404, "not found");
  }

  if (p == "/api/stop") { stopAll(); res.body = "{\"ok\":true}"; return; }
  if (p == "/api/pause") {
    if (job_ != JOB_RUNNING) return fail(409, "no drawing is running");
    snprintf(pauseMsg_, sizeof(pauseMsg_), "Paused");
    job_ = JOB_PAUSING;
    res.body = "{\"ok\":true}";
    return;
  }
  if (p == "/api/resume") {
    if (job_ != JOB_PAUSED) return fail(409, "not paused");
    if (!idle() && (busy_ || qCount_ > 0)) return fail(409, "still moving");
    push("G90", SRC_SYS);
    push(("G0 X" + fnum(resumeX_) + " Y" + fnum(resumeY_)).c_str(), SRC_SYS);
    if (resumePenDown_) push(("M3 S" + fnum(resumeAngle_, 1)).c_str(), SRC_SYS);
    if (resumeRelative_) push("G91", SRC_SYS);
    pauseMsg_[0] = 0;
    job_ = JOB_RUNNING;
    res.body = "{\"ok\":true}";
    return;
  }
  if (p == "/api/gcode") {
    bool jobBusy = job_ == JOB_RUNNING || job_ == JOB_PAUSING || job_ == JOB_UPLOADING;
    int accepted = 0, refused = 0;
    size_t pos = 0;
    bool full = false;
    while (pos < req.body.size() && !full) {
      size_t e = req.body.find('\n', pos);
      if (e == std::string::npos) e = req.body.size();
      std::string line = trim(req.body.substr(pos, e - pos));
      std::string reply;
      if (line.empty()) {
      } else if (realtime(line.c_str(), reply)) {
        addLog(SRC_WEB, line.c_str(), reply);
      } else if (jobBusy) {
        refused++;
      } else if (line.size() >= (size_t)LINE_MAX) {
        addLog(SRC_WEB, line.substr(0, 60).c_str(), "ERR LINE TOO LONG");
      } else if (!push(line.c_str(), SRC_WEB)) {
        full = true;
        break;
      }
      accepted++;
      pos = e + 1;
    }
    if (refused && accepted == refused) return fail(409, "a drawing is running");
    res.body = "{\"accepted\":" + std::to_string(accepted) + ",\"free\":" + std::to_string(QLEN - (int)qCount_) +
               ",\"logSeq\":" + std::to_string((uint32_t)logSeq_) + "}";
    return;
  }
  // the web app's files: send the new list, then the files it says are missing (base64, in order), then switch over.
  // Not while drawing: writing flash pauses both cores for a moment.
  if (p == "/api/update/check") { upd.checkNow(); res.body = "{\"ok\":true}"; return; }
  if ((p.compare(0, 9, "/api/web/") == 0 || p.compare(0, 8, "/api/fw/") == 0) && upd.busy()) return fail(409, "the plotter is fetching an update itself: try again in a minute");
  if (p.compare(0, 9, "/api/web/") == 0) {
    if (job_ != JOB_NONE) return fail(409, "busy drawing: update the app when it is done");
    if (p == "/api/web/begin") { res.code = web.beginUpdate(req.body, res.body); return; }
    if (p == "/api/web/put") { res.code = web.put(queryArg(req.query, "f"), (uint32_t)strtoul(queryArg(req.query, "o").c_str(), nullptr, 10), req.body, res.body); return; }
    if (p == "/api/web/commit") { res.code = web.commit(res.body); return; }
    return fail(404, "not found");
  }
  // a new firmware, over the air: its gzipped image in base64 pieces into /fw.gz, checked against its fingerprint, then installed
  // by the boot loader at a restart (it copies only the 4 KB pages that differ). Settings and the app's files are kept.
  if (p.compare(0, 8, "/api/fw/") == 0) {
    if (job_ != JOB_NONE) return fail(409, "busy drawing: update the firmware when it is done");
    if (p == "/api/fw/begin") {
      char fp[24];
      unsigned long size = 0;
      if (sscanf(req.body.c_str(), "%20s %lu", fp, &size) != 2 || strlen(fp) != 16 || size < 1024 || size > 1000000) return fail(400, "expected: fingerprint size");
      hal.fileRemove("/fw.gz");
      hal.fileRemove("/fw.gz.part");
      if (size + 32 * 1024 > hal.fsFree()) return fail(507, "not enough room on the plotter");
      fwFp_ = fp;
      fwSize_ = (uint32_t)size;
      res.body = "{\"ok\":true}";
      return;
    }
    if (p == "/api/fw/put") {
      if (fwFp_.empty()) return fail(409, "no firmware update under way");
      res.code = web::putPiece(hal, "/fw.gz.part", "/fw.gz", fwFp_, fwSize_, (uint32_t)strtoul(queryArg(req.query, "o").c_str(), nullptr, 10), req.body, res.body);
      return;
    }
    if (p == "/api/fw/install") {
      if (fwFp_.empty() || hal.fileSize("/fw.gz") != (long)fwSize_) return fail(409, "the new firmware is not all here");
      if (!idle()) return fail(409, "busy");
      if (!hal.installFirmware("/fw.gz")) return fail(501, "this plotter cannot install firmware itself");
      fwFp_.clear();
      restartAtMs = hal.millis() + 1500;      // after this answer has gone out
      if (!restartAtMs) restartAtMs = 1;
      res.body = "{\"ok\":true,\"restarting\":true}";
      return;
    }
    return fail(404, "not found");
  }
  if (p == "/api/job/begin") {
    if (job_ == JOB_UPLOADING) hal.jobClose();
    else if (!idle()) return fail(409, "busy");
    if (!hal.jobOpen(true)) return fail(500, "cannot open storage");
    snprintf(jobName_, sizeof(jobName_), "%s", trim(req.body).c_str());
    jobTotal_ = jobFed_ = 0;
    jobEof_ = false;
    jobDone_ = 0;
    jobErrors_ = 0;
    lastError_[0] = 0;
    job_ = JOB_UPLOADING;
    res.body = "{\"ok\":true}";
    return;
  }
  if (p == "/api/job/append") {
    if (job_ != JOB_UPLOADING) return fail(409, "no upload in progress");
    size_t pos = 0;
    std::string out;
    uint32_t lines = 0;
    while (pos < req.body.size()) {
      size_t e = req.body.find('\n', pos);
      if (e == std::string::npos) e = req.body.size();
      std::string line = trim(req.body.substr(pos, e - pos));
      pos = e + 1;
      if (line.empty() || line.size() >= (size_t)LINE_MAX) continue;
      out += line;
      out += '\n';
      lines++;
    }
    if (!out.empty() && !hal.jobWrite(out.data(), out.size())) {
      hal.jobClose();
      job_ = JOB_NONE;
      return fail(507, "storage full");
    }
    jobTotal_ += lines;
    res.body = "{\"lines\":" + std::to_string(jobTotal_) + "}";
    return;
  }
  if (p == "/api/job/start") {
    if (job_ != JOB_UPLOADING || jobTotal_ == 0) return fail(409, "nothing uploaded");
    hal.jobClose();
    if (!hal.jobOpen(false)) { job_ = JOB_NONE; return fail(500, "cannot read storage"); }
    jobStartMs_ = hal.millis();
    job_ = JOB_RUNNING;
    res.body = "{\"ok\":true}";
    return;
  }
  if (p == "/api/job/cancel") {
    if (job_ == JOB_UPLOADING) { hal.jobClose(); job_ = JOB_NONE; }
    res.body = "{\"ok\":true}";
    return;
  }
  if (p == "/api/settings" || p == "/api/settings/reset") {
    if (!idle()) return fail(409, "busy: wait for the plotter to stop");
    bool net = false;
    std::string bad;
    const float wasW = cfg.areaW, wasH = cfg.areaH;
    const int wasDX = cfg.homeDirX, wasDY = cfg.homeDirY;
    if (p == "/api/settings/reset") {
      char ssid[33], pass[65];
      memcpy(ssid, cfg.ssid, sizeof(ssid));
      memcpy(pass, cfg.pass, sizeof(pass));
      settingsDefaults(cfg);
      memcpy(cfg.ssid, ssid, sizeof(ssid));
      memcpy(cfg.pass, pass, sizeof(pass));
      ownName();
    } else {
      bad = applySettingsText(req.body, net);
    }
    // Home at the far end of an axis sits at the area's size on that axis. When the size changes, home's number changes with
    // it, so the pen's number has to follow: the pen has not moved, and is still as far from home as it was.
    if (cfg.homeDirX >= 0 && wasDX >= 0 && cfg.areaW != wasW) machine.motion.pos[0] += lroundf((cfg.areaW - wasW) * cfg.stepsPerMmX);
    if (cfg.homeDirY >= 0 && wasDY >= 0 && cfg.areaH != wasH) machine.motion.pos[1] += lroundf((cfg.areaH - wasH) * cfg.stepsPerMmY);
    machine.syncFromSteps();
    machine.applySettings();
    bool saved = hal.saveSettings(&cfg, sizeof(cfg));
    if (saved) machine.cfgDirty = false;
    push(machine.penIsDown ? "M3" : "M5", SRC_SYS);           // show the new pen height
    std::string j = settingsJson();
    j.pop_back();
    j += ",\"saved\":" + std::string(saved ? "true" : "false") + ",\"restartNeeded\":" + (net ? "true" : "false") +
         ",\"rejected\":" + jstr(trim(bad).c_str()) + "}";
    res.body = j;
    return;
  }
  if (p == "/api/restart") {
    if (!idle()) return fail(409, "busy");
    restartAtMs = hal.millis() + 600;
    res.body = "{\"ok\":true}";
    return;
  }
  fail(404, "not found");
}
