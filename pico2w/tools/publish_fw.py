#!/usr/bin/env python3
"""Put the newest firmware next to the app on the web, for updates over the air:
  ../site/fw/firmware.gz    the firmware image (firmware.bin, which starts at the start of flash), gzipped
  ../site/fw/index.txt      "<fingerprint of firmware.gz> <its size> <firmware id>"
  tools/publish_fw.py .pio/build/pico2w/firmware.bin
The fingerprint is the first 16 hex digits of the SHA-256 of the gzipped bytes; the id is the one compiled in (tools/fw_id.py)."""
import gzip
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fw_id import fw_id  # noqa: E402

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(HERE), "site", "fw")

data = open(sys.argv[1], "rb").read()
gz = gzip.compress(data, 9, mtime=0)
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, "firmware.gz"), "wb").write(gz)
line = f"{hashlib.sha256(gz).hexdigest()[:16]} {len(gz)} {fw_id()}\n"
open(os.path.join(OUT, "index.txt"), "w").write(line)
print(f"fw: {len(data) // 1024} KB, {len(gz) // 1024} KB gzipped, id {fw_id()} -> site/fw/")
