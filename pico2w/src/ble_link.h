// Bluetooth LE link: the same "@METHOD path body" lines as the USB cable, so a phone can drive the plotter
// from the installed web app (Chrome's Web Bluetooth) while staying on its own Wi-Fi or mobile data.
//
// The service is the common "Nordic UART" layout, so any BLE terminal app can talk to it too:
//   6E400002 (write)   phone -> plotter: request bytes, cut into lines on '\n'
//   6E400003 (notify)  plotter -> phone: reply lines, sent one packet at a time
// The library's own BLEServiceUART is not used: it overwrites the value it is still waiting to send, so a reply longer
// than one packet loses pieces. TxChar keeps the whole reply and sends the next piece only when the radio has taken
// the last one.
//
// Writes may come with or without response (the app sends without, so a request is not held up by one round trip per
// packet); the queue holds 8 KB and the app sends one request at a time, under 1 KB.
// Writes are taken as they come (the library ignores write offsets), so the app keeps each write within one packet.
// It asks how big that is with the line "@MTU", answered here, not by the controller.
#pragma once
#include <BLE.h>
#include <btstack.h>
#include <BluetoothLock.h>
#include <LocklessQueue.h>
#include <string>

namespace blelink {

static const char *SVC = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
static const char *RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";
static const char *TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";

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
    kick();
  }
  uint16_t mtu() {
    BluetoothLock lock;
    return con_handle ? att_server_get_mtu(con_handle) : 23;
  }
  bool connected() { return con_handle != 0; }
  // Ask the phone for a short connection interval (7.5 to 15 ms instead of Android's usual 30 to 50): every packet waits for
  // the next connection event, so this sets how fast short requests are answered. Asked once, a moment after connecting,
  // when the phone has finished its own setting up. The phone may say no; nothing else depends on it.
  void askFast() {
    if (fastAsked_ || !con_handle) return;               // the usual case: no lock taken
    BluetoothLock lock;
    if (con_handle && !fastAsked_ && millis() - connectedAt_ > 1500) {
      fastAsked_ = true;
      gap_request_connection_parameter_update(con_handle, 6, 12, 0, 300);
    }
  }

protected:
  void setConHandle(uint16_t c) override {
    BLECharacteristic::setConHandle(c);
    connectedAt_ = millis();
    fastAsked_ = false;
  }
  void disconnected() override {
    BLECharacteristic::disconnected();
    out_.clear();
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
    size_t room = att_server_get_mtu(t->con_handle) - 3;
    // as many packets as the radio will take now: several fit in one connection event
    for (int k = 0; k < 8 && !t->out_.empty(); k++) {
      if (k && !att_server_can_send_packet_now(t->con_handle)) break;
      size_t n = t->out_.size() < room ? t->out_.size() : room;
      if (att_server_notify(t->con_handle, t->_valueHandle, (uint8_t *)t->out_.data(), n) != 0) break;
      t->out_.erase(0, n);
    }
    t->kick();                                             // more to go (or the radio was busy): ask again
  }
  btstack_context_callback_registration_t reg_;
  std::string out_;
  bool pending_ = false;
  bool fastAsked_ = false;
  uint32_t connectedAt_ = 0;
};

// Phone -> plotter: bytes go into a queue the main loop drains, like Serial.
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

private:
  void onWrite(BLECharacteristic *c) override {
    const uint8_t *d = (const uint8_t *)c->valueData();
    for (size_t i = 0; i < c->valueLen(); i++)
      if (!q_.write(d[i])) over_ = true;
  }
  LocklessQueue<uint8_t> q_;
  volatile bool over_ = false;
};

class Link {
public:
  Link() : svc_(BLEUUID(SVC)) {
    svc_.addCharacteristic(&rx_);
    svc_.addCharacteristic(&tx_);
  }
  // name: what the phone's list shows, e.g. "PenPlotter Brave Otter"
  void begin(const std::string &name) {
    BLE.begin(String(name.c_str()));
    BLE.server()->addService(&svc_);
    BLE.startAdvertising(false);       // name only: a 128-bit service id would leave room for 8 letters of it
  }
  // handle(line) -> reply line for "@..." requests; called from the main loop
  template <typename F> void poll(F handle) {
    tx_.askFast();
    int c;
    while ((c = rx_.read()) >= 0) {
      if (c == '\n' || c == '\r') {
        if (!buf_.empty()) {
          if (buf_ == "@MTU") tx_.send("@200 {\"mtu\":" + std::to_string(tx_.mtu()) + "}\n");
          else if (buf_[0] == '@') tx_.send(handle(buf_) + "\n");
          else tx_.send("ERR only @ requests over Bluetooth\n");
        }
        buf_.clear();
      } else if (buf_.size() < 6000) {
        buf_ += (char)c;
      }
    }
    if (rx_.overflowed()) { buf_.clear(); tx_.send("@413 {\"error\":\"request too large\"}\n"); }
  }
  bool connected() { return tx_.connected(); }

private:
  BLEService svc_;
  RxChar rx_;
  TxChar tx_;
  std::string buf_;
};

}  // namespace blelink
