#!/bin/sh
# Flash the plotter over USB and say which firmware it is running afterwards.
#   pico2w/tools/flash.sh [file.uf2]          (default: penplotter-pico2w.uf2 at the top of the repo)
# Hold BOOTSEL while plugging the Pico in first, so it shows up as the RP2350 drive.
# Afterwards it asks the plotter itself, over the USB serial port, for its firmware id (GET /api/fw) and compares it with the
# id of the firmware in the file (site/fw/index.txt, written by the same build).
here=$(cd "$(dirname "$0")/../.." && pwd)
uf2=${1:-$here/penplotter-pico2w.uf2}
want=$(head -1 "$here/site/fw/index.txt" 2>/dev/null | awk '{print $3}')
[ -f "$uf2" ] || { echo "no such file: $uf2"; exit 1; }

udisksctl mount -b /dev/disk/by-label/RP2350 >/dev/null 2>&1
mnt=$(findmnt -rno TARGET -S LABEL=RP2350)
[ -n "$mnt" ] || { echo "no RP2350 drive: hold BOOTSEL while plugging the Pico in, then run this again"; exit 1; }
before=$(ls /dev/ttyACM* 2>/dev/null)
cp "$uf2" "$mnt/" && sync || { echo "copy failed"; exit 1; }
echo "flashed $(basename "$uf2"); waiting for the plotter to start..."

# the drive goes away and the plotter comes back as a serial port
port=""
for i in $(seq 1 60); do
  sleep 0.5
  for p in /dev/serial/by-id/*Pico* /dev/serial/by-id/*RP2* /dev/ttyACM*; do
    [ -e "$p" ] && { port=$p; break; }
  done
  [ -n "$port" ] && ! findmnt -rno TARGET -S LABEL=RP2350 >/dev/null && break
  port=""
done
[ -n "$port" ] || { echo "the plotter did not come back as a USB serial port within 30 s (unplug it and plug it in again)"; exit 1; }

python3 - "$port" "$want" <<'EOF'
import json, os, sys, termios, time, select
port, want = sys.argv[1], sys.argv[2]
for _ in range(20):                          # the port may take a moment to open
    try:
        fd = os.open(port, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK); break
    except OSError:
        time.sleep(0.5)
else:
    sys.exit(f"cannot open {port} (are you in the dialout group?)")
a = termios.tcgetattr(fd)
a[0] = a[1] = a[3] = 0                       # raw: no echo, no line editing
a[2] = termios.CS8 | termios.CREAD | termios.CLOCAL
a[4] = a[5] = termios.B115200
termios.tcsetattr(fd, termios.TCSANOW, a)
buf, info, end, asked = b"", None, time.time() + 15, 0
while time.time() < end and info is None:
    if time.time() - asked > 1:              # ask again each second until it answers (it may still be starting)
        os.write(fd, b"@GET /api/fw\n"); asked = time.time()
    if select.select([fd], [], [], 0.2)[0]:
        try: buf += os.read(fd, 4096)
        except OSError: pass
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            t = line.decode(errors="replace").strip()
            if t.startswith("@200 {"):
                info = json.loads(t[5:])
os.close(fd)
if info is None:
    sys.exit("the plotter did not answer over USB (older firmware without GET /api/fw, or still starting)")
got = info.get("id", "?")
print(f"running: firmware {got} ({info.get('version','?')}), board {info.get('board','?')}, hardware revision {info.get('hw','?')}, up {info.get('up','?')} s")
if want and got == want:
    print("OK: that is the firmware in the file you flashed")
else:
    print(f"MISMATCH: the file holds firmware {want or '?'}, the plotter runs {got}")
    sys.exit(2)
EOF
