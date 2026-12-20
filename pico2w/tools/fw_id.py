#!/usr/bin/env python3
"""Print the build flag that names this firmware: -DFW_ID="<16 hex digits>", a SHA-256 of everything it is built from
(src/, lib/plotcore/ and platformio.ini). The app compares it with the newest firmware's to offer an update.
Called by PlatformIO (build_flags in platformio.ini) and by tools/make_uf2.py."""
import glob
import hashlib
import os

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def fw_id():
    h = hashlib.sha256()
    names = sorted(glob.glob(os.path.join(HERE, "src", "*")) + glob.glob(os.path.join(HERE, "lib", "plotcore", "*")) + [os.path.join(HERE, "platformio.ini")])
    for n in names:
        if os.path.isfile(n):
            h.update(os.path.relpath(n, HERE).encode() + b"\0" + open(n, "rb").read() + b"\0")
    return h.hexdigest()[:16]


if __name__ == "__main__":
    print(f'-DFW_ID=\\"{fw_id()}\\"')
