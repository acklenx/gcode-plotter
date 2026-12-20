// PC simulator: the real plotter core with simulated motors, pen and switches,
// served over real HTTP. Used for developing and testing the web app.
//
//   make -C pico2w sim && pico2w/sim/plotsim 8176
//
// Environment: SIM_SPEED (time multiplier, default 20), SIM_ENDSTOPS=1.
// Extra endpoints: GET /sim/trace (what the pen drew, in mm), POST /sim/reset.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/stat.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "controller.h"

using Clock = std::chrono::steady_clock;

struct SimHal : Hal {
  double speed = 20;
  Clock::time_point t0 = Clock::now();
  std::recursive_mutex mu;
  std::thread::id backThread;
  // physical model, in half-steps from the lower-left hard corner
  long rotor[2] = {1500, 1200};
  long origin[2] = {1500, 1200};          // rotor position that the trace calls (0, 0)
  int lastIdx[2] = {-1, -1};
  float servoAngle = 60;
  Settings *cfg = nullptr;
  std::mutex traceMu;
  std::vector<std::vector<std::pair<float, float>>> trace;
  bool wasDown = false;
  Settings saved{};
  bool haveSaved = false;
  std::string job;
  size_t jobPos = 0;
  bool restarted = false;

  uint64_t realUs() { return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - t0).count(); }
  uint32_t micros() override {
    if (std::this_thread::get_id() == backThread) std::this_thread::sleep_for(std::chrono::microseconds(15));
    return (uint32_t)(uint64_t)(realUs() * speed);
  }
  uint32_t millis() override { return (uint32_t)(uint64_t)(realUs() * speed / 1000.0); }
  void delayMs(uint32_t ms) override {
    std::this_thread::sleep_for(std::chrono::microseconds((long)(ms * 1000.0 / speed) + 1));
  }
  bool penDownNow() {
    if (!cfg) return false;
    return fabsf(servoAngle - cfg->penDown) < fabsf(servoAngle - cfg->penUp) * 0.5f ||
           (cfg->penDown > cfg->penUp ? servoAngle >= cfg->penDown - 1 : servoAngle <= cfg->penDown + 1);
  }
  void mark() {
    bool down = penDownNow();
    std::lock_guard<std::mutex> g(traceMu);
    if (down) {
      float x = (rotor[0] - origin[0]) / cfg->stepsPerMmX, y = (rotor[1] - origin[1]) / cfg->stepsPerMmY;
      if (!wasDown) trace.push_back({});
      auto &t = trace.back();
      if (t.empty() || t.back().first != x || t.back().second != y) t.push_back({x, y});
    }
    wasDown = down;
  }
  void coils(int axis, uint8_t bits) override {
    static const uint8_t SEQ[8] = {0x1, 0x3, 0x2, 0x6, 0x4, 0xC, 0x8, 0x9};
    if (axis > 1) return;                             // the second Y motor follows the first
    if (!bits) return;
    int idx = -1;
    for (int i = 0; i < 8; i++) if (SEQ[i] == bits) idx = i;
    if (lastIdx[axis] >= 0) {
      int d = (idx - lastIdx[axis] + 8) % 8;
      int sign = cfg && (axis == 0 ? cfg->invertX : cfg->invertY) ? -1 : 1;
      if (d == 1) rotor[axis] += sign;
      else if (d == 7) rotor[axis] -= sign;
      else if (d != 0) fprintf(stderr, "sim: axis %d skipped a phase!\n", axis);
      if (rotor[axis] < 0) rotor[axis] = 0;          // hard stop: the motor skips
    }
    lastIdx[axis] = idx;
    mark();
  }
  void servo(float a) override { servoAngle = a; mark(); }
  bool endstopClosed(int axis) override {
    bool hit = rotor[axis] <= 300;                   // switch 3 mm in from the hard corner
    return cfg && cfg->endstopNC ? !hit : hit;
  }
  void lock() override { mu.lock(); }
  void unlock() override { mu.unlock(); }
  bool loadSettings(void *dst, size_t n) override {
    if (!haveSaved || n != sizeof(saved)) return false;
    memcpy(dst, &saved, n);
    return true;
  }
  bool saveSettings(const void *src, size_t n) override {
    if (n != sizeof(saved)) return false;
    memcpy(&saved, src, n);
    haveSaved = true;
    return true;
  }
  bool jobOpen(bool w) override { if (w) job.clear(); jobPos = 0; return true; }
  bool jobWrite(const char *d, size_t n) override { if (job.size() + n > 900000) return false; job.append(d, n); return true; }
  int jobReadLine(char *dst, size_t n) override {
    if (jobPos >= job.size()) return -1;
    size_t e = job.find('\n', jobPos);
    if (e == std::string::npos) e = job.size();
    size_t len = e - jobPos;
    if (len >= n) len = n - 1;
    memcpy(dst, job.data() + jobPos, len);
    dst[len] = 0;
    jobPos = e + 1;
    while (len && (dst[len - 1] == '\r' || dst[len - 1] == ' ')) dst[--len] = 0;
    return (int)len;
  }
  void jobClose() override {}
  std::string machineId() override { const char *e = getenv("SIM_ID"); return simId.empty() ? (e ? e : "sim") : simId; }
  std::string simId;      // set through /sim/id, to stand in for a different plotter at the same address
  std::string netJson() override { return "{\"ap\":true,\"ssid\":\"PenPlotter\",\"ip\":\"192.168.4.1\",\"sim\":true}"; }
  void restart() override { restarted = true; }
  // flash files: a folder (sim/fs, filled from data/ by tools/sim.sh, as flashing the firmware does)
  std::string fsRoot = "sim/fs";
  std::string at(const char *p) { return fsRoot + p; }
  long fileSize(const char *p) override { struct stat st; return stat(at(p).c_str(), &st) == 0 && S_ISREG(st.st_mode) ? (long)st.st_size : -1; }
  bool fileRead(const char *p, uint32_t off, uint8_t *d, uint32_t n) override {
    FILE *f = fopen(at(p).c_str(), "rb");
    if (!f) return false;
    bool ok = fseek(f, off, SEEK_SET) == 0 && fread(d, 1, n, f) == n;
    fclose(f);
    return ok;
  }
  bool fileWrite(const char *p, const uint8_t *d, uint32_t n, bool append) override {
    std::string full = at(p);
    mkdir(full.substr(0, full.rfind('/')).c_str(), 0775);
    FILE *f = fopen(full.c_str(), append ? "ab" : "wb");
    if (!f) return false;
    bool ok = fwrite(d, 1, n, f) == n;
    fclose(f);
    return ok;
  }
  bool fileRemove(const char *p) override { return ::remove(at(p).c_str()) == 0; }
  bool fileRename(const char *a, const char *b) override { return ::rename(at(a).c_str(), at(b).c_str()) == 0; }
  void fileList(const char *dir, std::vector<std::string> &names) override {
    DIR *d = opendir(at(dir).c_str());
    if (!d) return;
    while (dirent *e = readdir(d)) if (e->d_name[0] != '.') names.push_back(e->d_name);
    closedir(d);
  }
  std::string installed;      // the firmware file an update asked to install (the simulator only notes it)
  bool installFirmware(const char *p) override { if (fileSize(p) <= 0) return false; installed = p; return true; }
  // the "internet" for automatic updates: a folder laid out as the published site (www/, fw/), named by SIM_UPDATE_DIR.
  // Without it the simulator is offline, as a plotter on its own network is.
  std::string updateDir = getenv("SIM_UPDATE_DIR") ? getenv("SIM_UPDATE_DIR") : "";
  std::string body;
  size_t bodyAt = 0;
  bool bodyOpen = false;
  bool online() override { return !updateDir.empty(); }
  std::string updateBase() override { return updateDir.empty() ? Hal::updateBase() : "sim:" + updateDir + "/"; }
  int httpOpen(const char *url, long &len) override {
    len = -1;
    std::string u = url, base = updateBase();
    if (updateDir.empty() || u.compare(0, base.size(), base) != 0 || u.find("..") != std::string::npos) return -1;
    FILE *f = fopen((updateDir + "/" + u.substr(base.size())).c_str(), "rb");
    bodyOpen = true;
    if (!f) return 404;
    body.clear();
    char b[8192];
    size_t n;
    while ((n = fread(b, 1, sizeof b, f)) > 0) body.append(b, n);
    fclose(f);
    bodyAt = 0;
    len = (long)body.size();
    return 200;
  }
  int httpRead(uint8_t *d, uint32_t n) override {
    if (!bodyOpen || bodyAt >= body.size()) return -1;
    size_t k = std::min<size_t>(std::min<size_t>(n, 4096), body.size() - bodyAt);
    memcpy(d, body.data() + bodyAt, k);
    bodyAt += k;
    return (int)k;
  }
  void httpClose() override { bodyOpen = false; }
  uint32_t fsTotal() override { return 3u << 20; }      // as the plotter's 3 MB
  uint32_t fsFree() override {
    uint64_t used = 0;
    std::vector<std::string> n;
    fileList("/www/f", n);
    for (auto &x : n) used += fileSize(("/www/f/" + x).c_str());
    return used >= fsTotal() ? 0 : (uint32_t)(fsTotal() - used);
  }
};

