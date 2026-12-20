#include "webstore.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace web {

static std::string jstr(const char *s) {      // a JSON string (paths here are plain ASCII without quotes)
  std::string o = "\"";
  for (; *s; s++) { if (*s == '"' || *s == '\\') o += '\\'; if ((unsigned char)*s >= 32) o += *s; }
  return o + "\"";
}

// ---------- SHA-256 (FIPS 180-4) ----------
static const uint32_t K[64] = {
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
static inline uint32_t ror(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
Sha256::Sha256() {
  static const uint32_t H0[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  memcpy(h, H0, sizeof(h));
}
void Sha256::block(const uint8_t *p) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[i * 4] << 24 | (uint32_t)p[i * 4 + 1] << 16 | (uint32_t)p[i * 4 + 2] << 8 | p[i * 4 + 3];
  for (int i = 16; i < 64; i++) {
    uint32_t s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >> 3), s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }
  uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
  for (int i = 0; i < 64; i++) {
    uint32_t t1 = k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
    uint32_t t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
    k = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}
void Sha256::add(const uint8_t *p, size_t n) {
  while (n) {
    size_t at = len % 64, take = 64 - at < n ? 64 - at : n;
    memcpy(buf + at, p, take);
    len += take; p += take; n -= take;
    if (len % 64 == 0) block(buf);
  }
}
void Sha256::finish(uint8_t out[32]) {
  uint64_t bits = len * 8;
  uint8_t pad = 0x80, zero = 0;
  add(&pad, 1);
  while (len % 64 != 56) add(&zero, 1);
  uint8_t l[8];
  for (int i = 0; i < 8; i++) l[i] = (uint8_t)(bits >> (56 - 8 * i));
  add(l, 8);
  for (int i = 0; i < 8; i++) { out[i * 4] = h[i] >> 24; out[i * 4 + 1] = h[i] >> 16; out[i * 4 + 2] = h[i] >> 8; out[i * 4 + 3] = h[i]; }
}
static std::string hex8(const uint8_t d[32]) {
  static const char *X = "0123456789abcdef";
  std::string s;
  for (int i = 0; i < 8; i++) { s += X[d[i] >> 4]; s += X[d[i] & 15]; }
  return s;
}
std::string fingerprint(const uint8_t *p, size_t n) {
  Sha256 s;
  s.add(p, n);
  uint8_t d[32];
  s.finish(d);
  return hex8(d);
}

bool base64Decode(const std::string &in, std::string &out) {
  out.clear();
  out.reserve(in.size() * 3 / 4);
  uint32_t acc = 0;
  int bits = 0;
  for (char c : in) {
    int v;
    if (c >= 'A' && c <= 'Z') v = c - 'A';
    else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
    else if (c >= '0' && c <= '9') v = c - '0' + 52;
    else if (c == '+') v = 62;
    else if (c == '/') v = 63;
    else if (c == '=') break;
    else if (c == ' ' || c == '\r' || c == '\n') continue;
    else return false;
    acc = acc << 6 | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; out += (char)(acc >> bits & 0xff); }
  }
  return true;
}

static bool okFp(const std::string &s) {
  if (s.size() != 16) return false;
  for (char c : s) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}
static bool okPath(const std::string &p) {
  return p.size() > 1 && p.size() < 120 && p[0] == '/' && p.find("..") == std::string::npos && p.find(' ') == std::string::npos;
}
bool parseIndex(const std::string &text, std::vector<File> &out) {
  out.clear();
  size_t pos = 0;
  while (pos < text.size()) {
    size_t e = text.find('\n', pos);
    if (e == std::string::npos) e = text.size();
    std::string line = text.substr(pos, e - pos);
    pos = e + 1;
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.empty()) continue;
    char fp[24], path[160];
    unsigned long size;
    int gz;
    if (sscanf(line.c_str(), "%20s %lu %d %150s", fp, &size, &gz, path) != 4) return false;
    File f;
    f.fp = fp; f.size = (uint32_t)size; f.gz = gz != 0; f.path = path;
    if (!okFp(f.fp) || !okPath(f.path) || size > 4000000) return false;
    out.push_back(f);
  }
  return true;
}

