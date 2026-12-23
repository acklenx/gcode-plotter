// Pen plotter firmware for a Raspberry Pi Pico 2 W / 2 WH.
//
// All behaviour lives in lib/plotcore (also built into the PC simulator and its
// tests). This file is only the hardware: pins, servo, flash, Wi-Fi, HTTP, USB, Bluetooth.
//
//   Core 0: USB serial, Bluetooth, Wi-Fi, web server.      Core 1: motors and pen.
//
// Pins, wiring "upright" (new plotters; the Pico stands on its end, USB up):
//        X motor       IN1..IN4 = GP9, GP8, GP7, GP6
//        Left Y motor  IN1..IN4 = GP13, GP12, GP11, GP10
//        Right Y motor IN1..IN4 = GP21, GP20, GP19, GP18
// Pins, wiring "flat" (every plotter set up before 2026-12-23 keeps it; Settings, Calibration):
//        X motor       IN1..IN4 = GP21, GP20, GP19, GP18
//        Right Y motor IN1..IN4 = GP13, GP12, GP11, GP10
//        Left Y motor  IN1..IN4 = GP9, GP8, GP7, GP6
//        (each board's four-wire ribbon goes on straight, not twisted; the two Y motors always step together.
//         2026-12-18: that is how the ribbons land with the Pico's USB socket toward the middle of the machine. The pin
//         lists below are still in the order the coils are stepped, GP18 first; the first-boot "reverse" settings
//         in platformio.ini make up for it, so no pin list changed)
//        Pen servo signal = GP22
//        Limit switches   = GP2 (X), GP3 (Y), each switching to GND
//        Status light     = the board's own LED, and GP15 for an optional bigger one
//                           (GP15 -> 330 ohm resistor -> LED -> GND)
#include <Arduino.h>
#include <EEPROM.h>
#include <HTTPClient.h>
#include <time.h>
#include <lwip/netif.h>
#include <lwip/dhcp.h>
#include <lwip/etharp.h>
#include <lwip_wrap.h>
#include <LEAmDNS.h>
#include <LittleFS.h>
#include <PicoOTA.h>
#include <Servo.h>
#include <WebServer.h>
#include "names.h"
#include <WiFi.h>
#include <pico/mutex.h>
#include "controller.h"
#include "ble_link.h"
#include "update_roots.h"

bool core1_separate_stack = true;

// X, right Y, left Y, for each wiring (the setting "wiring"): [WIRING_FLAT] the earlier one, [WIRING_UPRIGHT] the Pico standing
// on its end, USB up: X at the top of its left edge, the left Y below it, the right Y on its right edge. Both use the same
// twelve pins.
static const uint8_t PINS[2][3][4] = {{{18, 19, 20, 21}, {10, 11, 12, 13}, {6, 7, 8, 9}},
                                      {{6, 7, 8, 9}, {18, 19, 20, 21}, {10, 11, 12, 13}}};
static volatile uint8_t wiringNow = WIRING_FLAT;      // set from the settings in loop(): the motion core reads it
static const uint8_t PIN_SERVO = 22;
static const uint8_t PIN_ENDSTOP[2] = {2, 3};
static const uint8_t PIN_LED_EXT = 15;
static const char *JOB_PATH = "/job.gcode";
static std::string apSsid = "PenPlotter";      // the name of the plotter's own network, once it is up: "PenPlotter " and the plotter's name
#ifndef AP_SSID
#define AP_SSID "PenPlotter"
#endif

static Servo penServo;
static bool apMode = true;
static bool staUp = false;      // on the saved (home) Wi-Fi: the only way to the internet, for automatic updates
static bool clockSet() { return time(nullptr) > 1767225600; }      // after 2026-01-01: set from the internet (HTTPS needs the date)

struct PicoHal : Hal {
  recursive_mutex_t mu;
  File job;

