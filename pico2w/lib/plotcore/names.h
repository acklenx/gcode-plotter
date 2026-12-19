// A name for each plotter, so several can be told apart: on the same network, and by the Wi-Fi network each one puts up.
// It is worked out from something only that board has (its chip's serial number), so a board gets the same name every time,
// and nobody has to think one up. It can be changed under Settings, Wi-Fi.
#pragma once
#include <string>
#include <stdint.h>

static const char *const NAME_FIRST[] = {"Brave", "Bright", "Calm", "Clever", "Cosmic", "Daring", "Eager", "Fuzzy", "Gentle", "Happy", "Jolly", "Lucky",
                                         "Mighty", "Nimble", "Proud", "Quick", "Quiet", "Rapid", "Shiny", "Silly", "Snappy", "Speedy", "Sunny", "Swift",
                                         "Tidy", "Tiny", "Turbo", "Wild", "Wise", "Witty", "Zany", "Zippy"};
static const char *const NAME_SECOND[] = {"Badger", "Beaver", "Bison", "Cobra", "Comet", "Condor", "Dingo", "Dragon", "Eagle", "Falcon", "Ferret", "Gecko",
                                          "Heron", "Koala", "Lemur", "Llama", "Lynx", "Moose", "Newt", "Ocelot", "Orca", "Otter", "Panda", "Puffin",
                                          "Rabbit", "Raven", "Robin", "Rocket", "Tiger", "Turtle", "Walrus", "Yak"};
static const char DEFAULT_NAME[] = "Pen Plotter";      // what every plotter was called before it had a name of its own

// "Brave Otter" and the like: 1024 of them. An empty id (no chip to ask) gives the old name.
inline std::string plotterName(const std::string &id) {
  if (id.empty()) return DEFAULT_NAME;
  uint32_t h = 2166136261u;
  for (unsigned char c : id) { h ^= c; h *= 16777619u; }
  h ^= h >> 15;
  return std::string(NAME_FIRST[h & 31]) + " " + NAME_SECOND[(h >> 5) & 31];
}
// The name as a network host name: lower case, letters and digits, the rest as single dashes, and always beginning with "penplotter"
// ("penplotter-brave-otter"), so that in a router's list of devices, or anywhere else it shows up, it is plainly a pen plotter (the owner, 2026-12-19)
inline std::string hostSlug(const std::string &name) {
  std::string s;
  for (unsigned char c : name) {
    if (c >= 'A' && c <= 'Z') c = (unsigned char)(c + 32);
    if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) s += (char)c;
    else if (!s.empty() && s.back() != '-') s += '-';
  }
  while (!s.empty() && s.back() == '-') s.pop_back();
  if (s.empty() || s == "pen-plotter" || s == "penplotter") return "penplotter";
  if (s.compare(0, 10, "penplotter") != 0) s = "penplotter-" + s;
  if (s.size() > 31) s.resize(31);
  while (!s.empty() && s.back() == '-') s.pop_back();
  return s;
}
// The password of the plotter's own network, or "" for none. It has none unless one was chosen (the owner, 2026-12-19: with 15 seconds to join,
// a password to type is what stops people). "penplotter" was the password every plotter had until then: it counts as none, so plotters that
// are already set up open as well. A chosen one must be 8 characters or more (the rule for Wi-Fi passwords).
static const char OLD_AP_PASS[] = "penplotter";
inline std::string apPassword(const char *set) {
  std::string p = set ? set : "";
  return p.size() < 8 || p == OLD_AP_PASS ? "" : p;
}
// The name of the Wi-Fi network the plotter puts up: "PenPlotter Brave Otter". Always begins with PenPlotter, so it can be found in a list.
inline std::string apName(const std::string &name) {
  std::string low;
  for (unsigned char c : name) if (c != ' ') low += (char)(c >= 'A' && c <= 'Z' ? c + 32 : c);
  std::string n = name.empty() || name == DEFAULT_NAME ? "PenPlotter" : low.compare(0, 10, "penplotter") == 0 ? name : "PenPlotter " + name;      // a name that says PenPlotter itself is not given it twice
  if (n.size() > 32) n.resize(32);
  return n;
}