static SimHal hal;
static Controller ctl(hal);

static const char *reason(int c) {
  switch (c) { case 200: return "OK"; case 304: return "Not Modified"; case 403: return "Forbidden";
    case 404: return "Not Found"; case 405: return "Method Not Allowed"; case 409: return "Conflict";
    case 507: return "Insufficient Storage"; default: return c >= 500 ? "Server Error" : "Error"; }
}

static std::string header(const std::string &head, const char *name) {
  std::string key = std::string("\n") + name + ":";
  for (size_t i = 0; i + key.size() <= head.size(); i++) {
    if (strncasecmp(head.c_str() + i, key.c_str(), key.size()) == 0) {
      size_t s = i + key.size(), e = head.find('\r', s);
      while (s < head.size() && head[s] == ' ') s++;
      return head.substr(s, e - s);
    }
  }
  return "";
}

static void serve(int fd) {
  std::string buf;
  char tmp[8192];
  size_t headEnd;
  struct timeval tv = {3, 0};
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
  while ((headEnd = buf.find("\r\n\r\n")) == std::string::npos) {
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) { close(fd); return; }
    buf.append(tmp, n);
  }
  std::string head = buf.substr(0, headEnd + 2);
  size_t need = (size_t)atol(header(head, "Content-Length").c_str());
  std::string body = buf.substr(headEnd + 4);
  while (body.size() < need) {
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    body.append(tmp, n);
  }
  HttpRequest req;
  size_t s1 = head.find(' '), s2 = head.find(' ', s1 + 1);
  req.method = head.substr(0, s1);
  std::string target = head.substr(s1 + 1, s2 - s1 - 1);
  size_t qm = target.find('?');
  req.path = target.substr(0, qm);
  if (qm != std::string::npos) req.query = target.substr(qm + 1);
  req.body = body;
  req.host = header(head, "Host");
  req.origin = header(head, "Origin");
  req.requestedWith = header(head, "X-Requested-With");
  req.ifNoneMatch = header(head, "If-None-Match");

  HttpResponse res;
  if (req.path == "/sim/trace") {
    std::lock_guard<std::mutex> g(hal.traceMu);
    std::string j = "[";
    for (size_t i = 0; i < hal.trace.size(); i++) {
      j += i ? ",[" : "[";
      for (size_t k = 0; k < hal.trace[i].size(); k++) {
        char b[48];
        snprintf(b, sizeof(b), "%s[%.2f,%.2f]", k ? "," : "", hal.trace[i][k].first, hal.trace[i][k].second);
        j += b;
      }
      j += "]";
    }
    res.body = j + "]";
  } else if (req.path == "/sim/powercycle") {
    // Lose everything held in RAM, exactly like unplugging: settings come back from "flash".
    ctl.begin();
    ctl.machine.cfgDirty = false;
    ctl.machine.begin();
    res.body = "{\"ok\":true}";
  } else if (req.path == "/sim/id") {      // become "another plotter": the same address, a different board
    hal.simId = req.body;
    res.body = "{\"ok\":true}";
  } else if (req.path == "/sim/reset") {
    std::lock_guard<std::mutex> g(hal.traceMu);
    hal.trace.clear();
    hal.wasDown = false;
    // line the trace up with the machine's own idea of where (0, 0) is
    hal.origin[0] = hal.rotor[0] - (ctl.cfg.invertX ? -1 : 1) * ctl.machine.motion.pos[0];
    hal.origin[1] = hal.rotor[1] - (ctl.cfg.invertY ? -1 : 1) * ctl.machine.motion.pos[1];
    res.body = "{\"ok\":true}";
  } else {
    ctl.handleHttp(req, res);
  }
  std::string out = "HTTP/1.1 " + std::to_string(res.code) + " " + reason(res.code) + "\r\n";
  std::string fileBytes;
  if (!res.file.empty()) {
    fileBytes.resize(res.len);
    if (res.len && !hal.fileRead(res.file.c_str(), 0, (uint8_t *)&fileBytes[0], res.len)) { res.code = 500; res.body = "cannot read the file"; res.file.clear(); res.gzip = false; }
  }
  size_t len = !res.file.empty() ? res.len : res.data ? res.len : res.body.size();
  if (res.code == 304) len = 0;
  out += "Content-Type: " + res.contentType + "\r\nContent-Length: " + std::to_string(len) + "\r\n";
  out += "Cache-Control: " + res.cacheControl + "\r\nConnection: close\r\n";
  if (!res.etag.empty()) out += "ETag: " + res.etag + "\r\n";
  if (res.gzip && res.code != 304) out += "Content-Encoding: gzip\r\nVary: Accept-Encoding\r\n";
  for (int i = 0; i < SECURITY_HEADER_COUNT; i++)
    if (!(res.anyOrigin && std::string(SECURITY_HEADERS[i].name) == "Cross-Origin-Resource-Policy"))
      out += std::string(SECURITY_HEADERS[i].name) + ": " + SECURITY_HEADERS[i].value + "\r\n";
  if (res.anyOrigin) out += "Access-Control-Allow-Origin: *\r\n";
  out += "\r\n";
  if (req.method != "HEAD" && res.code != 304) {
    if (!res.file.empty()) out += fileBytes;
    else if (res.data) out.append((const char *)res.data, res.len);
    else out += res.body;
  }
  size_t sent = 0;
  while (sent < out.size()) {
    ssize_t n = send(fd, out.data() + sent, out.size() - sent, MSG_NOSIGNAL);
    if (n <= 0) break;
    sent += n;
  }
  close(fd);
}