  void coils(int axis, uint8_t bits) override {
    for (int i = 0; i < 4; i++) digitalWrite(PINS[wiringNow][axis][i], (bits >> i) & 1);
  }
  uint32_t micros() override { return ::micros(); }
  uint32_t millis() override { return ::millis(); }
  void delayMs(uint32_t ms) override { delay(ms); }
  void servo(float angle) override {
    // same scale as Servo.write(): 0..180 degrees -> 1000..2000 us, but with sub-degree steps, and on to the
    // servo's whole range: -90..270 -> 500..2500 us
    int us = 1000 + (int)lroundf(angle * (1000.0f / 180.0f));
    penServo.writeMicroseconds(us < 500 ? 500 : us > 2500 ? 2500 : us);
  }
  bool endstopClosed(int axis) override { return digitalRead(PIN_ENDSTOP[axis]) == LOW; }
  void lock() override { recursive_mutex_enter_blocking(&mu); }
  void unlock() override { recursive_mutex_exit(&mu); }

  bool loadSettings(void *dst, size_t n) override {
    uint8_t *p = (uint8_t *)dst;
    for (size_t i = 0; i < n; i++) p[i] = EEPROM.read(i);
    return true;                       // validity is checked by the caller
  }
  bool saveSettings(const void *src, size_t n) override {
    const uint8_t *p = (const uint8_t *)src;
    for (size_t i = 0; i < n; i++) EEPROM.write(i, p[i]);
    return EEPROM.commit();
  }
  bool jobOpen(bool forWrite) override {
    if (job) job.close();
    job = LittleFS.open(JOB_PATH, forWrite ? "w" : "r");
    return (bool)job;
  }
  bool jobWrite(const char *data, size_t n) override { return job && job.write((const uint8_t *)data, n) == n; }
  int jobReadLine(char *dst, size_t n) override {
    if (!job || !job.available()) return -1;
    size_t len = job.readBytesUntil('\n', dst, n - 1);
    dst[len] = 0;
    while (len && (dst[len - 1] == '\r' || dst[len - 1] == ' ')) dst[--len] = 0;
    return (int)len;
  }
  void jobClose() override { if (job) job.close(); }
  long fileSize(const char *path) override {
    File f = LittleFS.open(path, "r");
    if (!f) return -1;
    long n = f.size();
    f.close();
    return n;
  }
  bool fileRead(const char *path, uint32_t off, uint8_t *dst, uint32_t n) override {
    File f = LittleFS.open(path, "r");
    if (!f) return false;
    bool ok = f.seek(off) && f.read(dst, n) == n;
    f.close();
    return ok;
  }
  bool fileWrite(const char *path, const uint8_t *src, uint32_t n, bool append) override {
    File f = LittleFS.open(path, append ? "a" : "w");
    if (!f) return false;
    bool ok = f.write(src, n) == n;
    f.close();
    return ok;
  }
  bool fileRemove(const char *path) override { return LittleFS.remove(path); }
  bool fileRename(const char *from, const char *to) override { return LittleFS.rename(from, to); }
  void fileList(const char *dir, std::vector<std::string> &names) override {
    Dir d = LittleFS.openDir(dir);
    while (d.next()) names.push_back(d.fileName().c_str());
  }
  bool installFirmware(const char *path) override {
    picoOTA.begin();
    if (!picoOTA.addFile(path[0] == '/' ? path + 1 : path)) return false;      // gzipped: the boot loader unpacks it
    return picoOTA.commit();
  }
  uint32_t fsFree() override { FSInfo i; return LittleFS.info(i) ? (uint32_t)(i.totalBytes - i.usedBytes) : 0; }
  uint32_t fsTotal() override { FSInfo i; return LittleFS.info(i) ? (uint32_t)i.totalBytes : 0; }
  std::string machineId() override { return rp2040.getChipID(); }
  std::string netJson() override {
    IPAddress ip = apMode ? WiFi.softAPIP() : WiFi.localIP();
    std::string j = "{\"ap\":";
    j += apMode ? "true" : "false";
    j += ",\"ssid\":\"";
    j += apMode ? apSsid.c_str() : WiFi.SSID().c_str();
    j += "\",\"ip\":\"";
    j += ip.toString().c_str();
    j += "\",\"rssi\":" + std::to_string(apMode ? 0 : (int)WiFi.RSSI()) + "}";
    return j;
  }
  void restart() override { rp2040.reboot(); }

