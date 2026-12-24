#include <set>
// PC tests for lib/plotcore: motion, G-code machine, controller and HTTP API.
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include "controller.h"
#include "linetag.h"

struct TestHal : Hal {
  uint64_t us = 4294000000ull;                 // start near 32-bit wrap on purpose
  long rotor[2] = {0, 0};
  int lastIdx[2] = {-1, -1};
  bool bad = false;
  float servoAngle = -1;
  std::vector<float> servoLog;
  std::vector<std::pair<long, long>> trace;
  std::vector<double> stepTimes;
  long switchAt[2] = {-1000000, -1000000};     // rotor position at/below which the switch closes
  Settings saved{};
  bool haveSaved = false;
  std::string job;
  size_t jobPos = 0;
  int invert[2] = {1, 1};
  bool restarted = false;

  long rotor2 = 0; int last2 = -1; bool bad2 = false; uint8_t bits2 = 0xFF;      // the second (left) Y motor, as its own coils see it
  void coils(int axis, uint8_t bits) override {
    static const uint8_t SEQ[8] = {0x1, 0x3, 0x2, 0x6, 0x4, 0xC, 0x8, 0x9};
    if (axis == 2) {
      bits2 = bits;
      if (!bits) return;
      int i2 = -1;
      for (int i = 0; i < 8; i++) if (SEQ[i] == bits) i2 = i;
      if (i2 < 0) { bad2 = true; return; }
      if (last2 >= 0) { int d = (i2 - last2 + 8) % 8; if (d == 1) rotor2++; else if (d == 7) rotor2--; else if (d != 0) bad2 = true; }
      last2 = i2;
      return;
    }
    if (!bits) return;
    int idx = -1;
    for (int i = 0; i < 8; i++) if (SEQ[i] == bits) idx = i;
    if (idx < 0) { bad = true; return; }
    if (lastIdx[axis] >= 0) {
      int d = (idx - lastIdx[axis] + 8) % 8;
      if (d == 1) rotor[axis] += invert[axis];
      else if (d == 7) rotor[axis] -= invert[axis];
      else if (d != 0) bad = true;
    }
    lastIdx[axis] = idx;
    trace.push_back({rotor[0], rotor[1]});
    stepTimes.push_back((double)us);
  }
  uint32_t micros() override { us += 2; return (uint32_t)us; }
  uint32_t millis() override { return (uint32_t)(us / 1000); }
  void delayMs(uint32_t ms) override { us += (uint64_t)ms * 1000; }
  void servo(float a) override { servoAngle = a; servoLog.push_back(a); }
  bool endstopClosed(int axis) override { return rotor[axis] <= switchAt[axis]; }
  void lock() override {}
  void unlock() override {}
  bool loadSettings(void *d, size_t n) override { if (!haveSaved) return false; memcpy(d, &saved, n); return true; }
  bool saveSettings(const void *s, size_t n) override { memcpy(&saved, s, n); haveSaved = true; return true; }
  bool jobOpen(bool w) override { if (w) job.clear(); jobPos = 0; return true; }
  bool jobWrite(const char *d, size_t n) override { job.append(d, n); return true; }
  int jobReadLine(char *dst, size_t n) override {
    if (jobPos >= job.size()) return -1;
    size_t e = job.find('\n', jobPos);
    if (e == std::string::npos) e = job.size();
    size_t len = std::min(e - jobPos, n - 1);
    memcpy(dst, job.data() + jobPos, len);
    dst[len] = 0;
    jobPos = e + 1;
    return (int)len;
  }
  void jobClose() override {}
  std::string netJson() override { return "{\"ap\":true}"; }
  void restart() override { restarted = true; }
  // flash files, in memory
  std::map<std::string, std::string> fs;
  uint32_t fsSize = 3u << 20;
  long fileSize(const char *p) override { auto i = fs.find(p); return i == fs.end() ? -1 : (long)i->second.size(); }
  bool fileRead(const char *p, uint32_t off, uint8_t *d, uint32_t n) override {
    auto i = fs.find(p);
    if (i == fs.end() || off + n > i->second.size()) return false;
    memcpy(d, i->second.data() + off, n);
    return true;
  }
  bool fileWrite(const char *p, const uint8_t *d, uint32_t n, bool append) override {
    if (n > fsFree()) return false;
    std::string &f = fs[p];
    if (!append) f.clear();
    f.append((const char *)d, n);
    return true;
  }
  bool fileRemove(const char *p) override { return fs.erase(p) > 0; }
  bool fileRename(const char *a, const char *b) override { auto i = fs.find(a); if (i == fs.end()) return false; std::string v = i->second; fs.erase(i); fs[b] = v; return true; }
  void fileList(const char *dir, std::vector<std::string> &names) override {
    std::string pre = std::string(dir) + "/";
    for (auto &kv : fs) if (kv.first.compare(0, pre.size(), pre) == 0 && kv.first.find('/', pre.size()) == std::string::npos) names.push_back(kv.first.substr(pre.size()));
  }
  std::string installed;
  bool installFirmware(const char *p) override { installed = p; return fileSize(p) > 0; }
  uint32_t fsTotal() override { return fsSize; }
  uint32_t fsFree() override { uint64_t u = 0; for (auto &kv : fs) u += kv.second.size(); return u >= fsSize ? 0 : (uint32_t)(fsSize - u); }
  // the internet, in memory: url -> bytes. Each read hands over at most piece bytes, and every other read nothing (still on its way)
  std::map<std::string, std::string> net;
  bool isOnline = false;
  std::vector<std::string> opened;
  std::string body;
  size_t at = 0, piece = 700;
  bool open = false, tick = false;
  bool online() override { return isOnline; }
  int httpOpen(const char *url, long &len) override {
    opened.push_back(url);
    auto i = net.find(url);
    if (i == net.end()) { len = -1; open = true; body.clear(); return 404; }
    body = i->second; at = 0; open = true; len = (long)body.size();
    return 200;
  }
  int httpRead(uint8_t *d, uint32_t n) override {
    if (!open) return -1;
    tick = !tick;
    if (tick) return 0;
    if (at >= body.size()) return -1;
    size_t k = std::min<size_t>(std::min<size_t>(n, piece), body.size() - at);
    memcpy(d, body.data() + at, k);
    at += k;
    return (int)k;
  }
  void httpClose() override { open = false; }
};

static int fails = 0, checks = 0;
#define CHECK(c) do { checks++; if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)
#define EQ(a, b) do { checks++; std::string _a = (a), _b = (b); if (_a != _b) { printf("FAIL line %d: got \"%s\" want \"%s\"\n", __LINE__, _a.c_str(), _b.c_str()); fails++; } } while (0)
static bool near(double a, double b, double rel) { return fabs(a - b) <= rel * fabs(b) + 1e-9; }
static bool starts(const std::string &s, const char *p) { return s.compare(0, strlen(p), p) == 0; }
static bool contains(const std::string &s, const char *p) { return s.find(p) != std::string::npos; }

static std::string b64(const std::string &in) {
  static const char *T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string o;
  size_t i = 0;
  for (; i + 2 < in.size(); i += 3) {
    uint32_t v = (uint8_t)in[i] << 16 | (uint8_t)in[i + 1] << 8 | (uint8_t)in[i + 2];
    o += T[v >> 18]; o += T[v >> 12 & 63]; o += T[v >> 6 & 63]; o += T[v & 63];
  }
  if (i + 1 == in.size()) { uint32_t v = (uint8_t)in[i] << 16; o += T[v >> 18]; o += T[v >> 12 & 63]; o += "=="; }
  else if (i + 2 == in.size()) { uint32_t v = (uint8_t)in[i] << 16 | (uint8_t)in[i + 1] << 8; o += T[v >> 18]; o += T[v >> 12 & 63]; o += T[v >> 6 & 63]; o += '='; }
  return o;
}

struct Rig {
  TestHal hal;
  Controller ctl{hal};
  Machine &m = ctl.machine;
  Rig() { ctl.begin(); ctl.backBegin(); }
  std::string g(const char *line) { return m.execute(line); }
  void run(int maxIter = 200000) {           // pump both "cores" until nothing is left to do
    for (int i = 0; i < maxIter; i++) {
      ctl.frontPoll();
      ctl.backPoll();
      if (status().find("\"state\":\"idle\"") != std::string::npos || status().find("\"state\":\"paused\"") != std::string::npos ||
          status().find("\"state\":\"alarm\"") != std::string::npos) {
        ctl.frontPoll();
        ctl.backPoll();
        if (status() == lastStatus) return;
        lastStatus = status();
      }
    }
    printf("FAIL: run() never settled\n");
    fails++;
  }
  std::string lastStatus;
  HttpResponse http(const char *method, const char *path, const std::string &body = "", bool goodHeaders = true) {
    HttpRequest r;
    r.method = method;
    std::string p = path;
    size_t q = p.find('?');
    r.path = p.substr(0, q);
    if (q != std::string::npos) r.query = p.substr(q + 1);
    r.body = body;
    r.host = "192.168.4.1";
    if (goodHeaders) r.requestedWith = "plotter";
    HttpResponse res;
    ctl.handleHttp(r, res);
    return res;
  }
  std::string status() { return http("GET", "/api/status").body; }
  void resetTrace() { hal.trace.clear(); hal.stepTimes.clear(); }
};

