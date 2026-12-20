#include "autoupdate.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

namespace {
const char *TRIED = "/upd.txt";      // the id of a firmware handed to the boot loader: if it is not running after the restart, it did not take
std::string hex8(const uint8_t *d) {
  static const char *H = "0123456789abcdef";
  std::string s;
  for (int i = 0; i < 8; i++) { s += H[d[i] >> 4]; s += H[d[i] & 15]; }
  return s;
}
std::string readSmall(Hal &hal, const char *path) {
  long n = hal.fileSize(path);
  if (n <= 0 || n > 256) return "";
  std::string s((size_t)n, '\0');
  if (!hal.fileRead(path, 0, (uint8_t *)&s[0], (uint32_t)n)) return "";
  return s;
}
bool sameFiles(const std::vector<web::File> &a, const std::vector<web::File> &b) {
  if (a.size() != b.size()) return false;
  for (size_t i = 0; i < a.size(); i++)
    if (a[i].fp != b[i].fp || a[i].path != b[i].path || a[i].size != b[i].size || a[i].gz != b[i].gz) return false;
  return true;
}
std::string jesc(const std::string &s) {
  std::string o = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((unsigned char)c < 0x20) o += ' ';
    else o += c;
  }
  return o + "\"";
}
}  // namespace

void AutoUpdate::begin() {
  triedId_ = readSmall(hal_, TRIED);
  while (!triedId_.empty() && (triedId_.back() == '\n' || triedId_.back() == ' ')) triedId_.pop_back();
  if (triedId_ == FW_ID) {             // it took
    hal_.fileRemove(TRIED);
    triedId_.clear();
    result_ = "the new firmware was installed";
  }
}

bool AutoUpdate::startFetch(const std::string &rel, const std::string &file, const std::string &fp, uint32_t size) {
  url_ = hal_.updateBase() + rel;
  intoFile_ = file;
  toText_ = file.empty();
  wantFp_ = fp;
  text_.clear();
  got_ = 0;
  sha_ = web::Sha256();
  int code = hal_.httpOpen(url_.c_str(), length_);
  if (code != 200) {
    if (code > 0) hal_.httpClose();
    result_ = code < 0 ? "could not reach the update site" : "the update site answered " + std::to_string(code) + " for " + rel;
    return false;
  }
  open_ = true;
  if (!toText_ && length_ >= 0 && (uint32_t)length_ != size) { stopFetch(); result_ = "the update site has a different size for " + rel; return false; }
  if (!toText_) hal_.fileRemove(intoFile_.c_str());
  lastByte_ = hal_.millis();
  return true;
}

void AutoUpdate::stopFetch() {
  if (open_) hal_.httpClose();
  open_ = false;
}

int AutoUpdate::pump(uint32_t now) {
  uint8_t buf[2048];
  for (int rounds = 0; rounds < 4; rounds++) {      // at most 8 KB a pass, so the main loop keeps going
    int n = hal_.httpRead(buf, sizeof(buf));
    if (n == 0) break;
    if (n < 0) {                                     // the end
      stopFetch();
      if (length_ >= 0 && got_ != (uint32_t)length_) { result_ = "a download was cut off"; return -1; }
      if (toText_) return 1;
      uint8_t d[32];
      sha_.finish(d);
      if (hex8(d) != wantFp_) { hal_.fileRemove(intoFile_.c_str()); result_ = "a file arrived damaged"; return -1; }
      return 1;
    }
    lastByte_ = now;
    got_ += (uint32_t)n;
    if (!toText_) doneBytes_ += (uint32_t)n;
    if (toText_) {
      if (got_ > 64 * 1024) { stopFetch(); result_ = "the list of files is too long"; return -1; }
      text_.append((const char *)buf, (size_t)n);
    } else {
      sha_.add(buf, (size_t)n);
      if (!hal_.fileWrite(intoFile_.c_str(), buf, (uint32_t)n, got_ != (uint32_t)n)) { stopFetch(); result_ = "the plotter's storage is full"; return -1; }
    }
  }
  if (now - lastByte_ > STALL_MS) { stopFetch(); result_ = "the download stopped"; return -1; }
  return 0;
}

void AutoUpdate::finish(uint32_t now, const std::string &result, bool ok) {
  stopFetch();
  if (!intoFile_.empty() && intoFile_.size() > 5 && intoFile_.compare(intoFile_.size() - 5, 5, ".part") == 0) hal_.fileRemove(intoFile_.c_str());
  intoFile_.clear();
  result_ = result;
  checked_ = true;
  lastAt_ = now;
  nextAt_ = now + (ok ? EVERY_MS : RETRY_MS);
  st_ = IDLE;
  running_manual_ = false;
}

