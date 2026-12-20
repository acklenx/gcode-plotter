// The web app's files, kept in the plotter's flash file system (not in the firmware), so they can be updated on their own,
// file by file, over Wi-Fi, Bluetooth or USB.
//
// Each file is stored under its fingerprint (the first 16 hex digits of the SHA-256 of the bytes as stored, gzipped or not):
//   /www/f/<fingerprint>      the bytes
//   /www/index.txt            one line per file: "<fingerprint> <size> <gzip 0|1> <path>"
// An update sends the new index, then only the files whose fingerprints the plotter does not have, each checked against its
// fingerprint, then switches to the new index in one step and deletes files nothing refers to any more. Until that step the old
// app is served whole, so an update that stops half way changes nothing.
#pragma once
#include <stdint.h>
#include <string>
#include <vector>
#include "hal.h"

namespace web {

struct File { std::string fp, path; uint32_t size = 0; bool gz = false; };

// SHA-256 of data, as the first 16 hex digits (what a fingerprint is)
struct Sha256 {
  uint32_t h[8];
  uint8_t buf[64];
  uint64_t len = 0;
  Sha256();
  void add(const uint8_t *p, size_t n);
  void finish(uint8_t out[32]);
 private:
  void block(const uint8_t *p);
};
std::string fingerprint(const uint8_t *p, size_t n);
bool base64Decode(const std::string &in, std::string &out);
bool parseIndex(const std::string &text, std::vector<File> &out);     // false: a line it cannot read
// One base64 piece of a file being received into part (in order, from offset 0). When the last piece is in, the whole is checked
// against fp and renamed to whole. Returns an HTTP-style code and a JSON body ({"ok":true,"have":n} or {"ok":true,"done":true}).
int putPiece(Hal &hal, const std::string &part, const std::string &whole, const std::string &fp, uint32_t size, uint32_t off,
             const std::string &b64, std::string &json);
const char *mimeFor(const std::string &path);

class Store {
 public:
  explicit Store(Hal &hal) : hal_(hal) {}
  void begin();                                       // reads the index
  const File *find(const std::string &path) const;   // nullptr: no such file (or no app installed)
  std::string blobPath(const File &f) const { return "/www/f/" + f.fp; }
  bool installed() const { return !files_.empty(); }
  const std::vector<File> &files() const { return files_; }

  // the update, as HTTP-style answers: code and a JSON body
  int list(std::string &json);                                                   // GET /api/web
  int beginUpdate(const std::string &index, std::string &json, std::vector<File> *need = nullptr);   // POST /api/web/begin (need: the files still to come)
  int put(const std::string &fp, uint32_t off, const std::string &b64, std::string &json);   // POST /api/web/put
  int commit(std::string &json);                                                 // POST /api/web/commit

 private:
  Hal &hal_;
  std::vector<File> files_;        // what is served
  std::vector<File> pending_;      // the index being installed
  bool have(const File &f) const;  // the file is stored whole
};

}  // namespace web