static void testMotion() {
  Rig r;
  r.g("G0 X12.34 Y0");
  CHECK(r.hal.rotor[0] == 1234 && r.hal.rotor[1] == 0);
  r.g("G0 X-0.5 Y0.77");
  CHECK(r.hal.rotor[0] == -50 && r.hal.rotor[1] == 77 && !r.hal.bad);

  long targets[][2] = {{1000, 1000}, {1000, 370}, {-333, 900}, {7, -1000}, {1, 1}};
  for (auto &t : targets) {
    Rig q;
    q.m.motion.lineTo(t[0], t[1], 800);
    CHECK(q.hal.rotor[0] == t[0] && q.hal.rotor[1] == t[1]);
    double len = hypot((double)t[0], (double)t[1]), worst = 0;
    for (auto &p : q.hal.trace) worst = fmax(worst, fabs((double)p.first * t[1] - (double)p.second * t[0]) / len);
    CHECK(worst <= 1.0 && !q.hal.bad);
  }
  {  // trapezoid timing, capped speed, starts at start speed
    Rig q;
    q.m.motion.energize();
    q.resetTrace();
    double t0 = (double)q.hal.us;
    q.m.motion.lineTo(8000, 0, 5000);
    double v = 800, v0 = 250, a = 1500, n = 8000;
    double expect = 2 * (v - v0) / a + (n - (v * v - v0 * v0) / a) / v;
    CHECK(near(((double)q.hal.us - t0) / 1e6, expect, 0.02));
    double minGap = 1e9;
    for (size_t i = 1; i < q.hal.stepTimes.size(); i++) minGap = fmin(minGap, q.hal.stepTimes[i] - q.hal.stepTimes[i - 1]);
    CHECK(minGap >= 1e6 / 800 * 0.99);
    CHECK(near(q.hal.stepTimes[1] - q.hal.stepTimes[0], 1e6 / 250, 0.03));
  }
  {  // speed override halves the speed
    Rig q;
    q.m.motion.energize();
    q.g("M220 S50");
    double t0 = (double)q.hal.us;
    q.m.motion.lineTo(4000, 0, 100);
    CHECK(near(((double)q.hal.us - t0) / 1e6, 80.0, 0.03));
  }
  {  // invert flips the motor, not the coordinates
    Rig q;
    q.ctl.cfg.invertY = 1;
    q.m.applySettings();
    q.g("G0 X1 Y1");
    CHECK(q.hal.rotor[0] == 100 && q.hal.rotor[1] == -100 && q.m.motion.pos[1] == 100);
  }
  {  // home at the top: a new height must not move the pen's place. (Set home, drive to the far corner, "Use pen position", save, go home.)
    Rig q;
    CHECK(q.http("POST", "/api/settings", "homeDirY=1\nareaW=80\nareaH=80\n").code == 200); q.run();
    q.g("G28"); q.run();                                        // no switches: home is here, at Y 80
    long home0 = q.hal.rotor[0], home1 = q.hal.rotor[1];
    q.g("G0 X149 Y-27"); q.run();                               // the real travel is 149 x 107, more than the area saved so far
    CHECK(q.http("POST", "/api/settings", "areaW=149\nareaH=107\n").code == 200); q.run();
    CHECK(near(q.m.x, 149, 0.02) && near(q.m.y, 0, 0.02));              // the far corner is now X 149, Y 0
    q.g("G0 X0 Y107"); q.run();                                 // home
    CHECK(q.hal.rotor[0] == home0 && q.hal.rotor[1] == home1);          // and the motors are back exactly where home was set
    CHECK(q.http("POST", "/api/settings", "areaH=90\n").code == 200); q.run();     // a smaller area, pen at home: it is still home
    CHECK(near(q.m.y, 90, 0.02));
    Rig b;                                             // home at the bottom left: nothing shifts
    b.g("G0 X30 Y40"); b.run();
    CHECK(b.http("POST", "/api/settings", "areaW=149\nareaH=107\n").code == 200); b.run();
    CHECK(near(b.m.x, 30, 0.02) && near(b.m.y, 40, 0.02));
    Rig c;                                             // home at the right
    CHECK(c.http("POST", "/api/settings", "homeDirX=1\n").code == 200); c.run();
    c.g("G28"); c.run();
    c.g("G0 X10"); c.run();
    CHECK(c.http("POST", "/api/settings", "areaW=100\n").code == 200); c.run();
    CHECK(near(c.m.x, 30, 0.02));                      // still 70 mm from home
  }
  {  // the pen's angles reach the servo's whole range, to try and to keep (they stopped at 180: "try 200" really went to 180, and 200 could not be saved)
    Rig q;
    q.g("M280 S200"); q.run();
    CHECK(near(q.hal.servoAngle, 200, 0.01));
    CHECK(q.http("POST", "/api/settings", "penUp=200\npenDown=-40\n").code == 200); q.run();
    CHECK(near(q.ctl.cfg.penUp, 200, 1e-4) && near(q.ctl.cfg.penDown, -40, 1e-4));
    { Controller again(q.hal); again.begin(); CHECK(near(again.cfg.penUp, 200, 1e-4)); }      // and it is remembered
    q.g("M5"); q.run();
    CHECK(near(q.hal.servoAngle, 200, 0.01));
    q.g("M280 S999"); q.run();
    CHECK(near(q.hal.servoAngle, 270, 0.01));          // the servo's end
    auto r = q.http("POST", "/api/settings", "penUp=300\n");
    CHECK(contains(r.body, "penUp") && near(q.ctl.cfg.penUp, 200, 1e-4));      // beyond it: refused, the old value stays
  }
  {  // the second Y motor steps with the first, one for one: mirrored as shipped, the same way when its setting is on. X never moves it
    Rig q;
    q.g("G0 X3 Y2");
    CHECK(q.hal.rotor[1] == 200 && q.hal.rotor2 == -200 && !q.hal.bad2);
    q.g("G0 X0 Y0.5");
    CHECK(q.hal.rotor[1] == 50 && q.hal.rotor2 == -50 && !q.hal.bad2);
    Rig s;
    s.ctl.cfg.reverseY2 = 1;
    s.m.applySettings();
    s.g("G0 X1 Y2");
    CHECK(s.hal.rotor[1] == 200 && s.hal.rotor2 == 200 && !s.hal.bad2);
    Rig i;                                  // Reverse Y turns both
    i.ctl.cfg.invertY = 1;
    i.m.applySettings();
    i.g("G0 Y1");
    CHECK(i.hal.rotor[1] == -100 && i.hal.rotor2 == 100 && !i.hal.bad2);
    i.m.motion.release();
    CHECK(i.hal.bits2 == 0);                // and it rests with the others
  }
}

static void testIdentity() {
  // One phone may talk to several plotters at the same address: every status report says which plotter it is and carries a mark of its settings
  Rig r;
  auto num = [](const std::string &j, const char *key) { size_t p = j.find(std::string("\"") + key + "\":"); return p == std::string::npos ? std::string("?") : j.substr(p + strlen(key) + 3, j.find_first_of(",}", p + strlen(key) + 3) - p - strlen(key) - 3); };
  std::string s0 = r.status(), g0 = r.http("GET", "/api/settings", "").body;
  CHECK(contains(s0, "\"id\":") && contains(g0, "\"id\":"));
  CHECK(num(s0, "cfg") != "?" && num(s0, "cfg") == num(g0, "cfg"));          // the settings and the status agree
  r.http("POST", "/api/settings", "areaW=91\n");
  std::string s1 = r.status();
  CHECK(num(s1, "cfg") != num(s0, "cfg"));                                   // a setting changed: so did the mark
  CHECK(num(s1, "cfg") == num(r.http("GET", "/api/settings", "").body, "cfg"));
  r.g("M203 S5");
  CHECK(num(r.status(), "cfg") != num(s1, "cfg"));                           // also when a command changed it
  r.http("POST", "/api/settings", "areaW=80\nmaxSpeed=8\n");
  Rig q;
  CHECK(num(q.status(), "cfg") == num(s0, "cfg"));                           // the same settings: the same mark
}

static void testNames() {
  // Each plotter has a name of its own, from its chip: the same every time for one board, and (nearly always) different between boards
  CHECK(plotterName("") == "Pen Plotter");
  std::string a = plotterName("E6614103E7452D2F"), b = plotterName("E6614103E7452D30");
  CHECK(a == plotterName("E6614103E7452D2F") && a != b && a.find(' ') != std::string::npos && a.size() <= 23);
  std::set<std::string> seen;
  for (int i = 0; i < 200; i++) seen.insert(plotterName("E66141" + std::to_string(1000003 * i)));
  CHECK(seen.size() > 170);                                              // 200 boards, 1024 names: few share one
  CHECK(hostSlug("Brave Otter") == "penplotter-brave-otter" && hostSlug("  My  Plotter #2! ") == "penplotter-my-plotter-2" && hostSlug("") == "penplotter" && hostSlug("Pen Plotter") == "penplotter");
  CHECK(hostSlug("PenPlotter Shop") == "penplotter-shop" && hostSlug(std::string(40, 'x')).size() == 31);      // always says what it is, never twice, never too long
  CHECK(apName("Brave Otter") == "PenPlotter Brave Otter" && apName("Pen Plotter") == "PenPlotter" && apName(std::string(40, 'x')).size() == 32);
  CHECK(apName("PenPlotter Shop") == "PenPlotter Shop" && apName("pen plotter 2") == "pen plotter 2");
  struct IdHal : TestHal { std::string machineId() override { return "E6614103E7452D2F"; } };
  IdHal h;
  Controller c(h);
  c.begin();
  CHECK(std::string(c.cfg.name) == a);                                   // a new plotter takes its own name
  HttpRequest q; q.method = "GET"; q.path = "/api/who"; q.host = "192.168.1.200"; q.origin = "https://somewhere.else";
  HttpResponse rs;
  c.handleHttp(q, rs);
  CHECK(rs.code == 200 && rs.anyOrigin && contains(rs.body, "\"plotter\":true") && contains(rs.body, a.c_str()) && contains(rs.body, "E6614103E7452D2F") && contains(rs.body, "-") );
  HttpResponse r2; q.path = "/api/status";
  c.handleHttp(q, r2);
  CHECK(!r2.anyOrigin && contains(r2.body, "\"name\":"));                // everything else stays closed to other sites
  Settings keep = c.cfg;                                                 // a name that was chosen is kept
  strcpy(keep.name, "Workshop");
  IdHal h2; h2.saved = keep; h2.haveSaved = true;
  Controller c2(h2);
  c2.begin();
  CHECK(std::string(c2.cfg.name) == "Workshop");
}

static void testBacklash() {
  // The slack in a drive: when an axis turns round, the motor turns that much further than the pen is counted as moving.
  Rig r;                                   // 100 steps per mm
  r.http("POST", "/api/settings", "backlashX=0.2\nbacklashY=0.3\n");
  CHECK(near(r.ctl.cfg.backlashX, 0.2, 1e-5) && r.m.motion.backlash[0] == 20 && r.m.motion.backlash[1] == 30);
  r.g("G0 X5 Y5");
  CHECK(r.hal.rotor[0] == 500 && r.hal.rotor[1] == 500);               // the first move: nothing taken up, which side the slack is on is not known
  r.g("G0 X6");
  CHECK(r.hal.rotor[0] == 600);                                        // on in the same direction: nothing
  r.g("G0 X4");
  CHECK(r.hal.rotor[0] == 600 - 200 - 20 && r.hal.rotor[1] == 500);    // turned round: 20 more steps, X only
  CHECK(near(r.m.x, 4, 1e-4));                                         // and the position is what was asked for
  r.g("G0 X3 Y4");
  CHECK(r.hal.rotor[0] == 280 && r.hal.rotor[1] == 500 - 100 - 30);    // X carries on, Y turns round
  r.g("G0 X5 Y6");
  CHECK(r.hal.rotor[0] == 280 + 200 + 20 && r.hal.rotor[1] == 370 + 200 + 30 && !r.hal.bad);   // both back again: the motors end where they were for (5, 6)... plus nothing
  r.g("G2 X5 Y6 I1 J0");                                                // a full circle, clockwise from its leftmost point
  CHECK(r.hal.rotor[0] == 480 && r.hal.rotor[1] == 600 && near(r.m.x, 5, 1e-4) && near(r.m.y, 6, 1e-4));   // back where it began. Y turned round twice, X once: X's slack is now on its other side
  Rig o;                                   // out of range: refused
  CHECK(contains(o.http("POST", "/api/settings", "backlashX=9\n").body, "backlashX") && o.ctl.cfg.backlashX == 0);
  Rig z;                                   // none set: nothing extra, ever
  z.g("G0 X5");
  z.g("G0 X2");
  CHECK(z.hal.rotor[0] == 200);
}

static void testGcode() {
  Rig r;
  EQ(r.g("G0 X1 Y2"), "OK");
  EQ(r.g("g1 x2 y2 f300 ; lower case + comment"), "OK");
  EQ(r.g("M3"), "OK PEN DOWN");
  EQ(r.g("M114"), "X:2.00 Y:2.00 PEN:DOWN");
  CHECK(r.hal.servoAngle == 80);
  EQ(r.g("M5"), "OK PEN UP");
  CHECK(r.hal.servoAngle == 60);
  EQ(r.g("M3 S95"), "OK PEN DOWN");           // per-move pen angle (pressure)
  CHECK(r.hal.servoAngle == 95);
  r.g("M5");
  EQ(r.g(""), "OK");
  EQ(r.g("(only a comment)"), "OK");
  EQ(r.g("N10 G0 X3"), "OK");
  CHECK(r.hal.rotor[0] == 300);
  EQ(r.g("G99"), "ERR UNKNOWN G99");
  EQ(r.g("M9999"), "ERR UNKNOWN M9999");
  EQ(r.g("T1"), "ERR UNKNOWN CMD");
  EQ(r.g("hello"), "ERR UNKNOWN CMD");
  CHECK(starts(r.g("M115"), "OK FIRMWARE_NAME:PenPlotter"));
  CHECK(starts(r.g("M503"), "OK STEPS/MM"));
  EQ(r.g("M119"), "OK ENDSTOPS: none fitted");
  EQ(r.g("M117 Hello World"), "OK");
  CHECK(contains(r.status(), "\"message\":\"Hello World\""));

  // relative, inches, origin
  r.g("G92 X0 Y0");
  r.g("G91");
  r.g("G0 X2");
  r.g("G0 X2 Y1");
  CHECK(r.hal.rotor[0] == 700 && r.hal.rotor[1] == 300);
  r.g("G90");
  r.g("G20");
  r.g("G0 X1 Y0");                             // 1 inch
  CHECK(r.m.motion.pos[0] == 2540);
  r.g("G21");
  r.g("G92 X10");
  EQ(r.g("M114"), "X:10.00 Y:0.00 PEN:UP");

  // no rounding drift over many small moves with odd steps/mm
  Rig d;
  d.g("M92 X97.3");
  for (int i = 1; i <= 500; i++) {
    char b[40];
    snprintf(b, sizeof(b), "G1 X%.2f F480", i * 0.03);
    d.g(b);
  }
  CHECK(d.hal.rotor[0] == lround(15.0 * 97.3));

  // feed is modal and sets the speed
  Rig f;
  f.m.motion.energize();
  double t0 = (double)f.hal.us;
  f.g("G1 X40 F60");                           // 1 mm/s
  CHECK(near(((double)f.hal.us - t0) / 1e6, 40.0, 0.03));
  t0 = (double)f.hal.us;
  f.g("G1 X0");
  CHECK(near(((double)f.hal.us - t0) / 1e6, 40.0, 0.03));

  // dwell
  t0 = (double)f.hal.us;
  EQ(f.g("G4 P250"), "OK");
  CHECK(near(((double)f.hal.us - t0) / 1e6, 0.25, 0.1));
  t0 = (double)f.hal.us;
  f.g("G4 S2");
  CHECK(near(((double)f.hal.us - t0) / 1e6, 2.0, 0.1));
}