void AutoUpdate::nextFile(uint32_t now) {
  while (needAt_ < need_.size()) {
    const web::File &f = need_[needAt_];
    if (startFetch("www/f/" + f.fp, "/www/f/" + f.fp + ".part", f.fp, f.size)) { st_ = WEB_FILE; return; }
    return finish(now, result_, false);
  }
  std::string j;
  int code = store_.commit(j);
  if (code != 200) return finish(now, "could not switch to the new app: " + j, false);
  appFiles_ = (uint32_t)need_.size();
  appNote_ = "app updated (" + std::to_string(appFiles_) + (appFiles_ == 1 ? " file)" : " files)");
  firmwareStep(now);
}

// the release's own description, read first: is it for this plotter, and may its app be fetched?
void AutoUpdate::releaseDone(uint32_t now, int hwRev) {
  Release r;
  if (!parseRelease(text_, r) || r.size < 1024 || r.size > 1000000) return finish(now, "the release's description could not be read", false);
  rel_ = r;
  haveRel_ = true;
  fit_ = releaseFit(r, BOARD_NAME, FLASH_LAYOUT, hwRev, fitWhy_);
  appNote_ = "app up to date";
  if (r.appNeeds > API_LEVEL || r.appNeeds < 0) {      // its app would not work with this firmware: leave the app as it is
    appNote_ = "app left as it is (the new one needs a newer firmware)";
    return firmwareStep(now);
  }
  if (!startFetch("www/index.txt", "", "", 0)) return finish(now, result_, false);
  st_ = WEB_INDEX;
}

void AutoUpdate::firmwareStep(uint32_t now) {
  const std::string &app = appNote_;
  const std::string id = rel_.id;
  if (id == FW_ID) {
    if (!triedId_.empty()) { hal_.fileRemove(TRIED); triedId_.clear(); }
    return finish(now, app + ", firmware up to date", true);
  }
  if (fit_ == FIT_MANUAL)
    return finish(now, app + "; a new firmware is out that needs setting up by hand on this plotter, so it was not installed: " + fitWhy_, true);
  if (fit_ != FIT_AUTO)
    return finish(now, app + "; the new firmware is not for this plotter: " + fitWhy_, true);
  if (id == triedId_)      // handed over once already and it is not running: do not go round again
    return finish(now, app + "; firmware " + id.substr(0, 8) + " did not install: it needs the USB cable", true);
  fwFp_ = rel_.fp;
  fwId_ = id;
  fwSize_ = (uint32_t)rel_.size;
  if (hal_.fileSize("/fw.gz") == (long)fwSize_) {      // fetched by an earlier look, waiting for a quiet moment: still good?
    web::Sha256 s;
    uint8_t chunk[1024];
    bool ok = true;
    for (uint32_t at = 0; at < fwSize_ && ok;) {
      uint32_t n = fwSize_ - at < sizeof(chunk) ? fwSize_ - at : sizeof(chunk);
      ok = hal_.fileRead("/fw.gz", at, chunk, n);
      s.add(chunk, n);
      at += n;
    }
    uint8_t d[32];
    s.finish(d);
    if (ok && hex8(d) == fwFp_) { result_ = app + "; new firmware ready, to install once the plotter is not in use"; st_ = WAIT_INSTALL; return; }
  }
  hal_.fileRemove("/fw.gz");
  if ((uint64_t)fwSize_ + 32 * 1024 > hal_.fsFree()) return finish(now, app + "; no room for the new firmware", false);
  totalBytes_ += fwSize_;
  if (!startFetch("fw/firmware.gz", "/fw.gz.part", fwFp_, fwSize_)) return finish(now, app + "; " + result_, false);
  result_ = app;
  st_ = FW_FILE;
}