const char *mimeFor(const std::string &path) {
  size_t d = path.rfind('.');
  std::string e = d == std::string::npos ? "" : path.substr(d);
  if (e == ".html") return "text/html; charset=utf-8";
  if (e == ".css") return "text/css; charset=utf-8";
  if (e == ".js") return "text/javascript; charset=utf-8";
  if (e == ".json") return "application/json";
  if (e == ".webmanifest") return "application/manifest+json";
  if (e == ".svg") return "image/svg+xml";
  if (e == ".png") return "image/png";
  if (e == ".txt" || e == ".gcode") return "text/plain; charset=utf-8";
  if (e == ".woff2") return "font/woff2";
  if (e == ".gz") return "application/gzip";
  return "application/octet-stream";
}

// ---------- the store ----------
static std::string readAll(Hal &hal, const char *path) {
  long n = hal.fileSize(path);
  if (n <= 0 || n > 200000) return "";
  std::string s((size_t)n, '\0');
  if (!hal.fileRead(path, 0, (uint8_t *)&s[0], (uint32_t)n)) return "";
  return s;
}
static std::string indexText(const std::vector<File> &v) {
  std::string t;
  for (const File &f : v) t += f.fp + " " + std::to_string(f.size) + " " + (f.gz ? "1" : "0") + " " + f.path + "\n";
  return t;
}

void Store::begin() {
  if (!parseIndex(readAll(hal_, "/www/index.txt"), files_)) files_.clear();
  std::vector<File> p;
  if (parseIndex(readAll(hal_, "/www/new.txt"), p)) pending_ = p;      // an update that was under way when the plotter restarted
}

const File *Store::find(const std::string &path) const {
  for (const File &f : files_) if (f.path == path) return &f;
  return nullptr;
}

bool Store::have(const File &f) const { return hal_.fileSize(blobPath(f).c_str()) == (long)f.size; }

int Store::list(std::string &json) {
  json = "{\"free\":" + std::to_string(hal_.fsFree()) + ",\"total\":" + std::to_string(hal_.fsTotal()) + ",\"files\":[";
  for (size_t i = 0; i < files_.size(); i++) json += std::string(i ? "," : "") + "[" + jstr(files_[i].path.c_str()) + ",\"" + files_[i].fp + "\"," + std::to_string(files_[i].size) + "]";
  json += "]}";
  return 200;
}

int Store::beginUpdate(const std::string &index, std::string &json, std::vector<File> *needOut) {
  std::vector<File> v;
  if (!parseIndex(index, v) || v.empty()) { json = "{\"error\":\"the list of files could not be read\"}"; return 400; }
  bool hasIndex = false;
  for (const File &f : v) hasIndex |= f.path == "/index.html";
  if (!hasIndex) { json = "{\"error\":\"the list has no index.html\"}"; return 400; }
  // what is still to come: each fingerprint once, and only those not stored whole already
  std::vector<std::string> need;
  if (needOut) needOut->clear();
  uint64_t bytes = 0;
  for (const File &f : v) {
    bool dup = false;
    for (const std::string &n : need) dup |= n == f.fp;
    if (dup || have(f)) continue;
    need.push_back(f.fp);
    if (needOut) needOut->push_back(f);
    bytes += f.size;
  }
  // room for the new files next to the old ones (the old go only once the new index is in place), and some to spare
  uint32_t freeB = hal_.fsFree();
  if (bytes + 64 * 1024 > freeB) {
    json = "{\"error\":\"not enough room on the plotter\",\"need\":" + std::to_string(bytes) + ",\"free\":" + std::to_string(freeB) + "}";
    return 507;
  }
  std::string text = indexText(v);
  if (!hal_.fileWrite("/www/new.txt", (const uint8_t *)text.data(), text.size(), false)) { json = "{\"error\":\"cannot write to storage\"}"; return 500; }
  pending_ = v;
  json = "{\"need\":[";
  for (size_t i = 0; i < need.size(); i++) json += std::string(i ? "," : "") + "\"" + need[i] + "\"";
  json += "],\"bytes\":" + std::to_string(bytes) + "}";
  return 200;
}