  // Automatic updates: HTTPS with the certificate checked against update_roots.h, so nothing on the way can hand the plotter
  // a firmware of its own. Opening (the handshake and the answer's headers) takes a second or two and holds up the main loop,
  // which is why updates only look when nobody is using the plotter. The body is then read as it arrives, without waiting.
  BearSSL::X509List *roots = nullptr;
  BearSSL::Session session;                // the next download reuses the handshake: much quicker
  BearSSL::WiFiClientSecure *tls = nullptr;
  HTTPClient *http = nullptr;
  long left = -1;
  bool online() override { return staUp && WiFi.status() == WL_CONNECTED && clockSet(); }
  int httpOpen(const char *url, long &len) override {
    httpClose();
    len = -1;
    if (!roots) roots = new BearSSL::X509List(UPDATE_ROOTS);
    tls = new BearSSL::WiFiClientSecure();
    tls->setTrustAnchors(roots);
    tls->setSession(&session);
    http = new HTTPClient();
    http->useHTTP10(true);                 // a plain body with its length: no chunks to take apart
    http->setTimeout(8000);
    if (!http->begin(*tls, url)) { httpClose(); return -1; }
    int code = http->GET();
    if (code <= 0) { httpClose(); return -1; }
    len = left = http->getSize();
    return code;
  }
  int httpRead(uint8_t *dst, uint32_t n) override {
    if (!http) return -1;
    if (left == 0) return -1;
    WiFiClient *st = http->getStreamPtr();
    if (!st) return -1;
    int a = st->available();
    if (a <= 0) return st->connected() ? 0 : -1;
    uint32_t k = (uint32_t)a < n ? (uint32_t)a : n;
    if (left > 0 && (long)k > left) k = (uint32_t)left;
    int got = st->read(dst, k);
    if (got > 0 && left > 0) left -= got;
    return got < 0 ? 0 : got;
  }
  void httpClose() override {
    if (http) { http->end(); delete http; http = nullptr; }
    if (tls) { tls->stop(); delete tls; tls = nullptr; }
    left = -1;
  }
};

static PicoHal hal;
static Controller ctl(hal);
static WebServer server(80);
static String serialBuffer;
static blelink::Link ble;      // the same "@..." requests as USB, from a phone over Bluetooth

// ---------------- core 1: motion ----------------
void setup1() {
  for (int a = 0; a < 3; a++)
    for (int i = 0; i < 4; i++) pinMode(PINS[0][a][i], OUTPUT);      // both wirings use these same twelve pins
  for (int a = 0; a < 2; a++) pinMode(PIN_ENDSTOP[a], INPUT_PULLUP);
  while (!ctl.ready) delay(1);
  wiringNow = ctl.cfg.wiring == WIRING_UPRIGHT ? WIRING_UPRIGHT : WIRING_FLAT;
  penServo.attach(PIN_SERVO, 500, 2500);
  ctl.backBegin();
}

void loop1() { ctl.backPoll(); }

