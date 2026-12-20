#include "release.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace {
std::string trim(const std::string &s) {
  size_t a = s.find_first_not_of(" \t\r"), b = s.find_last_not_of(" \t\r");
  return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}
void group(const std::string &rest, Release::Group &g) {
  size_t bar = rest.find('|');
  std::string revs = trim(rest.substr(0, bar));
  g.note = bar == std::string::npos ? "" : trim(rest.substr(bar + 1));
  g.revs.clear();
  if (revs == "-") return;
  const char *p = revs.c_str();
  while (*p) {
    char *end;
    long v = strtol(p, &end, 10);
    if (end == p) break;
    if (v > 0 && v < 256) g.revs.push_back((int)v);
    p = end;
    while (*p == ',' || *p == ' ') p++;
  }
}
bool has(const Release::Group &g, int rev) {
  for (int r : g.revs) if (r == rev) return true;
  return false;
}
}  // namespace

bool parseRelease(const std::string &text, Release &out) {
  out = Release();
  size_t pos = 0;
  bool first = true;
  while (pos < text.size()) {
    size_t e = text.find('\n', pos);
    if (e == std::string::npos) e = text.size();
    std::string line = trim(text.substr(pos, e - pos));
    pos = e + 1;
    if (first) {
      char fp[24] = "", id[40] = "";
      unsigned long size = 0;
      if (sscanf(line.c_str(), "%20s %lu %36s", fp, &size, id) != 3 || strlen(fp) != 16) return false;
      out.fp = fp;
      out.size = size;
      out.id = id;
      first = false;
      continue;
    }
    if (line.empty() || line[0] == '#') continue;
    size_t sp = line.find(' ');
    std::string key = line.substr(0, sp), rest = sp == std::string::npos ? "" : trim(line.substr(sp + 1));
    if (key == "board") out.board = rest;
    else if (key == "layout") out.layout = atoi(rest.c_str());
    else if (key == "api") out.api = atoi(rest.c_str());
    else if (key == "appneeds") out.appNeeds = atoi(rest.c_str());
    else if (key == "works") group(rest, out.works);
    else if (key == "manual") group(rest, out.manual);
    else if (key == "no") group(rest, out.no);
  }
  return !first;
}

Fit releaseFit(const Release &r, const char *board, int layout, int hwRev, std::string &why) {
  if (r.board != board) { why = "it is for " + (r.board.empty() ? std::string("an unnamed board") : r.board) + ", not this plotter's " + board; return FIT_BOARD; }
  if (r.layout != layout) { why = "it changes how the plotter's flash is laid out: flash it with the USB cable"; return FIT_LAYOUT; }
  if (has(r.no, hwRev)) { why = r.no.note; return FIT_NO; }
  if (has(r.works, hwRev)) { why = r.works.note; return FIT_AUTO; }
  if (has(r.manual, hwRev)) { why = r.manual.note; return FIT_MANUAL; }
  why = "it does not list hardware revision " + std::to_string(hwRev);
  return FIT_NO;
}

const char *fitName(Fit f) {
  switch (f) {
    case FIT_AUTO: return "works";
    case FIT_MANUAL: return "manual";
    case FIT_BOARD: return "board";
    case FIT_LAYOUT: return "layout";
    default: return "no";
  }
}
