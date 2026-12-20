// Bluetooth LE link: the same "@METHOD path body" lines as the USB cable, so a phone can drive the plotter
// from the installed web app (Chrome's Web Bluetooth) while staying on its own Wi-Fi or mobile data.
//
// The service is the common "Nordic UART" layout, so any BLE terminal app can talk to it too:
//   6E400002 (write)   phone -> plotter: request bytes, cut into lines on '\n'
//   6E400003 (notify)  plotter -> phone: reply lines, in packets
// The library's own BLEServiceUART is not used: it overwrites the value it is still waiting to send, so a reply longer
// than one packet loses pieces. TxChar keeps the whole reply and hands the radio as many packets as it will take.
//
// Writes may come with or without response (the app sends without, so a request is not held up by one round trip per
// packet); the queue holds 8 KB. Writes are taken as they come (the library ignores write offsets), so the app keeps
// each write within one packet.
//
// Lines answered here, not by the controller:
//   "@MTU"   {"mtu":185}                                   (older apps)
//   "@LINK"  what the link is doing: the packet size, the connection interval the phone chose (and whether it took the
//            one asked for), how many packets the radio took at once, the longest pause of the main loop and its cause
// A request may carry a number, "@#12 GET /api/status", and its answer carries it back, "@#12 200 {...}" (linetag.h):
// the app then matches answers by number and sends Stop without waiting for the request before it.
// Stop and M112 act the moment their line arrives, in the Bluetooth context, even while the main loop is busy: they
// raise the motion core's abort flag. The line then goes through the main loop as usual, which closes the drawing.
#pragma once
#include <BLE.h>
#include <btstack.h>
#include <BluetoothLock.h>
#include <LocklessQueue.h>
#include <string>
#include "linetag.h"