static void testArcs() {
  Rig r;
  r.g("G0 X35 Y20");
  r.resetTrace();
  EQ(r.g("G2 X35 Y20 I-15 J0 F480"), "OK");
  CHECK(r.hal.rotor[0] == 3500 && r.hal.rotor[1] == 2000);
  double rmin = 1e9, rmax = 0;
  long ymin = 1 << 30, ymax = -(1 << 30);
  for (auto &p : r.hal.trace) {
    double rad = hypot(p.first - 2000.0, p.second - 2000.0);
    rmin = fmin(rmin, rad);
    rmax = fmax(rmax, rad);
    ymin = std::min(ymin, p.second);
    ymax = std::max(ymax, p.second);
  }
  CHECK(rmin > 1497 && rmax < 1503 && ymin < 510 && ymax > 3490);
  CHECK(r.hal.trace[40].second < 2000);        // clockwise from 3 o'clock heads to -Y

  Rig q;
  q.g("G0 X10 Y0");
  q.resetTrace();
  q.g("G3 X0 Y10 I-10 J0");
  CHECK(q.hal.rotor[0] == 0 && q.hal.rotor[1] == 1000);
  for (auto &p : q.hal.trace) CHECK(p.first >= -2 && p.second >= -2);

  // radius form: quarter circle, shorter arc
  Rig a;
  a.g("G0 X10 Y0");
  a.resetTrace();
  EQ(a.g("G3 X0 Y10 R10"), "OK");
  CHECK(a.hal.rotor[0] == 0 && a.hal.rotor[1] == 1000);
  rmin = 1e9; rmax = 0;
  for (auto &p : a.hal.trace) { double rad = hypot((double)p.first, (double)p.second); rmin = fmin(rmin, rad); rmax = fmax(rmax, rad); }
  CHECK(rmin > 997 && rmax < 1003);
  EQ(a.g("G2 X50 Y10 R3"), "ERR ARC RADIUS");
}

static void testHomingAndLimits() {
  {  // no switches: home sets the origin where the pen is
    Rig r;
    r.g("G0 X5 Y5");
    CHECK(starts(r.g("G28"), "OK HOMED"));
    EQ(r.g("M114"), "X:0.00 Y:0.00 PEN:UP");
    CHECK(r.hal.rotor[0] == 500);
  }
  {  // switches: finds them, backs off, zeroes
    Rig r;
    r.ctl.cfg.endstops = 1;
    r.m.applySettings();
    r.hal.rotor[0] = 2300;                      // carriage starts 23 mm / 9 mm from the switches
    r.hal.rotor[1] = 900;
    r.hal.switchAt[0] = r.hal.switchAt[1] = 0;
    EQ(r.g("M119"), "OK X:open Y:open");
    EQ(r.g("G28"), "OK HOMED");
    long back = lround(r.ctl.cfg.homeBackoff * 100);
    CHECK(labs(r.hal.rotor[0] - back) <= 2 && labs(r.hal.rotor[1] - back) <= 2);
    EQ(r.g("M114"), "X:0.00 Y:0.00 PEN:UP");
    CHECK(contains(r.status(), "\"homed\":true"));
    // hard limit: driving into the switch stops the move and raises an alarm
    r.g("M3");
    std::string rep = r.g("G1 X-20 F480");
    EQ(rep, "ERR LIMIT X");
    CHECK(r.hal.rotor[0] <= 0 && r.hal.rotor[0] > -5);
    CHECK(!r.m.penIsDown && r.hal.servoAngle == 60);     // pen lifted
    CHECK(starts(r.g("G0 X5"), "ERR ALARM"));
    CHECK(contains(r.status(), "\"state\":\"alarm\""));
    EQ(r.g("M999"), "OK ALARM CLEARED");
    EQ(r.g("G0 X5"), "OK");                               // moving away from the switch is allowed
    // homing one axis only
    r.g("G0 X8 Y8");
    EQ(r.g("G28 Y"), "OK HOMED");
    EQ(r.g("M114"), "X:8.00 Y:0.00 PEN:UP");
  }
  {  // switch never found -> error + alarm, not an endless grind
    Rig r;
    r.ctl.cfg.endstops = 1;
    r.m.applySettings();
    r.hal.rotor[0] = 500;
    CHECK(starts(r.g("G28 X"), "ERR HOMING X"));
    CHECK(contains(r.status(), "\"state\":\"alarm\""));
  }
  {  // normally-closed switches and homing toward the far end
    Rig r;
    r.ctl.cfg.endstops = 1;
    r.ctl.cfg.homeDirX = 1;
    r.m.applySettings();
    // X motor reversed, so machine +X drives the rotor down toward its switch at 0
    r.ctl.cfg.invertX = 1;
    r.m.applySettings();
    r.hal.rotor[0] = 3000;
    r.hal.rotor[1] = 400;
    r.hal.switchAt[0] = r.hal.switchAt[1] = 0;
    EQ(r.g("G28"), "OK HOMED");
    EQ(r.g("M114"), "X:80.00 Y:0.00 PEN:UP");   // far-end home sits at the area width
  }
  {  // home in the top-left corner, no switches: X0 Y<height>, with Y still growing up the page
    Rig r;
    EQ(r.g("M114"), "X:0.00 Y:0.00 PEN:UP");             // default: home is bottom-left
    r.ctl.cfg.homeDirY = 1;
    r.ctl.cfg.areaH = 60;
    r.m.applySettings();
    EQ(r.g("G28"), "OK HOMED (no switches: home set here)");
    EQ(r.g("M114"), "X:0.00 Y:60.00 PEN:UP");
    long y0 = r.hal.rotor[1];
    EQ(r.g("G0 X10 Y50"), "OK");                          // 10 mm down the page from home
    CHECK(r.hal.rotor[1] != y0);
    EQ(r.g("G0 X0 Y60"), "OK");                           // back to the parked corner
    CHECK(r.hal.rotor[1] == y0);
    r.g("M211 S1");
    EQ(r.g("G0 Y61"), "ERR SOFT LIMIT");                  // cannot go past home
    EQ(r.g("G0 Y0"), "OK");                               // the whole area below home is reachable
    r.g("G0 X30 Y30");
    EQ(r.g("G28 Y"), "OK HOMED (no switches: home set here)");
    EQ(r.g("M114"), "X:30.00 Y:60.00 PEN:UP");            // only Y renamed
    r.m.begin();                                          // switching on: the pen is taken to be parked at home
    EQ(r.g("M114"), "X:0.00 Y:60.00 PEN:UP");
    r.ctl.cfg.homeDirX = 1;
    r.m.begin();
    EQ(r.g("M114"), "X:80.00 Y:60.00 PEN:UP");
  }
  for (int corner = 0; corner < 4; corner++) {  // a whole drawing ends where it began: counted in coil steps, from each home corner
    Rig r;
    r.ctl.cfg.homeDirX = corner & 1 ? 1 : -1;
    r.ctl.cfg.homeDirY = corner & 2 ? 1 : -1;
    r.ctl.cfg.areaW = 101;
    r.ctl.cfg.areaH = 108;
    r.ctl.cfg.maxSpeed = 40;
    r.m.begin();
    r.g("G28");
    r.g("M17");
    long x0 = r.hal.rotor[0], y0 = r.hal.rotor[1];
    HttpRequest q;
    HttpResponse a;
    auto post = [&](const char *path, const std::string &body) {
      q.method = "POST"; q.path = path; q.body = body; q.requestedWith = "plotter";
      a = HttpResponse();
      r.ctl.handleHttp(q, a);
      CHECK(a.code == 200);
    };
    post("/api/job/begin", "corner");
    std::string body = "M5\nG90\n";
    for (int i = 0; i < 120; i++)
      body += "G0 X" + std::to_string(5 + i * 37 % 90) + " Y" + std::to_string(5 + i * 53 % 95) + "\nM3 S80\nG1 X" +
              std::to_string(5 + i * 61 % 90) + ".37 Y" + std::to_string(5 + i * 29 % 95) + ".81 F480\nM5\n";
    body += "G0 X50.5 Y20\n";
    body += std::string("G0 X") + (corner & 1 ? "101" : "0") + " Y" + (corner & 2 ? "108" : "0");   // as the app sends it: no newline after the last line
    post("/api/job/append", body);
    post("/api/job/start", "");
    r.run(2000000);
    CHECK(r.hal.rotor[0] == x0 && r.hal.rotor[1] == y0);
    CHECK(!r.hal.bad);
  }
  {  // status light: slow flash waiting, steady connected, fast flash talking, SOS for an alarm
    Rig r;
    typedef Controller C;
    auto lit = [&](uint32_t from, uint32_t span, bool linked, bool ap = false) { int n = 0; for (uint32_t t = from; t < from + span; t++) n += r.ctl.ledOn(t, linked, ap); return n; };
    auto flips = [&](uint32_t from, uint32_t span, bool linked) { int n = 0; for (uint32_t t = from + 1; t < from + span; t++) n += r.ctl.ledOn(t, linked) != r.ctl.ledOn(t - 1, linked); return n; };
    uint32_t t0 = r.hal.millis() + 100000;
    CHECK(r.ctl.ledMode(t0, false) == C::LED_WAITING);
    CHECK(lit(t0, 4000, false) == 2000 && flips(t0, 4000, false) <= 4);       // half the time on, changing slowly
    CHECK(r.ctl.ledMode(t0, true) == C::LED_CONNECTED);                       // a device joined the plotter's network
    CHECK(lit(t0, 4000, true) == 4000);
    // running its own network with nobody on it: CQ ( -.-. --.- ), "calling anyone"
    CHECK(r.ctl.ledMode(t0, false, true) == C::LED_CALLING);
    CHECK(r.ctl.ledMode(t0, true, true) == C::LED_CONNECTED);                 // someone joined: steady
    std::string cq;
    for (uint32_t t = 0; t < 34 * 110; t += 110) cq += r.ctl.ledOn(t + 55, false, true) ? '1' : '0';
    EQ(cq, "1110101110100011101110101110000000");                             // dah-di-dah-dit  dah-dah-di-dah
    HttpRequest q;
    q.method = "GET"; q.path = "/api/status"; q.host = "192.168.4.1";
    HttpResponse rs;
    r.ctl.handleHttp(q, rs);
    uint32_t n = r.hal.millis();
    CHECK(r.ctl.ledMode(n + 10, false) == C::LED_CONNECTED);                  // a page polling status: steady, not flashing
    CHECK(r.ctl.ledMode(n + 15000, false) == C::LED_CONNECTED);               // a background tab polls slowly: still there
    CHECK(r.ctl.ledMode(n + 19000, false, true) == C::LED_CONNECTED);         // same on its own network
    CHECK(r.ctl.ledMode(n + 21000, false) == C::LED_WAITING);                 // the page went away
    CHECK(r.ctl.ledMode(n + 21000, false, true) == C::LED_CALLING);           // ...and on its own network it calls CQ again
    q.path = "/api/settings";
    HttpResponse rs2;
    r.ctl.handleHttp(q, rs2);
    n = r.hal.millis();
    CHECK(r.ctl.ledMode(n + 10, false) == C::LED_TALKING);
    CHECK(flips(n, 340, false) >= 4);                                         // fast flash
    CHECK(r.ctl.ledMode(n + 400, false) == C::LED_CONNECTED);                 // then back to steady
    r.ctl.serialLine("M114");
    CHECK(r.ctl.ledMode(r.hal.millis() + 10, false) == C::LED_TALKING);       // USB commands count as talking
    r.ctl.cfg.endstops = 1;
    r.m.applySettings();
    r.hal.rotor[0] = 500;
    r.g("G28 X");                                                             // no switch found: alarm
    CHECK(r.ctl.ledMode(t0, true) == C::LED_PROBLEM);
    std::string morse;
    for (uint32_t t = 0; t < 34 * 90; t += 90) morse += r.ctl.ledOn(t + 45, true) ? '1' : '0';
    EQ(morse, "1010100011101110111000101010000000");                          // ... --- ... then a pause
    r.g("M999");
    CHECK(r.ctl.ledMode(t0, true) == C::LED_CONNECTED);                       // alarm cleared
    // the network code can take the light over: dark before a change of mode, SOS after a failed join
    r.ctl.forceLed(C::LED_DARK, 5000);
    CHECK(lit(5000, 3000, true) == 0 && lit(5000, 3000, false, true) == 0);   // stays off, whatever else is going on
    r.ctl.forceLed(C::LED_SOS, 777);
    std::string twice;
    for (uint32_t t = 0; t < 2 * C::SOS_MS; t += 90) twice += r.ctl.ledOn(777 + t + 45, false, true) ? '1' : '0';
    EQ(twice, "1010100011101110111000101010000000" "1010100011101110111000101010000000");   // starts on the first dot, twice through
    r.ctl.forceLed(C::LED_FAST, 0);                                           // joining the saved Wi-Fi: fast flash
    CHECK(flips(9000, 1000, false) >= 14 && lit(9000, 1200, false) == 600);
    r.ctl.forceLed(C::LED_AUTO, 0);
    CHECK(r.ctl.ledMode(t0, false, true) == C::LED_CALLING);                  // handed back
  }
  {  // requested address: defaults to .200, is a setting, and settings saved by the previous firmware survive
    Rig r;
    CHECK(r.ctl.cfg.ipLast == 200);
    {
      HttpRequest q;
      q.method = "GET"; q.path = "/api/settings"; q.host = "192.168.4.1";
      HttpResponse rs;
      r.ctl.handleHttp(q, rs);
      CHECK(contains(rs.body, "\"ipLast\":200"));
    }
    Settings old;
    settingsDefaults(old);
    old.version = 3;                       // as written by the firmware before this setting existed
    old.size = SETTINGS_SIZE_V4;           // (those versions were this long)
    old.ipLast = 0;                        // that byte was unused padding
    old.penDown = 77;
    old.homeDirY = 1;
    strcpy(old.ssid, "homewifi");
    TestHal h2;
    h2.saved = old;
    h2.haveSaved = true;
    Controller c2(h2);
    c2.begin();
    CHECK(c2.cfg.penDown == 77 && c2.cfg.homeDirY == 1 && std::string(c2.cfg.ssid) == "homewifi");   // nothing lost
    CHECK(c2.cfg.ipLast == 200 && c2.cfg.version == SETTINGS_VERSION);
    CHECK(c2.cfg.reverseY2 == 0);          // that byte was unused too
    CHECK(c2.cfg.backlashX == 0 && c2.cfg.backlashY == 0 && c2.cfg.size == sizeof(Settings));   // no backlash until it is measured
    old.version = 4;                       // and the same from the firmware just before backlash: 232 bytes, nothing lost
    old.ipLast = 150;
    h2.saved = old;
    Controller c4(h2);
    c4.begin();
    CHECK(c4.cfg.ipLast == 150 && c4.cfg.penDown == 77 && std::string(c4.cfg.ssid) == "homewifi" && c4.cfg.version == SETTINGS_VERSION && c4.cfg.backlashX == 0);
    CHECK(c4.cfg.btWifi == BTWIFI_PAUSE);
    {  // version 5 (240 bytes, before btWifi): nothing lost, Wi-Fi paused while Bluetooth is connected
      Settings v5 = old;
      v5.version = 5;
      v5.size = SETTINGS_SIZE_V5;
      v5.backlashX = 0.25f;
      v5.btWifi = 0xFF;                    // what the unwritten flash after it holds
      TestHal h5;
      h5.saved = v5;
      h5.haveSaved = true;
      Controller c5(h5);
      c5.begin();
      CHECK(c5.cfg.version == SETTINGS_VERSION && c5.cfg.size == sizeof(Settings) && c5.cfg.penDown == 77 && c5.cfg.backlashX == 0.25f && c5.cfg.ipLast == 150);
      CHECK(c5.cfg.btWifi == BTWIFI_PAUSE);
      HttpRequest q;
      q.method = "POST";
      q.path = "/api/settings";
      q.body = "btWifi=2";
      q.requestedWith = "plotter";
      HttpResponse rs;
      c5.handleHttp(q, rs);
      CHECK(rs.code == 200 && c5.cfg.btWifi == BTWIFI_OFF);
      q.body = "btWifi=3";
      c5.handleHttp(q, rs);
      CHECK(rs.code != 200 && c5.cfg.btWifi == BTWIFI_OFF);
    }
    old.version = 2;                       // anything older still falls back to the factory values
    h2.saved = old;
    Controller c3(h2);
    c3.begin();
    CHECK(c3.cfg.penDown != 77);
  }
  {  // what the page needs for its lights and its live pen
    Rig r;
    std::string st = r.status();
    CHECK(contains(st, "\"ph\":[") && contains(st, "\"motors\":") && contains(st, "\"led\":") && contains(st, "\"rel\":0"));
    r.g("G91");
    CHECK(contains(r.status(), "\"rel\":1"));
    r.g("G90");
    r.g("G0 X10 Y5");
    CHECK(contains(r.status(), "\"x\":10") && contains(r.status(), "\"motors\":1"));   // at rest: the exact place asked for
    int p0 = r.m.motion.phase(0);
    r.g("G91"); r.g("G0 X0.01"); r.g("G90");                                           // one half-step
    CHECK(r.m.motion.phase(0) != p0);
    r.ctl.forceLed(Controller::LED_SOS, 0);
    CHECK(contains(r.status(), "\"led\":6"));
    r.ctl.forceLed(Controller::LED_AUTO, 0);
    (void)r.ctl.ledOn(0, false, true);
    CHECK(contains(r.status(), "\"led\":4") || contains(r.status(), "\"led\":1") || contains(r.status(), "\"led\":2"));
  }
  {  // soft limits
    Rig r;
    r.g("M211 S1");
    EQ(r.g("G0 X81"), "ERR SOFT LIMIT");
    EQ(r.g("G0 X-1"), "ERR SOFT LIMIT");
    EQ(r.g("G0 X80 Y80"), "OK");
    r.g("M211 S0");
    EQ(r.g("G0 X-1"), "OK");
  }
}