// ---------------- core 0: network + serial ----------------
static void handleRequest() {
  HttpRequest req;
  switch (server.method()) {
    case HTTP_GET: req.method = "GET"; break;
    case HTTP_HEAD: req.method = "HEAD"; break;
    case HTTP_POST: req.method = "POST"; break;
    default: req.method = "OTHER";
  }
  req.path = server.uri().c_str();
  for (int i = 0; i < server.args(); i++) {
    if (server.argName(i) == "plain") continue;
    if (!req.query.empty()) req.query += "&";
    req.query += (server.argName(i) + "=" + server.arg(i)).c_str();
  }
  if (server.hasArg("plain")) {
    const String &body = server.arg("plain");
    if (body.length() > 24000) {            // nothing the app sends is anywhere near this
      server.send(413, "application/json", "{\"error\":\"request too large\"}");
      return;
    }
    req.body = body.c_str();
  }
  req.host = server.hostHeader().c_str();
  req.origin = server.header("Origin").c_str();
  req.requestedWith = server.header("X-Requested-With").c_str();
  req.ifNoneMatch = server.header("If-None-Match").c_str();

  HttpResponse res;
  ctl.handleHttp(req, res);

  for (int i = 0; i < SECURITY_HEADER_COUNT; i++)
    if (!(res.anyOrigin && strcmp(SECURITY_HEADERS[i].name, "Cross-Origin-Resource-Policy") == 0)) server.sendHeader(SECURITY_HEADERS[i].name, SECURITY_HEADERS[i].value);
  if (res.anyOrigin) server.sendHeader("Access-Control-Allow-Origin", "*");      // only "who are you", for a page that is looking for plotters
  server.sendHeader("Cache-Control", res.cacheControl.c_str());
  if (!res.etag.empty()) server.sendHeader("ETag", res.etag.c_str());
  if (res.code == 304) {
    server.send(304, res.contentType.c_str(), "");
  } else if (!res.file.empty()) {      // a web app file, from flash
    File f = LittleFS.open(res.file.c_str(), "r");
    if (!f) { server.send(500, "text/plain", "cannot read the file"); return; }
    if (res.gzip) {
      server.sendHeader("Content-Encoding", "gzip");
      server.sendHeader("Vary", "Accept-Encoding");
    }
    server.streamFile(f, res.contentType.c_str(), res.code);
    f.close();
  } else if (res.data) {
    if (res.gzip) {
      server.sendHeader("Content-Encoding", "gzip");
      server.sendHeader("Vary", "Accept-Encoding");
    }
    server.send_P(res.code, res.contentType.c_str(), (PGM_P)res.data, res.len);
  } else {
    server.send(res.code, res.contentType.c_str(), res.body.c_str(), res.body.size());
  }
}

// ---- Wi-Fi -------------------------------------------------------------------------------
// The plotter always starts as its own network ("PenPlotter") and keeps it up for 20 seconds,
// so there is always a way in, even when the saved Wi-Fi is wrong, unknown or out of range.
// If a device joins in that time it stays its own network. If nobody does and a Wi-Fi network
// has been saved, it joins that; if that fails within 15 seconds it comes back as its own network.
// NET_PAUSED: Wi-Fi switched off while a phone is connected by Bluetooth (setting btWifi); NET_OFF: no Wi-Fi at all.
enum NetPhase : uint8_t { NET_AP_WINDOW, NET_DARK_TO_STA, NET_JOINING, NET_FAIL_DARK, NET_FAILED, NET_DARK_TO_AP, NET_AP, NET_STA, NET_PAUSED, NET_OFF };
static NetPhase netPhase = NET_AP_WINDOW;
static uint32_t netDeadline = 0;
static uint8_t apStations = 0;
static const uint32_t AP_WINDOW_MS = 20000, JOIN_MS = 15000, DARK_MS = 3000, FAIL_DARK_MS = 2000;
// After a failed join it tries the saved Wi-Fi again every 2 minutes while nobody is on its own network, and it rejoins if the
// saved Wi-Fi drops for 20 s. Until 2026-12-21 one failed join (a router slow after the plotter restarted to install an update)
// left it on its own network until it was switched off and on: no updates, no internet.
static const uint32_t REJOIN_MS = 120000, LOST_MS = 20000;
static bool rejoin = false;
static const int FAIL_SOS_TIMES = 3;

static void startAp() {
  const Settings &c = ctl.cfg;
  WiFi.mode(WIFI_AP);
  apSsid = apName(c.name);
  std::string pw = apPassword(c.apPass);
  if (pw.empty()) WiFi.softAP(apSsid.c_str());      // open: nothing to type
  else WiFi.softAP(apSsid.c_str(), pw.c_str());      // "PenPlotter Brave Otter": each plotter's network carries its name
  apMode = true;
}

static void startWifi() {
  startAp();
  netPhase = NET_AP_WINDOW;
  netDeadline = millis() + AP_WINDOW_MS;
}

