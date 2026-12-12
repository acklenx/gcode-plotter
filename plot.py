#!/usr/bin/env python3
"""Send a G-code file to the pen plotter, one line at a time, waiting for each move.

    python plot.py drawing.gcode
    python plot.py drawing.gcode -p /dev/ttyACM1

Ctrl-C stops after the current move and lifts the pen.
Needs pyserial (CachyOS/Arch: sudo pacman -S python-pyserial).
"""
import argparse
import glob
import sys
import time

import serial


def find_port():
    ports = sorted(glob.glob("/dev/ttyACM*"))
    if not ports:
        sys.exit("No /dev/ttyACM* port found. Is the Pico plugged in and running the firmware?")
    return ports[0]


class Plotter:
    def __init__(self, port, timeout):
        self.ser = serial.Serial(port, 115200, timeout=timeout)
        time.sleep(0.3)
        self.ser.reset_input_buffer()          # drop the banner or stale replies

    def send(self, line):
        self.ser.write((line + "\n").encode())
        self.ser.flush()
        reply = self.ser.readline().decode("utf-8", "ignore").strip()
        if not reply:
            raise TimeoutError(f"no reply to: {line}")
        return reply


def main():
    ap = argparse.ArgumentParser(description="Send a G-code file to the pen plotter")
    ap.add_argument("file")
    ap.add_argument("-p", "--port", help="serial port (default: first /dev/ttyACM*)")
    ap.add_argument("-q", "--quiet", action="store_true", help="show a progress line instead of every command")
    ap.add_argument("--timeout", type=float, default=300, help="seconds to wait for one move (default 300)")
    args = ap.parse_args()

    with open(args.file) as f:
        lines = [l.split(";", 1)[0].strip() for l in f]
    lines = [l for l in lines if l]
    if not lines:
        sys.exit("No G-code in that file.")

    port = args.port or find_port()
    plotter = Plotter(port, args.timeout)
    print(f"{len(lines)} commands -> {port}")
    start = time.monotonic()
    errors = 0
    try:
        for i, line in enumerate(lines, 1):
            reply = plotter.send(line)
            bad = reply.startswith("ERR")
            errors += bad
            if args.quiet and not bad:
                print(f"\r{i}/{len(lines)}  {100 * i // len(lines)}%", end="", flush=True)
            else:
                print(f"{'' if not args.quiet else chr(10)}[{i}/{len(lines)}] {line}  ->  {reply}")
    except KeyboardInterrupt:
        print("\nStopping: waiting for the current move, then lifting the pen...")
        plotter.ser.timeout = args.timeout
        plotter.ser.readline()                 # reply to the move in progress
        print("  M5  ->", plotter.send("M5"))
        return 130
    except TimeoutError as e:
        print(f"\n{e}")
        return 1
    mins, secs = divmod(int(time.monotonic() - start), 60)
    print(f"{chr(10) if args.quiet else ''}Done in {mins} min {secs} s" + (f", {errors} commands rejected" if errors else ""))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