static void testNumbers() {
  EQ(fmtNum(0), "0.00");
  EQ(fmtNum(12.345), "12.35");
  EQ(fmtNum(-0.004), "0.00");
  EQ(fmtNum(-3.14159, 3), "-3.142");
  EQ(fmtNum(99.999, 1), "100.0");
  EQ(fmtNum(80, 0), "80");
  EQ(fmtNum(0.05, 1), "0.1");
  EQ(fmtNum(1234567.891, 2), "1234567.89");
  EQ(fmtNum(7.005, 3), "7.005");
}

static void testSettings() {
  Rig r;
  EQ(r.g("M203 S6"), r.m.settingsReport());
  CHECK(near(r.ctl.cfg.maxSpeed, 6, 1e-6) && near(r.m.motion.maxSpeed, 600, 1e-6));
  CHECK(r.m.cfgDirty && contains(r.status(), "\"unsaved\":true"));      // changed by a command, not yet kept
  CHECK(starts(r.g("M500"), "OK SAVED"));
  CHECK(!r.m.cfgDirty && contains(r.status(), "\"unsaved\":false"));
  r.g("M203 S9");
  r.g("M501");
  CHECK(near(r.ctl.cfg.maxSpeed, 6, 1e-6));
  r.g("M502");
  CHECK(near(r.ctl.cfg.maxSpeed, 8, 1e-6));
  // no 40 mm/s ceiling: what is typed is what is used, and a fast move really is that fast
  r.g("M203 S120");
  r.g("M204 S5000");
  r.g("M205 S60");
  CHECK(near(r.ctl.cfg.maxSpeed, 120, 1e-6) && near(r.ctl.cfg.accel, 5000, 1e-3) && near(r.ctl.cfg.startSpeed, 60, 1e-6));
  CHECK(near(r.m.motion.maxSpeed, 12000, 1e-2));
  {
    r.g("G92 X0 Y0");
    uint32_t t0 = r.hal.micros();
    r.g("G0 X60");
    float s = (r.hal.micros() - t0) * 1e-6f;
    CHECK(s > 0.49f && s < 0.62f);                       // 60 mm at 120 mm/s is 0.5 s; it was 1.5 s at the old limit
  }
  auto fast = r.http("POST", "/api/settings", "maxSpeed=250\ndrawSpeed=90\naccel=3000\n");
  CHECK(contains(fast.body, "\"maxSpeed\":250.000") && contains(fast.body, "\"drawSpeed\":90.000") && !contains(fast.body, "rejected\":\"max"));
  r.g("M502");
  r.g("M500");
  r.g("M281 U50 D100");
  CHECK(r.hal.servoAngle == 50 && r.m.cfgDirty);
  // a pen-down angle set by a command is temporary until saved...
  { Controller again(r.hal); again.begin(); CHECK(near(again.cfg.penDown, 80, 1e-6)); }
  r.g("M500");
  { Controller again(r.hal); again.begin(); CHECK(near(again.cfg.penDown, 100, 1e-6) && near(again.cfg.penUp, 50, 1e-6)); }
  // ...and saving from the web page keeps it and clears the flag
  r.g("M281 D90");
  r.run();
  CHECK(r.http("POST", "/api/settings", "").code == 200 && !r.m.cfgDirty);
  { Controller again(r.hal); again.begin(); CHECK(near(again.cfg.penDown, 90, 1e-6)); }
  r.run();                                                              // the save nudges the pen: let it finish
  CHECK(r.http("POST", "/api/settings", "penDown=77").code == 200);
  { Controller again(r.hal); again.begin(); CHECK(near(again.cfg.penDown, 77, 1e-6)); }
  CHECK(!r.m.cfgDirty && r.g("M114") != "" && !r.m.cfgDirty);          // reading does not dirty it
  // settings survive a "power cycle"
  Rig p;
  p.g("M92 X101.5 Y99");
  p.g("M500");
  Controller again(p.hal);
  again.begin();
  again.backBegin();
  CHECK(near(again.cfg.stepsPerMmX, 101.5, 1e-6) && near(again.cfg.stepsPerMmY, 99, 1e-6));
}

