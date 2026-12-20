#include "devlog.h"
#include <stdio.h>
#include <string.h>

void DevLog::add(const char *fmt, ...) {
  char buf[WIDTH];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  uint32_t now = hal_.millis();
  uint32_t n = seq_.fetch_add(1) + 1;      // this line's number: no lock, no waiting
  int i = (int)((n - 1) % LINES);
  ms_[i] = now;
  memcpy(text_[i], buf, WIDTH);
  uint32_t d = done_.load();
  while (d < n && !done_.compare_exchange_weak(d, n)) {}
}

static void jesc(std::string &o, const char *s, int max) {      // max: a line caught half written may have lost its end
  o += '"';
  for (int k = 0; k < max && *s; s++, k++) {
    if (*s == '"' || *s == '\\') { o += '\\'; o += *s; }
    else if ((unsigned char)*s < 0x20) o += ' ';
    else o += *s;
  }
  o += '"';
}

std::string DevLog::json(uint32_t since) {
  std::string o;
  uint32_t last = done_.load();
  uint32_t first = last > (uint32_t)LINES ? last - LINES + 1 : 1;
  if (since + 1 > first) first = since + 1;
  o.reserve(64 + (last >= first ? (last - first + 1) * 80 : 0));
  o = "{\"now\":" + std::to_string(hal_.millis()) + ",\"seq\":" + std::to_string(last) + ",\"lines\":[";
  for (uint32_t n = first; n <= last; n++) {
    int i = (int)((n - 1) % LINES);
    if (n != first) o += ',';
    o += "[" + std::to_string(n) + "," + std::to_string(ms_[i]) + ",";
    jesc(o, text_[i], WIDTH - 1);
    o += "]";
  }
  o += "]}";
  return o;
}

std::string secs(uint32_t ms) {
  char b[24];
  snprintf(b, sizeof(b), "%lu.%02lu s", (unsigned long)(ms / 1000), (unsigned long)(ms % 1000 / 10));
  return b;
}
