#!/usr/bin/env python3
"""One file to flash: the firmware and the flash file system (the web app's files) in a single UF2.

  tools/make_uf2.py firmware.uf2 littlefs.bin firmware.elf out.uf2

Where the file system starts is read from the firmware's own symbols (_FS_start, set by board_build.filesystem_size).

The file system image is written whole, empty pages included, so nothing of an older file system at that place survives.
Blocks keep the firmware's flags and family; all are numbered again as one file.
"""
import glob
import os
import struct
import subprocess
import sys

MAGIC0, MAGIC1, MAGIC_END = 0x0A324655, 0x9E5D5157, 0x0AB16F30
HDR = "<IIIIIIII"


def blocks(path):
    data = open(path, "rb").read()
    out = []
    for i in range(0, len(data), 512):
        b = data[i:i + 512]
        m0, m1, flags, addr, size, no, total, family = struct.unpack(HDR, b[:32])
        if m0 != MAGIC0 or m1 != MAGIC1 or struct.unpack("<I", b[508:512])[0] != MAGIC_END:
            sys.exit(f"{path}: not a UF2 block at {i}")
        out.append((flags, addr, b[32:32 + size], family))
    return out


def main():
    fw, fsbin, elf, out = sys.argv[1:5]
    nm = sorted(glob.glob(os.path.expanduser("~/.platformio/packages/toolchain-rp2040-earlephilhower/bin/*-nm")))
    if not nm:
        sys.exit("no nm from the Pico toolchain")
    syms = dict(reversed(l.split()[::2]) for l in subprocess.run([nm[0], elf], capture_output=True, text=True, check=True).stdout.splitlines() if len(l.split()) == 3)
    start = int(syms["_FS_start"], 16)
    if int(syms["_FS_end"], 16) - start != os.path.getsize(fsbin):
        sys.exit("the file system image is not the size the firmware expects")
    fwb = blocks(fw)
    flags, family = fwb[0][0], fwb[0][3]
    end_fw = max(a + len(d) for _, a, d, _ in fwb)
    if end_fw > start:
        sys.exit(f"the firmware ({end_fw:#x}) runs into the file system ({start:#x})")
    img = open(fsbin, "rb").read()
    allb = list(fwb) + [(flags, start + o, img[o:o + 256].ljust(256, b"\xff"), family) for o in range(0, len(img), 256)]
    with open(out, "wb") as f:
        for n, (fl, addr, payload, fam) in enumerate(allb):
            head = struct.pack(HDR, MAGIC0, MAGIC1, fl, addr, len(payload), n, len(allb), fam)
            f.write(head + payload.ljust(476, b"\x00") + struct.pack("<I", MAGIC_END))
    print(f"uf2: firmware {len(fwb) * 256 // 1024} KB + file system {len(img) // 1024} KB at {start:#x} -> {out} ({len(allb)} blocks)")


if __name__ == "__main__":
    main()