static void testController() {
  Rig r;
  // immediate commands via HTTP
  auto res = r.http("POST", "/api/gcode", "G91\nG0 X5 Y2\nG90\n");
  CHECK(res.code == 200 && contains(res.body, "\"accepted\":3"));
  r.run();
  CHECK(r.hal.rotor[0] == 500 && r.hal.rotor[1] == 200);
  CHECK(contains(r.status(), "\"x\":5.00,\"y\":2.00"));
  // the log carries replies for the console
  r.http("POST", "/api/gcode", "M114\nBOGUS");
  r.run();
  auto log = r.http("GET", "/api/log?since=0").body;
  CHECK(contains(log, "\"line\":\"M114\",\"reply\":\"X:5.00 Y:2.00 PEN:UP\""));
  CHECK(contains(log, "\"reply\":\"ERR UNKNOWN CMD\""));
  auto seqPos = log.find("\"seq\":");
  uint32_t seq = (uint32_t)atoi(log.c_str() + seqPos + 6);
  CHECK(contains(r.http("GET", ("/api/log?since=" + std::to_string(seq)).c_str()).body, "\"entries\":[]"));

  // USB serial lines get replies in order
  r.ctl.serialLine("G0 X0 Y0");
  r.ctl.serialLine("M114");
  r.run();
  std::string a, b, c;
  CHECK(r.ctl.popSerialReply(a) && r.ctl.popSerialReply(b) && !r.ctl.popSerialReply(c));
  EQ(a, "OK");
  EQ(b, "X:0.00 Y:0.00 PEN:UP");

  // the HTTP API tunnelled over USB
  CHECK(starts(r.ctl.serialLine("@GET /api/status"), "@200 {\"state\":\"idle\""));
  EQ(r.ctl.serialLine("@POST /api/gcode G91\\nG0 X3\\nG90"), "@200 {\"accepted\":3,\"free\":29,\"logSeq\":" + std::to_string(seq + 2) + "}");
  r.run();
  CHECK(r.hal.rotor[0] == 300);
  r.ctl.serialLine("@POST /api/gcode G0 X0");
  r.run();
  CHECK(starts(r.ctl.serialLine("@GET /index.html"), "@404"));
  CHECK(starts(r.ctl.serialLine("@GET /api/log?since=999999"), "@200 {\"seq\""));

  // a stored job: upload, run, pause on M0, resume, finish
  CHECK(r.http("POST", "/api/job/begin", "square").code == 200);
  CHECK(r.http("POST", "/api/gcode", "G0 X1").code == 409);        // no jogging during upload
  r.http("POST", "/api/job/append", "G0 X10 Y10\nM3\nG1 X20 Y10 F480\nM0 Change to the red pen\nG1 X20 Y20\n");
  res = r.http("POST", "/api/job/append", "G1 X10 Y20\nG1 X10 Y10\nM5\nG0 X0 Y0\n");
  CHECK(contains(res.body, "\"lines\":9"));
  CHECK(r.http("POST", "/api/job/start").code == 200);
  CHECK(contains(r.status(), "\"state\":\"drawing\""));
  CHECK(r.http("POST", "/api/gcode", "G0 X50").code == 409);       // and none while drawing
  r.run();
  std::string st = r.status();
  CHECK(contains(st, "\"state\":\"paused\"") && contains(st, "\"pauseMessage\":\"Change to the red pen\""));
  CHECK(r.hal.rotor[0] == 2000 && r.hal.rotor[1] == 1000);
  CHECK(!r.m.penIsDown);                                           // pen lifted for the change
  // jogging is allowed while paused; resume goes back and puts the pen down again
  r.http("POST", "/api/gcode", "G0 X40 Y40");
  r.run();
  CHECK(r.hal.rotor[0] == 4000);
  CHECK(r.http("POST", "/api/resume").code == 200);
  r.run();
  st = r.status();
  CHECK(contains(st, "\"state\":\"idle\"") && contains(st, "\"done\":9") && contains(st, "\"errors\":0"));
  CHECK(r.hal.rotor[0] == 0 && r.hal.rotor[1] == 0 && !r.m.penIsDown);

  // stop in the middle of a move: position stays true, pen lifts, queue is dropped
  r.http("POST", "/api/job/begin", "long");
  r.http("POST", "/api/job/append", "M3\nG1 X60 Y0 F480\nG1 X60 Y60\nG1 X0 Y60\nM5\n");
  r.http("POST", "/api/job/start");
  for (int i = 0; i < 400; i++) { r.ctl.frontPoll(); r.ctl.backPoll(); if (r.m.penIsDown && r.ctl.machine.motion.energized) break; }
  // interrupt from "another core" part-way through the long line
  struct Stopper { Rig &r; long at; } stopper{r, 2500};
  // emulate: run the move in pieces by aborting via the flag when the rotor passes 25 mm
  // (the back loop is single-threaded here, so poke the flag from the HAL clock)
  struct HookHal { };
  // simplest: set the abort flag, then check behaviour on the next poll
  r.http("POST", "/api/stop");
  r.run();
  st = r.status();
  CHECK(contains(st, "\"state\":\"idle\"") && !r.m.penIsDown);
  CHECK(near(r.m.x * 100, (double)r.hal.rotor[0], 0.001) || r.hal.rotor[0] == 0);
  CHECK(r.http("POST", "/api/gcode", "G0 X1 Y1").code == 200);     // usable straight after
  r.run();
  CHECK(r.hal.rotor[0] == 100 && r.hal.rotor[1] == 100);

  // real-time speed override applies without queueing
  r.http("POST", "/api/gcode", "M220 S150");
  CHECK(contains(r.status(), "\"override\":150"));
  r.http("POST", "/api/gcode", "M220 S100");

  // a limit hit ends the job with a clear error
  Rig l;
  l.ctl.cfg.endstops = 1;
  l.m.applySettings();
  l.hal.rotor[0] = l.hal.rotor[1] = 1000;
  l.hal.switchAt[0] = l.hal.switchAt[1] = 0;
  l.g("G92 X10 Y10");
  l.http("POST", "/api/job/begin", "crash");
  l.http("POST", "/api/job/append", "M3\nG1 X-30 Y10 F480\nG1 X40 Y40\nG1 X50 Y50\nM5\n");
  l.http("POST", "/api/job/start");
  l.run();
  st = l.status();
  CHECK(contains(st, "\"state\":\"alarm\"") && contains(st, "limit switch X hit"));
  CHECK(l.hal.rotor[0] <= 0 && l.hal.rotor[0] > -5 && l.hal.rotor[1] == 1000);   // later lines never ran
}

static void testHttpSecurity() {
  Rig r;
  CHECK(r.http("POST", "/api/gcode", "G0 X5", false).code == 403);    // no X-Requested-With: cross-site form
  CHECK(r.hal.rotor[0] == 0);
  HttpRequest q;
  q.method = "POST";
  q.path = "/api/stop";
  q.requestedWith = "plotter";
  q.host = "192.168.4.1";
  q.origin = "http://evil.example";
  HttpResponse res;
  r.ctl.handleHttp(q, res);
  CHECK(res.code == 403);                                             // foreign Origin
  q.origin = "http://192.168.4.1";
  res = HttpResponse();
  r.ctl.handleHttp(q, res);
  CHECK(res.code == 200);
  q.method = "GET";
  q.path = "/api/status";
  q.origin = "";
  q.host = "evil.example";                                            // DNS rebinding
  res = HttpResponse();
  r.ctl.handleHttp(q, res);
  CHECK(res.code == 403);
  for (const char *h : {"penplotter.local", "192.168.1.77:80", "localhost:8176", ""}) {
    q.host = h;
    res = HttpResponse();
    r.ctl.handleHttp(q, res);
    CHECK(res.code == 200);
  }
  CHECK(r.http("DELETE", "/api/status").code == 405);
  CHECK(r.http("GET", "/api/nope").code == 404);
  CHECK(r.http("GET", "/../secret").code == 404);
  // no app files on the plotter yet: a page that says where to get them
  auto none = r.http("GET", "/");
  CHECK(none.code == 200 && none.data && !none.gzip && starts(none.contentType, "text/html") && strstr((const char *)none.data, "app's files are not on it"));
  CHECK(r.http("GET", "/app.js").code == 404);
  // install one (as an update would), then: from flash, gzip flag, etag, 304
  {
    std::string html = "<!DOCTYPE html><title>t</title>", fp = web::fingerprint((const uint8_t *)html.data(), html.size());
    CHECK(r.http("POST", "/api/web/begin", fp + " " + std::to_string(html.size()) + " 1 /index.html\n").code == 200);
    CHECK(r.http("POST", ("/api/web/put?f=" + fp + "&o=0").c_str(), b64(html)).code == 200);
    CHECK(r.http("POST", "/api/web/commit").code == 200);
  }
  auto page = r.http("GET", "/");
  CHECK(page.code == 200 && !page.file.empty() && page.gzip && starts(page.contentType, "text/html") && !page.etag.empty());
  q.host = "192.168.4.1";
  q.path = "/";
  q.ifNoneMatch = page.etag;
  res = HttpResponse();
  r.ctl.handleHttp(q, res);
  CHECK(res.code == 304 && res.data == nullptr && res.file.empty());
  bool csp = false;
  for (int i = 0; i < SECURITY_HEADER_COUNT; i++)
    if (!strcmp(SECURITY_HEADERS[i].name, "Content-Security-Policy"))
      csp = !strstr(SECURITY_HEADERS[i].value, "unsafe") && strstr(SECURITY_HEADERS[i].value, "frame-ancestors 'none'");
  CHECK(csp);

  // settings over HTTP: validated, saved, secrets never echoed
  r.run();
  auto s = r.http("POST", "/api/settings", "areaW=120\nareaH=90\npenDown=85\nmaxSpeed=9999\nbogus=1\nssid=HomeNet\npass=hunter2hunter2\n");
  CHECK(s.code == 200 && contains(s.body, "\"areaW\":120.000") && contains(s.body, "\"penDown\":85.000"));
  CHECK(contains(s.body, "\"maxSpeed\":8.000"));                      // out of range: unchanged
  CHECK(contains(s.body, "\"rejected\":\"maxSpeed bogus\""));
  CHECK(contains(s.body, "\"ssid\":\"HomeNet\"") && !contains(s.body, "hunter2") && contains(s.body, "\"restartNeeded\":true"));
  CHECK(!contains(r.http("GET", "/api/settings").body, "hunter2"));
  CHECK(r.hal.haveSaved && !strcmp(r.hal.saved.pass, "hunter2hunter2"));
  r.run();
  CHECK(r.ctl.cfg.apPass[0] == 0 && contains(r.http("GET", "/api/settings").body, "\"apOpen\":true"));       // the plotter's own network has no password to begin with
  CHECK(r.http("POST", "/api/settings", "apPass=short").code == 200 && r.ctl.cfg.apPass[0] == 0);                // too short for Wi-Fi: refused
  r.run();
  CHECK(contains(r.http("POST", "/api/settings", "apPass=longenough1").body, "\"apOpen\":false") && !strcmp(r.ctl.cfg.apPass, "longenough1") && !contains(r.http("GET", "/api/settings").body, "longenough1"));
  r.run();
  CHECK(contains(r.http("POST", "/api/settings", "apPass=none").body, "\"apOpen\":true") && r.ctl.cfg.apPass[0] == 0);      // "none" takes it off again
  CHECK(apPassword("penplotter").empty() && apPassword("") .empty() && apPassword("abcdefgh") == "abcdefgh");    // the password they all had counts as none
  r.run();
  CHECK(r.http("POST", "/api/settings/reset").code == 200 && near(r.ctl.cfg.areaW, 80, 1e-6) && !strcmp(r.ctl.cfg.ssid, "HomeNet"));
}