// The light tells the story: CQ while its own network waits, dark for 3 seconds before any
// change of network mode, fast flash while joining. If the join fails: dark for 2 seconds,
// SOS three times, dark for 3 seconds, then its own network (CQ) again.
static void pollWifi() {
  static uint32_t checked = 0;
  uint32_t now = millis();
  if (now - checked < 250) return;
  checked = now;
  const Settings &c = ctl.cfg;
  bool due = (int32_t)(now - netDeadline) >= 0;
  switch (netPhase) {
    case NET_AP_WINDOW:
      apStations = WiFi.softAPgetStationNum();
      if (apStations > 0 || !c.ssid[0]) { netPhase = NET_AP; break; }      // someone is here (or nowhere else to go): stay
      if (!due) break;
      ctl.forceLed(Controller::LED_DARK, now);
      netPhase = NET_DARK_TO_STA;
      netDeadline = now + DARK_MS;
      break;
    case NET_DARK_TO_STA:
      apStations = WiFi.softAPgetStationNum();
      if (apStations > 0) { ctl.forceLed(Controller::LED_AUTO, now); netPhase = NET_AP; break; }   // joined at the last moment
      if (!due) break;
      server.stop();
      WiFi.softAPdisconnect(true);
      apStations = 0;
      apMode = false;
      WiFi.mode(WIFI_STA);
      WiFi.setHostname(hostSlug(c.name).c_str());      // the name the router lists it under
      WiFi.begin(c.ssid, c.pass);
      ctl.forceLed(Controller::LED_FAST, now);
      netPhase = NET_JOINING;
      netDeadline = now + JOIN_MS;
      break;
    case NET_JOINING:
      if (WiFi.status() == WL_CONNECTED) {
        // Ask for a fixed address (default: the one ending in .200) so the plotter is easy to find.
        // The connection is kept: the address is changed in place, and only if nothing answers on
        // it. If the router then stops answering, go back to the address the router gave out.
        static bool fixedTried = false;
        IPAddress ip = WiFi.localIP(), mask = WiFi.subnetMask(), gw = WiFi.gatewayIP();
        if (c.ipLast && !fixedTried && mask == IPAddress(255, 255, 255, 0) && ip[3] != c.ipLast) {
          fixedTried = true;
          WiFi.setTimeout(1500);
          bool gwAnswers = WiFi.ping(gw) >= 0;                   // can we tell afterwards whether it still works?
          // Several plotters on one network: the first takes .200, the next .201, and so on. Each takes the first of ten
          // addresses, from the one it is set to ask for, that nothing answers on.
          IPAddress want(ip[0], ip[1], ip[2], c.ipLast);
          bool freeOne = false;
          for (int k = 0; k < 10 && !freeOne; k++) {
            int last = c.ipLast + k;
            if (last > 254) break;
            want = IPAddress(ip[0], ip[1], ip[2], last);
            if (want == ip) { freeOne = false; break; }         // the router gave us one of them already: keep it
            freeOne = want != gw && WiFi.ping(want) < 0;
          }
          if (freeOne) {
            struct netif *nif = netif_default;
            if (nif) {
              ip4_addr_t a, m, g;
              IP4_ADDR(&a, want[0], want[1], want[2], want[3]);
              IP4_ADDR(&m, mask[0], mask[1], mask[2], mask[3]);
              IP4_ADDR(&g, gw[0], gw[1], gw[2], gw[3]);
              {
                LWIPMutex lock;
                dhcp_release_and_stop(nif);
                netif_set_addr(nif, &a, &m, &g);
                etharp_gratuitous(nif);                         // tell the network who has this address now
              }
              delay(300);
              if (gwAnswers && WiFi.ping(gw) < 0 && WiFi.ping(gw) < 0) {
                LWIPMutex lock;                                  // it did not take: ask the router again
                netif_set_addr(nif, IP4_ADDR_ANY4, IP4_ADDR_ANY4, IP4_ADDR_ANY4);
                dhcp_start(nif);
              }
            }
          }
          WiFi.setTimeout(15000);
          netDeadline = now + JOIN_MS;                            // let the address settle before going on
          break;
        }
        if (!WiFi.localIP().isSet()) break;
        MDNS.begin(hostSlug(c.name).c_str());            // http://brave-otter.local
        MDNS.addService("http", "tcp", 80);
        server.begin();
        ctl.forceLed(Controller::LED_AUTO, now);
        netPhase = NET_STA;
        if (!clockSet()) NTP.begin("pool.ntp.org", "time.google.com");      // runs in the background; HTTPS (updates) needs the date
      } else if (due) {
        WiFi.disconnect(true);
        ctl.forceLed(Controller::LED_DARK, now);
        netPhase = NET_FAIL_DARK;
        netDeadline = now + FAIL_DARK_MS;
      }
      break;
    case NET_FAIL_DARK:
      if (!due) break;
      ctl.forceLed(Controller::LED_SOS, now);                              // tried and failed: say so, three times
      netPhase = NET_FAILED;
      netDeadline = now + FAIL_SOS_TIMES * Controller::SOS_MS - 7 * 90;    // stop after the last letter, not its pause
      break;
    case NET_FAILED:
      if (!due) break;
      ctl.forceLed(Controller::LED_DARK, now);
      netPhase = NET_DARK_TO_AP;
      netDeadline = now + DARK_MS;
      break;
    case NET_DARK_TO_AP:
      if (!due) break;
      startAp();
      server.begin();
      ctl.forceLed(Controller::LED_AUTO, now);
      netPhase = NET_AP;
      rejoin = c.ssid[0] != 0;            // the join failed: try again later
      netDeadline = now + REJOIN_MS;
      break;
    case NET_AP:
      apStations = WiFi.softAPgetStationNum();
      if (apStations > 0) { netDeadline = now + REJOIN_MS; break; }      // someone is on it: leave it be
      if (rejoin && c.ssid[0] && due && ctl.drawing()) { netDeadline = now + REJOIN_MS; break; }      // not in the middle of a drawing
      if (rejoin && c.ssid[0] && due) {
        rejoin = false;
        ctl.forceLed(Controller::LED_DARK, now);
        netPhase = NET_DARK_TO_STA;
        netDeadline = now + DARK_MS;
      }
      break;
    case NET_STA: {
      static uint32_t lostAt = 0;
      if (WiFi.status() == WL_CONNECTED) { lostAt = 0; break; }
      if (!lostAt) { lostAt = now ? now : 1; break; }
      if (now - lostAt < LOST_MS) break;
      lostAt = 0;                         // gone for 20 s: join it again
      MDNS.end();
      ctl.forceLed(Controller::LED_DARK, now);
      netPhase = NET_DARK_TO_STA;
      netDeadline = now + DARK_MS;
      break;
    }
    case NET_PAUSED:
    case NET_OFF:
      break;
  }
}