bool AutoUpdate::tick(uint32_t now, bool enabled, bool idle, uint32_t quietMs, int hwRev) {
  bool online = hal_.online();
  if (online && !wasOnline_ && !armed_) { nextAt_ = now + FIRST_MS; armed_ = true; }
  wasOnline_ = online;

  if (st_ == IDLE) {
    bool due = manual_ || (enabled && armed_ && (int32_t)(now - nextAt_) >= 0 && quietMs >= QUIET_MS);
    if (!due || !idle) return false;
    if (!online) {
      if (manual_) { manual_ = false; result_ = "no internet: the plotter needs to be on your home Wi-Fi"; checked_ = true; lastAt_ = now; }
      return false;
    }
    running_manual_ = manual_;
    manual_ = false;
    appFiles_ = 0;
    doneBytes_ = totalBytes_ = 0;
    appNote_.clear();
    if (!startFetch("fw/index.txt", "", "", 0)) { finish(now, result_, false); return false; }
    st_ = FW_INDEX;
    return false;
  }

  if (st_ == WAIT_INSTALL) {
    if (!enabled && !running_manual_) { st_ = IDLE; return false; }
    if (hal_.fileSize("/fw.gz") != (long)fwSize_) { finish(now, "the downloaded firmware went missing", false); return false; }
    if (!idle || quietMs < INSTALL_QUIET_MS) return false;
    std::string id = fwId_ + "\n";
    hal_.fileWrite(TRIED, (const uint8_t *)id.data(), (uint32_t)id.size(), false);
    if (!hal_.installFirmware("/fw.gz")) { hal_.fileRemove(TRIED); finish(now, "this plotter cannot install firmware itself", true); return false; }
    result_ = "installing the new firmware";
    st_ = IDLE;
    return true;
  }

  // downloading. Stop if the plotter is wanted (a drawing, a move, or, unless asked for, any request) or the internet went away
  if (!online) { finish(now, "lost the internet connection; will try again later", false); return false; }
  if (!idle) { finish(now, "stopped: the plotter is in use; will try again later", false); return false; }
  if (!running_manual_ && quietMs < 1000) { finish(now, "stopped: the plotter is in use; will try again later", false); return false; }

  int r = pump(now);
  if (r < 0) { finish(now, result_, false); return false; }
  if (r == 0) return false;
  switch (st_) {
    case WEB_INDEX: {
      std::vector<web::File> v;
      if (!web::parseIndex(text_, v) || v.empty()) { finish(now, "the list of app files could not be read", false); return false; }
      if (sameFiles(v, store_.files())) { firmwareStep(now); return false; }
      std::string j;
      int code = store_.beginUpdate(text_, j, &need_);
      if (code != 200) { finish(now, "could not start the app update: " + j, false); return false; }
      needAt_ = 0;
      for (const web::File &f : need_) totalBytes_ += f.size;
      nextFile(now);
      return false;
    }
    case WEB_FILE: {
      const web::File &f = need_[needAt_];
      hal_.fileRemove(("/www/f/" + f.fp).c_str());
      if (!hal_.fileRename(intoFile_.c_str(), ("/www/f/" + f.fp).c_str())) { finish(now, "could not store an app file", false); return false; }
      intoFile_.clear();
      needAt_++;
      nextFile(now);
      return false;
    }
    case FW_INDEX:
      releaseDone(now, hwRev);
      return false;
    case FW_FILE:
      hal_.fileRemove("/fw.gz");
      if (!hal_.fileRename("/fw.gz.part", "/fw.gz")) { finish(now, "could not store the new firmware", false); return false; }
      intoFile_.clear();
      result_ += "; new firmware ready, to install once the plotter is not in use";
      checked_ = true;
      lastAt_ = now;
      nextAt_ = now + EVERY_MS;
      st_ = WAIT_INSTALL;
      return false;
    default:
      return false;
  }
}

std::string AutoUpdate::json(uint32_t now, bool enabled) const {
  static const char *NAMES[] = {"idle", "checking the app", "fetching the app", "reading the release", "fetching the firmware", "firmware waiting"};
  std::string j = std::string("{\"on\":") + (enabled ? "true" : "false") + ",\"online\":" + (hal_.online() ? "true" : "false") +
                  ",\"state\":\"" + NAMES[st_] + "\",\"busy\":" + (busy() ? "true" : "false") + ",\"result\":" + jesc(result_) +
                  ",\"ago\":" + (checked_ ? std::to_string((now - lastAt_) / 1000) : "-1") +
                  ",\"next\":" + (enabled && armed_ ? std::to_string((int32_t)(nextAt_ - now) > 0 ? (nextAt_ - now) / 1000 : 0) : "-1") +
                  ",\"done\":" + std::to_string(doneBytes_) + ",\"total\":" + std::to_string(totalBytes_) +
                  ",\"waiting\":" + (st_ == WAIT_INSTALL ? jesc(fwId_.substr(0, 8)) : "null") + ",\"base\":" + jesc(hal_.updateBase()) +
                  ",\"fit\":" + (haveRel_ ? jesc(fitName(fit_)) : "null") + ",\"why\":" + jesc(haveRel_ ? fitWhy_ : "") + "}";
  return j;
}