// numbered requests on the Bluetooth link, and the stop that acts before the main loop sees it
static void testLineTag() {
  std::string id, rest;
  CHECK(linetag::split("@#12 GET /api/status", id, rest) && id == "12" && rest == "@GET /api/status");
  CHECK(!linetag::split("@GET /api/status", id, rest) && id.empty() && rest == "@GET /api/status");
  CHECK(!linetag::split("@#x GET /", id, rest) && rest == "@#x GET /");
  CHECK(!linetag::split("@#12", id, rest) && rest == "@#12");
  CHECK(linetag::tag("12", "@200 {\"ok\":true}") == "@#12 200 {\"ok\":true}");
  CHECK(linetag::tag("", "@200 {}") == "@200 {}");
  CHECK(linetag::tag("7", "ERR x") == "ERR x");
  CHECK(linetag::isStop("@POST /api/stop") && linetag::isStop("@#41 POST /api/stop") && linetag::isStop("@POST /api/stop\r"));
  CHECK(linetag::isStop("@POST /api/gcode M112") && linetag::isStop("@#3 POST /api/gcode m112") && linetag::isStop("@POST /api/gcode M112\\nG0 X1"));
  CHECK(!linetag::isStop("@POST /api/stopx") && !linetag::isStop("@GET /api/stop") && !linetag::isStop("@POST /api/gcode M1120"));
  CHECK(!linetag::isStop("@POST /api/gcode G0 X1\\nM112") && !linetag::isStop("POST /api/stop") && !linetag::isStop("@#4POST /api/stop") && !linetag::isStop(""));
  CHECK(!linetag::isStop("@POST /api/job/append M112") && !linetag::isStop("@POST /api/pause"));
}

// The web app's files in flash, and updating them file by file (webstore.h)
static void testWebStore() {
  // SHA-256 against the standard's own examples
  CHECK(web::fingerprint((const uint8_t *)"abc", 3) == "ba7816bf8f01cfea");
  CHECK(web::fingerprint((const uint8_t *)"", 0) == "e3b0c44298fc1c14");
  std::string longer(1000, 'a');
  { web::Sha256 h; h.add((const uint8_t *)longer.data(), 1000); uint8_t d[32]; h.finish(d); CHECK(d[0] == 0x41 && d[1] == 0xed && d[31] == 0xa3); }      // 1000 x 'a'
  std::string out;
  CHECK(web::base64Decode(b64("hello, plotter!"), out) && out == "hello, plotter!");
  CHECK(web::base64Decode(b64(std::string("\0\xff\x10", 3)), out) && out == std::string("\0\xff\x10", 3));
  CHECK(!web::base64Decode("ab$c", out));
  std::vector<web::File> v;
  CHECK(!web::parseIndex("nothex0000000000 3 1 /a.js\n", v));
  CHECK(!web::parseIndex("0123456789abcdef 3 1 /../x\n", v));
  CHECK(web::parseIndex("0123456789abcdef 3 1 /a.js\n\n", v) && v.size() == 1 && v[0].gz && v[0].size == 3);

  Rig r;
  auto file = [](const std::string &data) { return std::make_pair(web::fingerprint((const uint8_t *)data.data(), data.size()), data); };
  auto line = [](const std::pair<std::string, std::string> &f, const char *path) { return f.first + " " + std::to_string(f.second.size()) + " 1 " + path + "\n"; };
  std::string big(7000, 'x');
  for (size_t i = 0; i < big.size(); i++) big[i] = (char)(i * 7 % 251);
  auto idx = file("<!DOCTYPE html>one"), js = file(big), css = file("body{}");
  // the list must be readable and have the page
  CHECK(r.http("POST", "/api/web/begin", "rubbish").code == 400);
  CHECK(r.http("POST", "/api/web/begin", line(css, "/app.css")).code == 400);
  auto b = r.http("POST", "/api/web/begin", line(idx, "/index.html") + line(js, "/app.h-1.js") + line(css, "/app.css") + line(css, "/copy.css"));
  CHECK(b.code == 200 && b.body.find(idx.first) != std::string::npos && b.body.find(js.first) != std::string::npos);
  CHECK(b.body.find(css.first) == b.body.rfind(css.first));      // the same bytes under two names: asked for once
  // pieces in order, each checked; a file not in the update is refused
  CHECK(r.http("POST", "/api/web/put?f=0123456789abcdef&o=0", b64("x")).code == 409);
  CHECK(r.http("POST", ("/api/web/put?f=" + js.first + "&o=0").c_str(), b64(big.substr(0, 3000))).code == 200);
  CHECK(r.http("POST", ("/api/web/put?f=" + js.first + "&o=6000").c_str(), b64(big.substr(6000))).code == 409);      // a gap
  CHECK(r.http("POST", ("/api/web/put?f=" + js.first + "&o=3000").c_str(), b64(big.substr(3000, 3000))).code == 200);
  // not switched over until everything is there; the old (no app) page still served meanwhile
  CHECK(r.http("POST", "/api/web/commit").code == 409);
  CHECK(r.http("GET", "/").data != nullptr);
  CHECK(r.http("POST", ("/api/web/put?f=" + js.first + "&o=6000").c_str(), b64(big.substr(6000))).body.find("\"done\":true") != std::string::npos);
  // a damaged file is thrown away and must be sent again
  std::string bad = idx.second; bad[3] ^= 1;
  CHECK(r.http("POST", ("/api/web/put?f=" + idx.first + "&o=0").c_str(), b64(bad)).code == 422);
  CHECK(r.hal.fileSize(("/www/f/" + idx.first + ".part").c_str()) < 0 && r.hal.fileSize(("/www/f/" + idx.first).c_str()) < 0);
  CHECK(r.http("POST", ("/api/web/put?f=" + idx.first + "&o=0").c_str(), b64(idx.second)).code == 200);
  CHECK(r.http("POST", ("/api/web/put?f=" + css.first + "&o=0").c_str(), b64(css.second)).code == 200);
  auto c = r.http("POST", "/api/web/commit");
  CHECK(c.code == 200 && c.body.find("\"files\":4") != std::string::npos);
  auto pg = r.http("GET", "/app.h-1.js");
  CHECK(pg.code == 200 && pg.file == "/www/f/" + js.first && pg.len == big.size() && starts(pg.contentType, "text/javascript") && pg.cacheControl.find("immutable") != std::string::npos);
  CHECK(r.http("GET", "/copy.css").file == r.http("GET", "/app.css").file);
  auto list = r.http("GET", "/api/web");
  CHECK(list.code == 200 && list.body.find("[\"/app.css\",\"" + css.first + "\",6]") != std::string::npos && list.body.find("\"free\":") != std::string::npos);
  // the next update sends only what changed, and afterwards what nothing uses is gone
  auto js2 = file("console.log(2)");
  b = r.http("POST", "/api/web/begin", line(idx, "/index.html") + line(js2, "/app.h-2.js") + line(css, "/app.css"));
  CHECK(b.code == 200 && b.body.find(js2.first) != std::string::npos && b.body.find(idx.first) == std::string::npos && b.body.find(css.first) == std::string::npos);
  CHECK(r.http("POST", ("/api/web/put?f=" + js2.first + "&o=0").c_str(), b64(js2.second)).code == 200);
  c = r.http("POST", "/api/web/commit");
  CHECK(c.code == 200 && c.body.find("\"removed\":1") != std::string::npos);
  CHECK(r.hal.fileSize(("/www/f/" + js.first).c_str()) < 0 && r.http("GET", "/app.h-1.js").code == 404 && r.http("GET", "/app.h-2.js").code == 200);
  // after a restart it serves the same, and an unfinished update is picked up where it was
  b = r.http("POST", "/api/web/begin", line(idx, "/index.html") + line(js, "/app.h-1.js"));
  r.ctl.begin();
  CHECK(r.http("GET", "/app.h-2.js").code == 200);
  CHECK(r.http("POST", ("/api/web/put?f=" + js.first + "&o=0").c_str(), b64(big)).code == 200);
  CHECK(r.http("POST", "/api/web/commit").code == 200 && r.http("GET", "/app.h-1.js").code == 200);
  // not enough room: refused before anything is written
  r.hal.fsSize = r.hal.fsTotal() - r.hal.fsFree() + 70000;
  std::string huge(20000, 'h');
  auto hf = file(huge);
  CHECK(r.http("POST", "/api/web/begin", line(idx, "/index.html") + line(hf, "/big.bin")).code == 507);
  r.hal.fsSize = 3u << 20;
  // not while drawing
  r.http("POST", "/api/job/begin", "x");
  r.http("POST", "/api/job/append", "G1 X1");
  r.http("POST", "/api/job/start");
  CHECK(r.http("POST", "/api/web/begin", line(idx, "/index.html")).code == 409);
  r.http("POST", "/api/stop");
  r.run();
  // and only with the custom header (no cross-site writes)
  CHECK(r.http("POST", "/api/web/commit", "", false).code == 403);

  // the firmware, over the air: which one it is, then the gzipped image in checked pieces, then install at a restart
  auto info = r.http("GET", "/api/fw");
  CHECK(info.code == 200 && info.body.find("\"id\":\"" FW_ID "\"") != std::string::npos && info.body.find("\"up\":") != std::string::npos);
  std::string img(5000, 0);
  for (size_t i = 0; i < img.size(); i++) img[i] = (char)(i * 13 % 256);
  std::string ifp = web::fingerprint((const uint8_t *)img.data(), img.size());
  CHECK(r.http("POST", "/api/fw/put?o=0", b64(img)).code == 409);                  // nothing begun
  CHECK(r.http("POST", "/api/fw/begin", "nonsense").code == 400);
  CHECK(r.http("POST", "/api/fw/begin", ifp + " 5000").code == 200);
  CHECK(r.http("POST", "/api/fw/install").code == 409);                            // not all here
  CHECK(r.http("POST", "/api/fw/put?o=0", b64(img.substr(0, 3000))).code == 200);
  CHECK(r.http("POST", "/api/fw/put?o=3000", b64(img.substr(3000))).body.find("\"done\":true") != std::string::npos);
  CHECK(r.hal.fileSize("/fw.gz") == 5000 && r.hal.fileSize("/fw.gz.part") < 0);
  r.ctl.restartAtMs = 0;
  auto ins = r.http("POST", "/api/fw/install");
  CHECK(ins.code == 200 && r.hal.installed == "/fw.gz" && r.ctl.restartAtMs != 0);
  // a damaged image is refused and never installed
  r.hal.installed.clear();
  CHECK(r.http("POST", "/api/fw/begin", ifp + " 5000").code == 200);
  std::string dam = img; dam[100] ^= 4;
  CHECK(r.http("POST", "/api/fw/put?o=0", b64(dam)).code == 422 && r.hal.fileSize("/fw.gz") < 0);
  CHECK(r.http("POST", "/api/fw/install").code == 409 && r.hal.installed.empty());
  CHECK(r.http("POST", "/api/fw/begin", ifp + " 5000", false).code == 403);
}

// a release's description (release.h): its firmware line, then what it is for. Later lines replace earlier ones with the same key.
static std::string relText(const std::string &first, const std::string &extra = "") {
  return first + "\nboard rpipico2w\nlayout 1\napi 1\nappneeds 1\nworks 1 | the machine as built\nmanual - | other screws: set steps per mm\nno - | step/dir drivers\n" + extra;
}

static void testRelease() {
  Release r;
  CHECK(!parseRelease("", r) && !parseRelease("nonsense", r));
  CHECK(parseRelease(relText("0123456789abcdef 5000 abc", "manual 2, 3 | change the pins\nno 4 | belt drive\n# a comment\n"), r));
  CHECK(r.fp == "0123456789abcdef" && r.size == 5000 && r.id == "abc" && r.board == "rpipico2w" && r.layout == 1 && r.api == 1 && r.appNeeds == 1);
  CHECK(r.works.revs.size() == 1 && r.works.revs[0] == 1 && r.manual.revs.size() == 2 && r.manual.revs[1] == 3 && r.manual.note == "change the pins");
  std::string why;
  CHECK(releaseFit(r, "rpipico2w", 1, 1, why) == FIT_AUTO && why == "the machine as built");
  CHECK(releaseFit(r, "rpipico2w", 1, 3, why) == FIT_MANUAL && why == "change the pins");
  CHECK(releaseFit(r, "rpipico2w", 1, 4, why) == FIT_NO && why == "belt drive");
  CHECK(releaseFit(r, "rpipico2w", 1, 9, why) == FIT_NO && contains(why, "does not list hardware revision 9"));   // not named: not installed
  CHECK(releaseFit(r, "picow", 1, 1, why) == FIT_BOARD && contains(why, "for rpipico2w"));
  CHECK(releaseFit(r, "rpipico2w", 2, 1, why) == FIT_LAYOUT && contains(why, "USB cable"));
  // a description with nothing but the firmware line (as the first releases had) is for nobody
  CHECK(parseRelease("0123456789abcdef 5000 abc\n", r) && releaseFit(r, "rpipico2w", 1, 1, why) == FIT_BOARD);
  // "no" wins over "works" when a revision is in both
  CHECK(parseRelease(relText("0123456789abcdef 5000 abc", "no 1 | withdrawn\n"), r) && releaseFit(r, "rpipico2w", 1, 1, why) == FIT_NO);
}

