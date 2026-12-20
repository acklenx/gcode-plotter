// Numbered requests on a line link (Bluetooth): "@#12 GET /api/status" is answered "@#12 200 {...}", so the app can match
// each answer to its request even with several on their way, and an urgent one (Stop) need not wait for the one before it.
// Untagged lines ("@GET /api/status" -> "@200 {...}") work as before.
#pragma once
#include <cstring>
#include <string>

namespace linetag {

// "@#12 GET /api/status" -> id "12", rest "@GET /api/status". Anything else: id empty, rest = line.
inline bool split(const std::string &line, std::string &id, std::string &rest) {
  id.clear();
  if (line.size() > 3 && line[0] == '@' && line[1] == '#') {
    size_t i = 2;
    while (i < line.size() && i < 12 && line[i] >= '0' && line[i] <= '9') i++;
    if (i > 2 && i < line.size() && line[i] == ' ') {
      id = line.substr(2, i - 2);
      rest = "@" + line.substr(i + 1);
      return true;
    }
  }
  rest = line;
  return false;
}

// "@200 {...}" with id "12" -> "@#12 200 {...}"
inline std::string tag(const std::string &id, const std::string &reply) {
  if (id.empty() || reply.empty() || reply[0] != '@') return reply;
  return "@#" + id + " " + reply.substr(1);
}

// A line that must stop the plotter at once: "@POST /api/stop", or the emergency stop G-code M112 as the first line of a
// "@POST /api/gcode" body, with or without a number. Takes a plain buffer: it is called from the Bluetooth context.
inline bool isStop(const char *s, size_t n) {
  while (n && (s[n - 1] == '\r' || s[n - 1] == ' ')) n--;
  if (n > 3 && s[0] == '@' && s[1] == '#') {           // skip the number
    size_t i = 2;
    while (i < n && s[i] >= '0' && s[i] <= '9') i++;
    if (i == 2 || i >= n || s[i] != ' ') return false;
    s += i; n -= i;                                     // now " POST ...": the '@' is gone, the space stands in for it
  } else if (n && s[0] == '@') {
    s += 1; n -= 1;
  } else {
    return false;
  }
  if (n && s[0] == ' ') { s++; n--; }
  static const char stop[] = "POST /api/stop", gc[] = "POST /api/gcode ";
  if (n == sizeof(stop) - 1 && !memcmp(s, stop, n)) return true;
  if (n < sizeof(gc) - 1 + 4 || memcmp(s, gc, sizeof(gc) - 1)) return false;
  const char *b = s + sizeof(gc) - 1;
  size_t m = n - (sizeof(gc) - 1);
  if (!((b[0] == 'M' || b[0] == 'm') && b[1] == '1' && b[2] == '1' && b[3] == '2')) return false;
  return m == 4 || b[4] == ' ' || b[4] == ';' || (b[4] == '\\' && m > 5 && b[5] == 'n');
}
inline bool isStop(const std::string &s) { return isStop(s.data(), s.size()); }

}  // namespace linetag