// ---- Wi-Fi beside Bluetooth ------------------------------------------------------------------
// The radio chip carries both, and a slow web client can hold up the main loop for seconds (the web server waits up to 5 s
// for a request or to send an answer), which Bluetooth then waits out too. So, by default, Wi-Fi goes off 3 seconds after a
// phone connects by Bluetooth and comes back (its own network first, as at power-up) 10 seconds after it goes.
static void wifiStop(NetPhase to) {
  server.stop();
  if (netPhase == NET_STA) MDNS.end();
  WiFi.end();
  apMode = false;
  apStations = 0;
  ctl.forceLed(Controller::LED_AUTO, millis());
  netPhase = to;
}
static void wifiBesideBluetooth() {
  static bool was = false;
  static uint32_t since = 0;
  uint32_t now = millis();
  bool bt = ble.connected();
  if (bt != was) { was = bt; since = now; }
  uint8_t mode = ctl.cfg.btWifi;
  if (mode == BTWIFI_OFF) {
    if (netPhase != NET_OFF) wifiStop(NET_OFF);
    return;
  }
  bool pause = mode == BTWIFI_PAUSE && bt && now - since > 3000;
  bool back = netPhase == NET_OFF || (netPhase == NET_PAUSED && (mode != BTWIFI_PAUSE || (!bt && now - since > 10000)));
  if (pause && netPhase != NET_PAUSED) wifiStop(NET_PAUSED);
  else if (back) { startWifi(); server.begin(); }
}

void setup() {
  recursive_mutex_init(&hal.mu);
  Serial.begin(115200);
  EEPROM.begin(512);
  LittleFS.begin();
  LittleFS.remove("/fw.gz");      // a firmware update, installed by the boot loader before this started: no longer needed
  ctl.begin();
  delay(400);
  Serial.println("OK PLOTTER READY");
  if (ctl.cfg.btWifi == BTWIFI_OFF) netPhase = NET_OFF;      // Bluetooth and USB only
  else startWifi();
  ble.begin(apName(ctl.cfg.name), &ctl.machine.abortReq);      // listed under the same name as its own Wi-Fi; Stop acts at once
  server.collectHeaders("Origin", "X-Requested-With", "If-None-Match");
  server.onNotFound(handleRequest);
  server.begin();
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(PIN_LED_EXT, OUTPUT);
}