// The plotter looking for updates by itself (autoupdate.h)
static void testAutoUpdate() {
  const std::string B = UPDATE_BASE;
  Rig r;
  auto fpOf = [](const std::string &d) { return web::fingerprint((const uint8_t *)d.data(), d.size()); };
  // a release: its files on the "site", and its index
  auto publish = [&](const std::vector<std::pair<std::string, std::string>> &files) {
    std::string idx;
    for (auto &f : files) {
      std::string fp = fpOf(f.second);
      r.hal.net[B + "www/f/" + fp] = f.second;
      idx += fp + " " + std::to_string(f.second.size()) + " 0 " + f.first + "\n";
    }
    r.hal.net[B + "www/index.txt"] = idx;
  };
  auto page = [&](const char *path) { auto x = r.http("GET", path); return x.code == 200 ? r.hal.fs[x.file] : std::string("(" + std::to_string(x.code) + ")"); };
  auto upd = [&]() { return r.ctl.upd.json(r.hal.millis(), r.ctl.cfg.autoUpdate != 0); };
  auto wait = [&](uint32_t ms) { r.hal.us += (uint64_t)ms * 1000; r.ctl.backPoll(); r.ctl.frontPoll(); };
  // pump the main loop until the updater has settled (state idle or waiting with a firmware)
  auto settle = [&]() {
    for (int i = 0; i < 200000; i++) {
      r.hal.us += 5000;
      r.ctl.backPoll();
      r.ctl.frontPoll();
      std::string j = upd();
      if (contains(j, "\"state\":\"idle\"") || contains(j, "\"state\":\"firmware waiting\"")) return;
    }
    printf("FAIL: the updater never settled\n");
    fails++;
  };
  std::string big(9000, 0);
  for (size_t i = 0; i < big.size(); i++) big[i] = (char)(i * 7 % 251);
  publish({{"/index.html", "<p>v1</p>"}, {"/app.h-1.js", "one"}, {"/big.bin", big}});
  // the firmware on the site is this one
  r.hal.net[B + "fw/index.txt"] = relText("0123456789abcdef 5000 " FW_ID);

  // off by default, and nothing happens off
  CHECK(r.ctl.cfg.autoUpdate == 0);
  r.hal.isOnline = true;
  wait(1000);
  wait(7 * 3600 * 1000);
  CHECK(r.hal.opened.empty());
  CHECK(contains(upd(), "\"on\":false") && contains(upd(), "\"online\":true"));

  // switched on: the first look a few minutes after joining the Wi-Fi (here: the plotter is already online, so the next quiet moment)
  CHECK(r.http("POST", "/api/settings", "autoUpdate=1").code == 200 && r.ctl.cfg.autoUpdate == 1);
  wait(AutoUpdate::QUIET_MS - 5000);
  CHECK(r.hal.opened.empty());                                                    // asked something a moment ago: in use
  wait(10000);
  settle();
  EQ(page("/"), "<p>v1</p>");
  CHECK(r.hal.opened.size() == 5);                                                  // the index, three files, the firmware list
  CHECK(contains(upd(), "app updated (3 files), firmware up to date"));
  CHECK(contains(upd(), "\"next\":300") || contains(upd(), "\"next\":299"));      // every 5 minutes

  // two releases come out while it is not looking: it goes straight to the newest, fetching only what changed since what it has
  publish({{"/index.html", "<p>v2</p>"}, {"/app.h-2.js", "two"}, {"/big.bin", big}});
  publish({{"/index.html", "<p>v3</p>"}, {"/app.h-3.js", "three"}, {"/big.bin", big}});
  r.hal.opened.clear();
  wait(AutoUpdate::EVERY_MS / 2);
  CHECK(r.hal.opened.empty());                                                    // not before it is due
  wait(AutoUpdate::EVERY_MS / 2 + 1000);
  settle();
  EQ(page("/"), "<p>v3</p>");
  EQ(page("/app.h-3.js"), "three");
  CHECK(r.http("GET", "/app.h-2.js").code == 404 && r.http("GET", "/app.h-1.js").code == 404);
  CHECK(r.hal.opened.size() == 4);                                                  // index, index.html, app.h-3.js, firmware list: not big.bin, nothing from v2
  CHECK(!r.hal.fs.count("/www/f/" + fpOf("two")));
  // nothing new: nothing fetched beyond the two lists, nothing written
  r.hal.opened.clear();
  auto before = r.hal.fs;
  wait(AutoUpdate::EVERY_MS + 1000);
  settle();
  CHECK(r.hal.opened.size() == 2 && r.hal.fs == before);

  // in use: someone asks something every minute, so it never starts
  std::string big2(20000, 0);
  for (size_t i = 0; i < big2.size(); i++) big2[i] = (char)(i * 11 % 241);
  publish({{"/index.html", "<p>v4</p>"}, {"/app.h-4.js", "four"}, {"/big.bin", big}, {"/big2.bin", big2}});
  r.hal.opened.clear();
  for (int i = 0; i < 400; i++) { r.http("GET", "/api/status"); wait(60000); }      // well past when it was due
  CHECK(r.hal.opened.empty());
  // nor while drawing, however quiet
  r.http("POST", "/api/job/begin", "x");
  r.http("POST", "/api/job/append", "G1 X1");
  r.http("POST", "/api/job/start");
  r.hal.us += (uint64_t)AutoUpdate::QUIET_MS * 2000;
  r.ctl.frontPoll();
  CHECK(r.hal.opened.empty());
  r.http("POST", "/api/stop");
  r.run();
  // and someone arriving part way through stops it; the old app stays whole, and it tries again later
  r.hal.piece = 100;
  wait(AutoUpdate::QUIET_MS + 1000);
  for (int i = 0; i < 40; i++) wait(5);
  CHECK(contains(upd(), "\"busy\":true"));
  CHECK(r.http("POST", "/api/web/begin", "x").code == 409);                         // the app's own update waits for it
  wait(5);
  CHECK(contains(upd(), "in use") && contains(upd(), "\"busy\":false"));
  EQ(page("/"), "<p>v3</p>");
  r.hal.piece = 700;
  wait(AutoUpdate::RETRY_MS + 1000);
  settle();
  EQ(page("/"), "<p>v4</p>");

  // a file that arrives damaged is not used
  publish({{"/index.html", "<p>v5</p>"}, {"/app.h-5.js", "five"}, {"/big.bin", big}});
  r.hal.net[B + "www/f/" + fpOf("five")] = "fivf";
  wait(AutoUpdate::EVERY_MS + 1000);
  settle();
  CHECK(contains(upd(), "damaged"));
  EQ(page("/"), "<p>v4</p>");
  CHECK(!r.hal.fs.count("/www/f/" + fpOf("five") + ".part"));
  r.hal.net[B + "www/f/" + fpOf("five")] = "five";
  wait(AutoUpdate::RETRY_MS + 1000);
  settle();
  EQ(page("/"), "<p>v5</p>");

  // a new firmware: fetched whole, checked, then installed only once nobody has used the plotter for ten minutes
  std::string img(6000, 0);
  for (size_t i = 0; i < img.size(); i++) img[i] = (char)(i * 31 % 253);
  // first one that is not for this plotter in each of the ways a release can say so: reported, never fetched or installed
  auto notFor = [&](const std::string &extra, const char *says) {
    r.hal.net[B + "fw/index.txt"] = relText(fpOf(img) + " 6000 newfirmware123", extra);
    r.hal.net[B + "fw/firmware.gz"] = img;
    r.hal.opened.clear();
    wait(AutoUpdate::EVERY_MS + 1000);
    settle();
    bool fetched = false;
    for (auto &o : r.hal.opened) fetched |= contains(o, "firmware.gz");
    CHECK(!fetched && r.hal.installed.empty() && !r.hal.fs.count("/fw.gz"));
    if (!contains(upd(), says)) printf("  (%s) %s\n", says, upd().c_str());
    CHECK(contains(upd(), says));
  };
  notFor("works - | nothing\nmanual 1 | set Steps per mm to 80 for the belt kit\n", "needs setting up by hand on this plotter, so it was not installed: set Steps per mm to 80");
  CHECK(contains(upd(), "\"fit\":\"manual\""));
  notFor("works 2 | rev 2\nno 1 | the old motors are not driven by it\n", "not for this plotter: the old motors are not driven by it");
  notFor("works 2 | rev 2 only\n", "does not list hardware revision 1");
  notFor("board picow\n", "it is for picow, not this plotter's rpipico2w");
  notFor("layout 2\n", "flash it with the USB cable");
  // a release whose app needs a newer firmware than this: the app is left alone (and its firmware still comes if it is for this plotter)
  publish({{"/index.html", "<p>v6 needs api 2</p>"}, {"/app.h-6.js", "six"}, {"/big.bin", big}});
  notFor("appneeds 2\nlayout 2\n", "app left as it is (the new one needs a newer firmware)");
  EQ(page("/"), "<p>v5</p>");
  publish({{"/index.html", "<p>v5</p>"}, {"/app.h-5.js", "five"}, {"/big.bin", big}});
  // the hardware revision is a setting: a plotter set to 2 takes a release for 2 only
  CHECK(contains(r.http("POST", "/api/settings", "hwRev=0").body, "\"rejected\":\"hwRev\"") && r.ctl.cfg.hwRev == 1);
  r.run();
  CHECK(r.http("POST", "/api/settings", "hwRev=2").code == 200 && r.ctl.cfg.hwRev == 2);
  r.run();
  CHECK(contains(r.http("GET", "/api/fw").body, "\"board\":\"rpipico2w\",\"layout\":1,\"api\":1,\"hw\":2"));
  notFor("", "does not list hardware revision 2");
  r.run();
  CHECK(r.http("POST", "/api/settings", "hwRev=1").code == 200);
  r.run();
  r.hal.net[B + "fw/index.txt"] = relText(fpOf(img) + " 6000 newfirmware123");
  r.hal.net[B + "fw/firmware.gz"] = img;
  r.ctl.restartAtMs = 0;
  wait(AutoUpdate::EVERY_MS + 1000);
  settle();
  CHECK(contains(upd(), "firmware waiting") && contains(upd(), "\"waiting\":\"newfirmw\""));
  CHECK(r.hal.fs["/fw.gz"] == img && r.hal.installed.empty());
  r.http("GET", "/api/status");
  wait(AutoUpdate::INSTALL_QUIET_MS / 2);
  r.http("GET", "/api/status");
  wait(AutoUpdate::INSTALL_QUIET_MS / 2 + 1000);
  CHECK(r.hal.installed.empty() && r.ctl.restartAtMs == 0);                          // someone came by: the clock starts again
  wait(AutoUpdate::INSTALL_QUIET_MS / 2);
  CHECK(r.hal.installed == "/fw.gz" && r.ctl.restartAtMs != 0);
  CHECK(r.hal.fs["/upd.txt"] == "newfirmware123\n");
  // it restarts, but the new firmware did not take (it is still this one): it says so and does not fetch it again and again
  Controller again(r.hal);
  again.begin();
  again.backBegin();
  r.hal.opened.clear();
  for (int i = 0; i < 60000; i++) { r.hal.us += 5000; again.backPoll(); again.frontPoll(); }
  std::string aj = again.upd.json(r.hal.millis(), true);
  CHECK(contains(aj, "did not install: it needs the USB cable"));
  CHECK(r.hal.opened.size() == 2);                                                  // the two lists, not the firmware
  // a damaged firmware is never installed
  {
    Rig q;
    q.hal.isOnline = true;
    q.hal.net = r.hal.net;
    q.hal.net[B + "fw/firmware.gz"] = img.substr(0, 5999) + "x";
    q.http("POST", "/api/settings", "autoUpdate=1");
    for (int i = 0; i < 60000; i++) { q.hal.us += 5000; q.ctl.backPoll(); q.ctl.frontPoll(); }
    std::string qj = q.ctl.upd.json(q.hal.millis(), true);
    CHECK(contains(qj, "damaged") && q.hal.installed.empty() && !q.hal.fs.count("/fw.gz") && !q.hal.fs.count("/fw.gz.part"));
    CHECK(q.hal.fs.count("/www/index.txt"));                                        // the app came all the same
  }

  // "Check now": once, with the setting off and someone right there
  {
    Rig q;
    q.hal.net = r.hal.net;
    q.hal.net[B + "fw/index.txt"] = relText("0123456789abcdef 5000 " FW_ID);
    CHECK(q.http("POST", "/api/update/check").code == 200);
    q.ctl.frontPoll();
    CHECK(contains(q.ctl.upd.json(q.hal.millis(), false), "home Wi-Fi"));         // not online: says what it needs
    q.hal.isOnline = true;
    CHECK(q.http("POST", "/api/update/check").code == 200);
    for (int i = 0; i < 20000; i++) { q.hal.us += 5000; q.ctl.backPoll(); q.ctl.frontPoll(); if (i % 100 == 0) q.http("GET", "/api/status"); }
    CHECK(contains(q.ctl.upd.json(q.hal.millis(), false), "firmware up to date"));
    EQ(q.hal.fs.count("/www/index.txt") ? "yes" : "no", "yes");
    CHECK(q.http("POST", "/api/update/check", "", false).code == 403);
    CHECK(q.http("GET", "/api/update").body.find("\"on\":false") != std::string::npos);
  }

  // settings saved by version 6 (no autoUpdate; the byte was padding): kept, and updates start off
  {
    Settings v6;
    settingsDefaults(v6);
    v6.magic = SETTINGS_MAGIC;
    v6.version = 6;
    v6.size = SETTINGS_SIZE_V6;
    v6.penDown = 71;
    v6.autoUpdate = 0xA5;
    v6.hwRev = 0;
    TestHal h;
    h.saved = v6;
    h.haveSaved = true;
    Controller c(h);
    c.begin();
    CHECK(c.cfg.version == SETTINGS_VERSION && c.cfg.penDown == 71 && c.cfg.autoUpdate == 0 && c.cfg.hwRev == 1);
    CHECK(c.cfg.size == sizeof(Settings) && c.cfg.cloudLog == 1 && c.cfg.logDetail == DEFAULT_LOG_DETAIL);
  }
  // settings saved by version 8 (244 bytes; what follows is whatever the flash held): kept, logDetail at its default
  {
    Settings v8;
    settingsDefaults(v8);
    v8.version = 8;
    v8.size = SETTINGS_SIZE_V6;
    v8.penDown = 72;
    v8.autoUpdate = 1;
    v8.hwRev = 3;
    v8.cloudLog = 0;
    v8.logDetail = 0xFF;
    v8.wiring = 0xFF;
    memset(v8.spare, 0xFF, sizeof(v8.spare));
    TestHal h;
    h.saved = v8;
    h.haveSaved = true;
    Controller c(h);
    c.begin();
    CHECK(c.cfg.version == 9 && c.cfg.size == SETTINGS_SIZE_V9 && c.cfg.penDown == 72 && c.cfg.autoUpdate == 1 && c.cfg.hwRev == 3 && c.cfg.cloudLog == 0);
    CHECK(c.cfg.logDetail == DEFAULT_LOG_DETAIL && c.cfg.wiring == WIRING_FLAT && c.cfg.penLoad == DEFAULT_PEN_LOAD && c.cfg.spare[0] == 0);
  }
  // which pins the driver boards are on: a new plotter is wired upright; one whose settings were saved before the choice
  // existed (the byte was a spare, 0) stays on the earlier wiring; it is a setting like any other
  {
    Settings d;
    settingsDefaults(d);
    CHECK(d.wiring == WIRING_UPRIGHT && settingsValid(d));
    Settings old = d;
    old.wiring = 0;
    old.penDown = 73;
    TestHal h;
    h.saved = old;
    h.haveSaved = true;
    Controller c(h);
    c.begin();
    CHECK(c.cfg.penDown == 73 && c.cfg.wiring == WIRING_FLAT);
    d.wiring = 2;
    CHECK(!settingsValid(d));
    Rig r;
    CHECK(r.ctl.cfg.wiring == WIRING_UPRIGHT && contains(r.http("GET", "/api/settings").body, "\"wiring\":1"));
    CHECK(r.http("POST", "/api/settings", "wiring=0").code == 200 && r.ctl.cfg.wiring == WIRING_FLAT);
    r.run();
    CHECK(contains(r.http("POST", "/api/settings", "wiring=2").body, "\"rejected\":\"wiring\"") && r.ctl.cfg.wiring == WIRING_FLAT);
  }
  // pen load: an angle a few degrees short of pen down, for clamping a pen that rests on a card. Stored as the number of degrees, in what was a spare byte
  {
    Settings d;
    settingsDefaults(d);
    CHECK(d.penLoad == DEFAULT_PEN_LOAD && settingsValid(d));
    Settings old = d;
    old.penLoad = 0;                 // as saved before the setting existed
    TestHal h;
    h.saved = old;
    h.haveSaved = true;
    Controller c(h);
    c.begin();
    CHECK(c.cfg.penLoad == DEFAULT_PEN_LOAD);
    d.penLoad = PEN_LOAD_MAX + 1;
    CHECK(!settingsValid(d));
    Rig r;
    r.g("M281 U60 D80");
    EQ(r.g("M282"), "OK PEN LOAD 74");                      // 6 short of 80, toward 60
    CHECK(!r.ctl.machine.penIsDown && r.ctl.machine.penAngle == 74);
    EQ(r.g("M3"), "OK PEN DOWN");
    CHECK(r.ctl.machine.penAngle == 80);
    r.g("M281 L10");
    CHECK(r.ctl.cfg.penLoad == 10 && r.ctl.machine.penLoadAngle() == 70);
    r.g("M281 U100 D80");                                   // a servo that turns the other way: load is on the pen-up side still
    CHECK(r.ctl.machine.penLoadAngle() == 90);
    r.g("M281 U84 D80 L30");                                // never past pen up
    CHECK(r.ctl.machine.penLoadAngle() == 84);
    CHECK(contains(r.g("M503"), "PENLOAD:30"));
    r.run();
    CHECK(r.http("POST", "/api/settings", "penLoad=12").code == 200 && r.ctl.cfg.penLoad == 12 && contains(r.http("GET", "/api/settings").body, "\"penLoad\":12"));
    r.run();
    CHECK(contains(r.http("POST", "/api/settings", "penLoad=0").body, "\"rejected\":\"penLoad\"") && r.ctl.cfg.penLoad == 12);
  }
}

