#!/usr/bin/env python3
"""Put the newest firmware next to the app on the web, for updates over the air:
  ../site/fw/firmware.gz    the firmware image (firmware.bin, which starts at the start of flash), gzipped
  ../site/fw/index.txt      "<fingerprint of firmware.gz> <its size> <firmware id>", then what the release is for: board, flash
                            layout and API level from lib/plotcore/hal.h, and appneeds / works / manual / no from release.txt
  tools/publish_fw.py .pio/build/pico2w/firmware.bin
The fingerprint is the first 16 hex digits of the SHA-256 of the gzipped bytes; the id is the one compiled in (tools/fw_id.py)."""
import gzip
import hashlib
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fw_id import fw_id  # noqa: E402

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(HERE), "site", "fw")

data = open(sys.argv[1], "rb").read()
gz = gzip.compress(data, 9, mtime=0)
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, "firmware.gz"), "wb").write(gz)
hal = open(os.path.join(HERE, "lib", "plotcore", "hal.h")).read()
def define(name):
    m = re.search(r'#define ' + name + r' +"?([^"\s]+)"?', hal)
    if not m:
        sys.exit(f"publish_fw: {name} is not in hal.h")
    return m.group(1)
keys = {}
for raw in open(os.path.join(HERE, "release.txt")):
    t = raw.strip()
    if t and not t.startswith("#"):
        k, _, rest = t.partition(" ")
        keys[k] = rest.strip()
for k in ("appneeds", "works", "manual", "no"):
    if k not in keys:
        sys.exit(f"publish_fw: release.txt has no '{k}' line")
    if k != "appneeds" and "|" not in keys[k]:
        sys.exit(f"publish_fw: release.txt '{k}' needs '<revisions or -> | <words>'")
if int(keys["appneeds"]) > int(define("API_LEVEL")):
    sys.exit("publish_fw: appneeds is above this firmware's API_LEVEL: nothing could take the app")
text = (f"{hashlib.sha256(gz).hexdigest()[:16]} {len(gz)} {fw_id()}\n"
        f"board {define('BOARD_NAME')}\nlayout {define('FLASH_LAYOUT')}\napi {define('API_LEVEL')}\n"
        + "".join(f"{k} {keys[k]}\n" for k in ("appneeds", "works", "manual", "no")))
# when it was published (plotters ignore lines they do not know), and every release's date by id (fw/history.txt), so the app
# can say how old the firmware a plotter runs is
import datetime  # noqa: E402
hist_path = os.path.join(OUT, "history.txt")
hist = open(hist_path).read().splitlines() if os.path.exists(hist_path) else []
dates = dict(l.split(" ", 1) for l in hist if " " in l)
when = dates.get(fw_id()) or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
if fw_id() not in dates:
    hist.append(f"{fw_id()} {when}")
    open(hist_path, "w").write("\n".join(hist) + "\n")
text += f"date {when}\n"
open(os.path.join(OUT, "index.txt"), "w").write(text)
print(f"fw: {len(data) // 1024} KB, {len(gz) // 1024} KB gzipped, id {fw_id()} -> site/fw/")