int putPiece(Hal &hal, const std::string &part, const std::string &whole, const std::string &fp, uint32_t size, uint32_t off,
             const std::string &b64, std::string &json) {
  std::string data;
  if (!base64Decode(b64, data)) { json = "{\"error\":\"bad base64\"}"; return 400; }
  long have = off == 0 ? 0 : hal.fileSize(part.c_str());
  if (have != (long)off) { json = "{\"error\":\"out of order\",\"have\":" + std::to_string(have < 0 ? 0 : have) + "}"; return 409; }
  if (off + data.size() > size) { json = "{\"error\":\"longer than the file\"}"; return 400; }
  if (!hal.fileWrite(part.c_str(), (const uint8_t *)data.data(), data.size(), off != 0)) { json = "{\"error\":\"storage full\"}"; return 507; }
  uint32_t got = off + data.size();
  if (got < size) { json = "{\"ok\":true,\"have\":" + std::to_string(got) + "}"; return 200; }
  // whole: check it against its fingerprint before it counts
  Sha256 s;
  uint8_t chunk[1024];
  for (uint32_t at = 0; at < size;) {
    uint32_t n = size - at < sizeof(chunk) ? size - at : sizeof(chunk);
    if (!hal.fileRead(part.c_str(), at, chunk, n)) { json = "{\"error\":\"cannot read it back\"}"; return 500; }
    s.add(chunk, n);
    at += n;
  }
  uint8_t d[32];
  s.finish(d);
  if (hex8(d) != fp) { hal.fileRemove(part.c_str()); json = "{\"error\":\"the file arrived damaged: send it again\"}"; return 422; }
  hal.fileRemove(whole.c_str());
  if (!hal.fileRename(part.c_str(), whole.c_str())) { json = "{\"error\":\"cannot store it\"}"; return 500; }
  json = "{\"ok\":true,\"done\":true}";
  return 200;
}

int Store::put(const std::string &fp, uint32_t off, const std::string &b64, std::string &json) {
  const File *f = nullptr;
  for (const File &p : pending_) if (p.fp == fp) { f = &p; break; }
  if (!f) { json = "{\"error\":\"that file is not in the update\"}"; return 409; }
  return putPiece(hal_, "/www/f/" + fp + ".part", "/www/f/" + fp, fp, f->size, off, b64, json);
}

int Store::commit(std::string &json) {
  if (pending_.empty()) { json = "{\"error\":\"no update under way\"}"; return 409; }
  std::string missing;
  for (const File &f : pending_) if (!have(f)) { missing = f.path; break; }
  if (!missing.empty()) { json = "{\"error\":\"a file is still missing\",\"path\":" + jstr(missing.c_str()) + "}"; return 409; }
  // replaces the old index in one step
  if (!hal_.fileRename("/www/new.txt", "/www/index.txt")) { json = "{\"error\":\"cannot switch to the new files\"}"; return 500; }
  files_ = pending_;
  pending_.clear();
  // delete what nothing refers to any more
  std::vector<std::string> names;
  hal_.fileList("/www/f", names);
  int removed = 0;
  for (const std::string &n : names) {
    bool used = false;
    for (const File &f : files_) used |= n == f.fp;
    if (!used && hal_.fileRemove(("/www/f/" + n).c_str())) removed++;
  }
  json = "{\"ok\":true,\"files\":" + std::to_string(files_.size()) + ",\"removed\":" + std::to_string(removed) + ",\"free\":" + std::to_string(hal_.fsFree()) + "}";
  return 200;
}

}  // namespace web