// Status light: steady = connected, CQ in Morse = own network waiting for someone,
// slow flash = on the saved Wi-Fi waiting, fast flash = talking, SOS = alarm.
// The board LED hangs off the radio chip, so it is only written when it has to change.
static void updateLed() {
  static bool lit = false;
  uint32_t now = millis();
  bool on = ctl.ledOn(now, (apMode && apStations > 0) || ble.connected(), apMode);      // a phone on Bluetooth counts as someone here
  if (on == lit) return;
  lit = on;
  digitalWrite(LED_BUILTIN, on ? HIGH : LOW);
  digitalWrite(PIN_LED_EXT, on ? HIGH : LOW);
}

// The plotter's log: Bluetooth coming and going (and why), the phone changing the link, and Wi-Fi changing mode
static void logRadio() {
  static bool bt = false;
  static uint16_t drops = 0, changes = 0;
  static NetPhase phase = (NetPhase)255;
  static const char *PH[] = {"own network (first 20 s)", "leaving own network", "joining the saved Wi-Fi", "could not join", "could not join (SOS)",
                             "back to own network", "own network", "on the saved Wi-Fi", "off while Bluetooth is connected", "off"};
  if (netPhase != phase) {
    phase = netPhase;
    if (phase == NET_STA) ctl.dlog.add("Wi-Fi: on %s at %s, signal %d dBm", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
    else ctl.dlog.add("Wi-Fi: %s", PH[phase]);
  }
  blelink::LinkState s;
  blelink::DropLog d;
  ble.snapshot(s, d);
  bool now = ble.connected();
  if (d.count != drops) {
    drops = d.count;
    ctl.dlog.add("Bluetooth dropped (reason 0x%02x) after %s connected", d.reason, secs(d.up).c_str());
  }
  if (now != bt) {
    bt = now;
    if (now) ctl.dlog.add("Bluetooth connected");
  }
  if (now && s.changes != changes) {
    changes = s.changes;
    ctl.dlog.add("Bluetooth: the phone changed the link to every %u.%02u ms (may skip %u)", s.interval * 125 / 100, s.interval * 125 % 100, s.latency);
  }
  if (!now) changes = 0;
}

void loop() {
  uint32_t t = millis();
  wiringNow = ctl.cfg.wiring == WIRING_UPRIGHT ? WIRING_UPRIGHT : WIRING_FLAT;      // follows the setting as soon as it is saved
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialBuffer.length()) {
        std::string now = ctl.serialLine(serialBuffer.c_str());
        if (!now.empty()) Serial.println(now.c_str());
      }
      serialBuffer = "";
    } else if (serialBuffer.length() < 6000) {
      serialBuffer += c;
    }
  }
  std::string reply;
  while (ctl.popSerialReply(reply)) Serial.println(reply.c_str());
  // each part is timed: the longest of the last half minute, and which part it was, is shown over Bluetooth ("@LINK")
  auto lap = [&](const char *what) {
    uint32_t n = millis();
    ble.note(what, n - t);
    if (n - t >= 250) ctl.dlog.add("main loop held up %s by %s", secs(n - t).c_str(), what);      // everything else waited that long
    t = n;
  };
  lap("USB");
  ble.poll([](const std::string &line) { return ctl.serialLine(line.c_str()); });
  lap("Bluetooth requests");
  ctl.frontPoll();
  lap("drawing");
  wifiBesideBluetooth();
  pollWifi();
  staUp = netPhase == NET_STA;
  logRadio();
  lap("Wi-Fi");
  updateLed();
  if (netPhase == NET_AP_WINDOW || netPhase == NET_DARK_TO_STA || netPhase == NET_AP || netPhase == NET_STA) server.handleClient();
  lap("web page");
  if (netPhase == NET_STA) MDNS.update();
  lap("Wi-Fi name");
  if (ctl.restartAtMs && millis() > ctl.restartAtMs) hal.restart();
}