// The plotter's own log (devlog.h, GET /api/devlog)
static void testDevLog() {
  Rig r;
  std::string j = r.http("GET", "/api/devlog").body;
  CHECK(contains(j, "started: firmware " FW_ID) && contains(j, "hardware revision 1"));
  // a command: where it came from, its answer, how long it waited and ran
  r.http("POST", "/api/gcode", "G91\nG0 Y-5\nG90");
  r.run();
  j = r.http("GET", "/api/devlog").body;
  CHECK(contains(j, "app G0 Y-5 -> ok (waited ") || contains(j, "app G0 Y-5 -> OK (waited "));
  CHECK(contains(j, ", ran "));
  // the short log (logDetail 0): commands only when they fail; the default is DEFAULT_LOG_DETAIL
  CHECK(r.ctl.cfg.logDetail == DEFAULT_LOG_DETAIL);
  CHECK(r.http("POST", "/api/settings", "logDetail=0").code == 200);
  r.run();
  r.http("POST", "/api/gcode", "G91\nG0 Y-3\nG90");
  r.http("POST", "/api/gcode", "G77");
  r.run();
  j = r.http("GET", "/api/devlog").body;
  CHECK(!contains(j, "app G0 Y-3"));
  CHECK(contains(j, "app G77 -> ERR"));
  CHECK(contains(j, "settings saved: logDetail"));
  CHECK(r.http("POST", "/api/settings", "logDetail=1").code == 200);
  r.run();
  r.http("POST", "/api/gcode", "G91\nG0 Y3\nG90");
  r.run();
  CHECK(contains(r.http("GET", "/api/devlog").body, "app G0 Y3 -> "));
  CHECK(contains(r.http("POST", "/api/settings", "logDetail=2").body, "\"rejected\":\"logDetail\"") && r.ctl.cfg.logDetail == 1);
  r.run();
  // only what is new after since
  uint32_t seq = r.ctl.dlog.seq();
  r.http("POST", "/api/settings", "penUp=55&pass=hunter2secret&ssid=home");
  r.run();
  std::string tail = r.http("GET", ("/api/devlog?since=" + std::to_string(seq)).c_str()).body;
  CHECK(contains(tail, "settings saved: penUp pass ssid") && !contains(tail, "started:"));
  CHECK(!contains(r.http("GET", "/api/devlog").body, "hunter2secret"));          // names only, never a password
  // refused requests, stop, alarms
  r.http("POST", "/api/resume");
  CHECK(contains(r.http("GET", "/api/devlog").body, "refused POST /api/resume: 409"));
  // a drawing is summed up, not logged line by line
  r.http("POST", "/api/job/begin", "squares");
  std::string job;
  for (int i = 0; i < 30; i++) job += "G1 X" + std::to_string(i % 5) + "\n";
  r.http("POST", "/api/job/append", job);
  r.http("POST", "/api/job/start");
  r.run();
  j = r.http("GET", "/api/devlog").body;
  CHECK(contains(j, "drawing \\\"squares\\\" started: 30 lines") && contains(j, "drawing ended after ") && contains(j, "30 of 30 lines done, 0 errors"));
  CHECK(!contains(j, "drawing G1 X3"));
  // only the last 200 lines are kept, numbered on
  for (int i = 0; i < 250; i++) r.ctl.dlog.add("filler %d", i);
  j = r.http("GET", "/api/devlog").body;
  CHECK(contains(j, "filler 249") && !contains(j, "filler 49\"") && contains(j, "filler 50\""));
  size_t n = 0;
  for (size_t p = 0; (p = j.find("\"filler", p)) != std::string::npos; p++) n++;
  CHECK(n == 200);
  CHECK(contains(r.http("GET", ("/api/devlog?since=" + std::to_string(r.ctl.dlog.seq())).c_str()).body, "\"lines\":[]"));
  // and over USB / Bluetooth the answer stays on one line
  std::string usb = r.ctl.serialLine("@GET /api/devlog");
  CHECK(starts(usb, "@200 {") && usb.find('\n') == std::string::npos);
}

int main() {
  testLineTag();
  testDevLog();
  testWebStore();
  testRelease();
  testAutoUpdate();
  testMotion();
  testGcode();
  testBacklash();
  testIdentity();
  testNames();
  testArcs();
  testHomingAndLimits();
  testNumbers();
  testSettings();
  testController();
  testHttpSecurity();
  if (fails) printf("%d of %d checks FAILED\n", fails, checks);
  else printf("all %d core checks passed\n", checks);
  return fails ? 1 : 0;
}