int main(int argc, char **argv) {
  int port = argc > 1 ? atoi(argv[1]) : 8176;
  if (getenv("SIM_SPEED")) hal.speed = atof(getenv("SIM_SPEED"));
  { std::string exe = argv[0]; size_t sl = exe.rfind('/'); hal.fsRoot = (sl == std::string::npos ? std::string(".") : exe.substr(0, sl)) + "/fs"; }      // next to the program
  if (getenv("SIM_FS")) hal.fsRoot = getenv("SIM_FS");
  signal(SIGPIPE, SIG_IGN);
  ctl.begin();
  hal.cfg = &ctl.cfg;
  if (getenv("SIM_ENDSTOPS")) ctl.cfg.endstops = 1;
  std::thread back([] {
    hal.backThread = std::this_thread::get_id();
    ctl.backBegin();
    for (;;) ctl.backPoll();
  });
  back.detach();

  int srv = socket(AF_INET, SOCK_STREAM, 0);
  int one = 1;
  setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = INADDR_ANY;
  addr.sin_port = htons(port);
  if (bind(srv, (sockaddr *)&addr, sizeof(addr)) || listen(srv, 64)) { perror("bind"); return 1; }
  printf("plotter simulator on http://0.0.0.0:%d  (time x%.0f)\n", port, hal.speed);
  fflush(stdout);
  for (;;) {
    pollfd p = {srv, POLLIN, 0};
    if (poll(&p, 1, 2) > 0) {
      int fd = accept(srv, nullptr, nullptr);
      if (fd >= 0) serve(fd);
    }
    ctl.frontPoll();
  }
}