namespace blelink {

static const char *SVC = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
static const char *RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";
static const char *TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";

// What the Bluetooth stack has said about the connection. Written in the Bluetooth context, read under the lock.
struct LinkState {
  uint16_t interval = 0;      // connection interval, in units of 1.25 ms (0 = not known yet)
  uint16_t latency = 0;       // connection events the phone may skip
  uint16_t timeout = 0;       // supervision timeout, in units of 10 ms
  uint16_t changes = 0;       // interval changes the phone made by itself (not the one that answers our request)
  uint32_t changedAt = 0;     // millis() of the last one
  uint8_t asked = 0;          // our request for a short interval: 0 not sent, 1 sent, 2 accepted, 3 refused
  uint16_t dataLen = 0;       // longest link-layer packet the radio may send (27 without data length extension)
  uint8_t phy = 0;            // 1 = 1M, 2 = 2M, 3 = coded (0 = not reported: 1M)
  bool ours = false;          // the phone accepted our request: the next interval change is that, not the phone's own
  uint32_t upAt = 0;          // millis() when this connection was made
};
// The last time the link dropped, kept across reconnections (until the plotter restarts): why, when, and how the link was then
struct DropLog {
  uint16_t count = 0;         // drops since the plotter started
  uint8_t reason = 0;         // the Bluetooth reason code of the last one (0x08 timed out, 0x13 the phone ended it, ...)
  uint32_t at = 0;            // millis() of the last one
  uint32_t up = 0;            // how long that connection had lasted, ms
  uint16_t interval = 0;      // its interval then, 1.25 ms units
};

// Plotter -> phone. Everything here runs under the Bluetooth lock or in the Bluetooth context.
class TxChar : public BLECharacteristic {
public:
  TxChar() : BLECharacteristic(BLEUUID(TX), BLERead | BLENotify, "plotter replies") {
    reg_.callback = &TxChar::canSend;
    reg_.context = this;
  }
  void send(const std::string &s) {
    BluetoothLock lock;
    if (!con_handle || !_notificationEnabled) return;     // nobody listening: drop it, as USB does with no cable
    out_ += s;
    waiting_ = true;
    kick();
  }
  // From the main loop, every pass: send what is waiting, as far as the radio takes it now. The radio's "you may send now"
  // callback alone proved unreliable here: a phone's log (2026-12-20) had every answer longer than one packet arriving many
  // seconds late or never, and the small ones stuck behind them. This keeps answers moving whatever the callback does.
  void pump() {
    if (!waiting_) return;                                 // the usual case: no lock taken
    BluetoothLock lock;
    if (!con_handle || !_notificationEnabled) return;
    sendNow();
    kick();
  }
  uint16_t mtu() {
    BluetoothLock lock;
    return con_handle ? att_server_get_mtu(con_handle) : 23;
  }
  bool connected() { return con_handle != 0; }
  // Ask the phone for a short connection interval (7.5 to 15 ms instead of Android's usual 30 to 50): every packet waits for
  // the next connection event, so this sets how fast short requests are answered. Asked once, a moment after connecting,
  // when the phone has finished its own setting up. The phone may say no; the answer is shown by "@LINK".
  void askFast(LinkState &st) {
    if (fastAsked_ || !con_handle) return;               // the usual case: no lock taken
    BluetoothLock lock;
    if (con_handle && !fastAsked_ && millis() - connectedAt_ > 1500) {
      fastAsked_ = true;
      st.asked = 1;
      gap_request_connection_parameter_update(con_handle, 6, 12, 0, 300);
    }
  }
  // packets handed to the radio in one go: the last time, the most since connecting; and how often the radio was full
  uint8_t lastBurst = 0, maxBurst = 0;
  uint32_t fullTimes = 0;

protected:
  void setConHandle(uint16_t c) override {
    BLECharacteristic::setConHandle(c);
    connectedAt_ = millis();
    fastAsked_ = false;
    lastBurst = maxBurst = 0;
    fullTimes = 0;
  }
  void disconnected() override {
    BLECharacteristic::disconnected();
    out_.clear();
    waiting_ = false;
    pending_ = false;
  }

private:
  void kick() {
    if (pending_ || out_.empty()) return;
    pending_ = true;
    att_server_register_can_send_now_callback(&reg_, con_handle);
  }
  static void canSend(void *ctx) {
    TxChar *t = (TxChar *)ctx;
    t->pending_ = false;
    if (!t->con_handle) return;
    t->sendNow();
    t->kick();                                             // more to go (or the radio was busy): ask again
  }
  // as many packets as the radio will take now (its buffers, not this loop, are the limit): several go out in one connection
  // event, as many as the phone and the radio agree on. With the Bluetooth lock held (the callback runs with it).
  // Each packet small enough to cross to the radio in one piece. A longer one is cut up on its way to the radio (its buffers
  // hold 251 bytes, used as 248), and on the Pico W a packet in three or more pieces never left: a phone's log (2026-12-20)
  // had every answer of 460 bytes (two pieces) arrive and every one starting with 509 bytes (three) lost, holding up the rest.
  static const size_t ONE_PIECE = 240;
  void sendNow() {
    size_t room = att_server_get_mtu(con_handle) - 3;
    if (room > ONE_PIECE) room = ONE_PIECE;
    int k = 0;
    while (k < 32 && !out_.empty()) {
      if (!att_server_can_send_packet_now(con_handle)) { if (k) fullTimes++; break; }
      size_t n = out_.size() < room ? out_.size() : room;
      if (att_server_notify(con_handle, _valueHandle, (uint8_t *)out_.data(), n) != 0) break;
      out_.erase(0, n);
      k++;
    }
    waiting_ = !out_.empty();
    if (k) {
      lastBurst = k;
      if (k > maxBurst) maxBurst = k;
    }
  }
  btstack_context_callback_registration_t reg_;
  std::string out_;
  volatile bool waiting_ = false;                          // out_ has bytes: pump() looks at this without the lock
  bool pending_ = false;
  bool fastAsked_ = false;
  uint32_t connectedAt_ = 0;
};

// Phone -> plotter: bytes go into a queue the main loop drains, like Serial. The start of each line is also looked at
// here, in the Bluetooth context, for Stop.
class RxChar : public BLECharacteristic, public BLECharacteristicCallbacks {
public:
  RxChar() : BLECharacteristic(BLEUUID(RX), BLEWrite | BLEWriteWithoutResponse, "plotter requests"), q_(8192) { setCallbacks(this); }
  int read() {
    uint8_t c;
    return q_.read(&c) ? c : -1;
  }
  bool overflowed() {
    bool o = over_;
    over_ = false;
    return o;
  }
  volatile bool *stopFlag = nullptr;      // set at once when a Stop line arrives
  volatile uint32_t stops = 0;

private:
  void onWrite(BLECharacteristic *c) override {
    const uint8_t *d = (const uint8_t *)c->valueData();
    for (size_t i = 0; i < c->valueLen(); i++) {
      uint8_t b = d[i];
      if (!q_.write(b)) over_ = true;
      if (b == '\n') {
        if (hn_ <= sizeof(h_) && linetag::isStop(h_, hn_)) {
          if (stopFlag) *stopFlag = true;
          stops = stops + 1;
        }
        hn_ = 0;
      } else if (hn_ < sizeof(h_)) {
        h_[hn_++] = (char)b;
      } else {
        hn_ = sizeof(h_) + 1;                // longer than any stop line
      }
    }
  }
  LocklessQueue<uint8_t> q_;
  volatile bool over_ = false;
  char h_[40];
  size_t hn_ = 0;
};

class Link {
public:
  Link() : svc_(BLEUUID(SVC)) {
    svc_.addCharacteristic(&rx_);
    svc_.addCharacteristic(&tx_);
  }
  // name: what the phone's list shows, e.g. "PenPlotter Brave Otter". stopFlag: raised the moment a Stop line arrives.
  void begin(const std::string &name, volatile bool *stopFlag) {
    self_ = this;
    rx_.stopFlag = stopFlag;
    BLE.begin(String(name.c_str()));
    BLE.server()->addService(&svc_);
    {
      BluetoothLock lock;                // after BLE.begin: starting the stack empties these lists
      hciReg_.callback = &Link::onEvent;
      hci_add_event_handler(&hciReg_);
      l2capReg_.callback = &Link::onEvent;
      l2cap_add_event_handler(&l2capReg_);
    }
    BLE.startAdvertising(false);       // name only: a 128-bit service id would leave room for 8 letters of it
  }
  // handle(line) -> reply line for "@..." requests; called from the main loop
  template <typename F> void poll(F handle) {
    tx_.askFast(st_);
    tx_.pump();
    int c;
    while ((c = rx_.read()) >= 0) {
      if (c == '\n' || c == '\r') {
        if (!buf_.empty()) {
          std::string id, line;
          linetag::split(buf_, id, line);
          if (line == "@MTU") tx_.send(linetag::tag(id, "@200 {\"mtu\":" + std::to_string(tx_.mtu()) + "}") + "\n");
          else if (line == "@LINK") tx_.send(linetag::tag(id, "@200 " + linkJson()) + "\n");
          else if (line[0] == '@') tx_.send(linetag::tag(id, handle(line)) + "\n");
          else tx_.send("ERR only @ requests over Bluetooth\n");
        }
        buf_.clear();
      } else if (buf_.size() < 6000) {
        buf_ += (char)c;
      }
    }
    if (rx_.overflowed()) { buf_.clear(); tx_.send("@413 {\"error\":\"request too large\"}\n"); }
    tx_.pump();                                            // answers just made go out now, not at the radio's next callback
  }
  bool connected() { return tx_.connected(); }
  // a copy of the link's state and the last drop, for the plotter's log
  void snapshot(LinkState &s, DropLog &d) {
    BluetoothLock lock;
    s = st_;
    d = drop_;
  }
  // A part of the main loop took ms: keep the longest of the last half minute or so, and what it was
  void note(const char *what, uint32_t ms) {
    uint32_t now = millis();
    if (now - binAt_ > 30000) { prevMs_ = curMs_; prevWhat_ = curWhat_; curMs_ = 0; curWhat_ = ""; binAt_ = now; }
    if (ms > curMs_) { curMs_ = ms; curWhat_ = what; }
  }

private:
  static void onEvent(uint8_t type, uint16_t, uint8_t *p, uint16_t) {
    if (type != HCI_EVENT_PACKET || !self_) return;
    LinkState &s = self_->st_;
    auto set = [&](uint16_t iv, uint16_t lat, uint16_t to) {
      if (s.interval && iv != s.interval) {
        if (s.ours) s.ours = false;
        else { s.changes++; s.changedAt = millis(); }
      }
      s.interval = iv; s.latency = lat; s.timeout = to;
    };
    switch (hci_event_packet_get_type(p)) {
      case HCI_EVENT_LE_META:
        switch (hci_event_le_meta_get_subevent_code(p)) {
          case HCI_SUBEVENT_LE_CONNECTION_COMPLETE:
            if (hci_subevent_le_connection_complete_get_status(p)) break;
            s = LinkState(); s.upAt = millis();
            set(hci_subevent_le_connection_complete_get_conn_interval(p), hci_subevent_le_connection_complete_get_conn_latency(p),
                hci_subevent_le_connection_complete_get_supervision_timeout(p));
            break;
          case HCI_SUBEVENT_LE_ENHANCED_CONNECTION_COMPLETE_V1:
            if (hci_subevent_le_enhanced_connection_complete_v1_get_status(p)) break;
            s = LinkState(); s.upAt = millis();
            set(hci_subevent_le_enhanced_connection_complete_v1_get_conn_interval(p), hci_subevent_le_enhanced_connection_complete_v1_get_conn_latency(p),
                hci_subevent_le_enhanced_connection_complete_v1_get_supervision_timeout(p));
            break;
          case HCI_SUBEVENT_LE_CONNECTION_UPDATE_COMPLETE:
            if (hci_subevent_le_connection_update_complete_get_status(p)) break;
            set(hci_subevent_le_connection_update_complete_get_conn_interval(p), hci_subevent_le_connection_update_complete_get_conn_latency(p),
                hci_subevent_le_connection_update_complete_get_supervision_timeout(p));
            break;
          case HCI_SUBEVENT_LE_DATA_LENGTH_CHANGE:
            s.dataLen = hci_subevent_le_data_length_change_get_max_tx_octets(p);
            break;
          case HCI_SUBEVENT_LE_PHY_UPDATE_COMPLETE:
            s.phy = hci_subevent_le_phy_update_complete_get_tx_phy(p);
            break;
        }
        break;
      case L2CAP_EVENT_CONNECTION_PARAMETER_UPDATE_RESPONSE:
        s.asked = l2cap_event_connection_parameter_update_response_get_result(p) == 0 ? 2 : 3;
        s.ours = s.asked == 2;
        break;
      case HCI_EVENT_DISCONNECTION_COMPLETE: {
        DropLog &d = self_->drop_;
        d.count++;
        d.reason = hci_event_disconnection_complete_get_reason(p);
        d.at = millis();
        d.up = s.upAt ? d.at - s.upAt : 0;
        d.interval = s.interval;
        s = LinkState();
        break;
      }
        break;
    }
  }
  static std::string ms125(uint16_t units) {      // 1.25 ms units -> "7.5"
    uint32_t c = units * 125u;                     // hundredths of a ms
    std::string r = std::to_string(c / 100);
    uint32_t f = c % 100;
    if (f) { r += '.'; r += (char)('0' + f / 10); if (f % 10) r += (char)('0' + f % 10); }
    return r;
  }
  std::string linkJson() {
    LinkState s;
    DropLog d;
    uint8_t last, most;
    uint32_t full;
    {
      BluetoothLock lock;
      s = st_; d = drop_;
      last = tx_.lastBurst; most = tx_.maxBurst; full = tx_.fullTimes;
    }
    static const char *ASKED[] = {"not yet", "waiting", "accepted", "refused"};
    uint32_t now = millis();
    bool cur = curMs_ >= prevMs_;
    uint32_t worst = cur ? curMs_ : prevMs_;
    std::string j = "{\"mtu\":" + std::to_string(tx_.mtu()) + ",\"ids\":1";
    if (s.interval) j += ",\"interval\":" + ms125(s.interval) + ",\"latency\":" + std::to_string(s.latency) + ",\"timeout\":" + std::to_string(s.timeout * 10);
    j += ",\"asked\":\"" + std::string(ASKED[s.asked & 3]) + "\",\"want\":\"7.5-15\"";
    j += ",\"changes\":" + std::to_string(s.changes) + ",\"changedAgo\":" + std::to_string(s.changes ? (now - s.changedAt) / 1000 : 0);
    if (s.dataLen) j += ",\"dataLen\":" + std::to_string(s.dataLen);
    j += ",\"phy\":" + std::to_string(s.phy ? s.phy : 1);
    j += ",\"burst\":" + std::to_string(last) + ",\"burstMax\":" + std::to_string(most) + ",\"full\":" + std::to_string(full);
    j += ",\"pause\":" + std::to_string(worst) + ",\"pauseWhat\":\"" + std::string(cur ? curWhat_ : prevWhat_) + "\"";
    if (d.count) j += ",\"drops\":" + std::to_string(d.count) + ",\"dropWhy\":" + std::to_string(d.reason) + ",\"dropAgo\":" + std::to_string((now - d.at) / 1000) +
                      ",\"dropAfter\":" + std::to_string(d.up / 1000) + (d.interval ? ",\"dropInterval\":" + ms125(d.interval) : std::string());
    j += ",\"stops\":" + std::to_string(rx_.stops) + "}";
    return j;
  }
  static inline Link *self_ = nullptr;
  BLEService svc_;
  RxChar rx_;
  TxChar tx_;
  std::string buf_;
  LinkState st_;
  DropLog drop_;
  btstack_packet_callback_registration_t hciReg_, l2capReg_;
  uint32_t binAt_ = 0, curMs_ = 0, prevMs_ = 0;
  const char *curWhat_ = "", *prevWhat_ = "";
};

}  // namespace blelink
