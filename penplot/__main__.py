"""Command line: python3 -m penplot {run,jog,pen,serve} ..."""
import argparse
import sys
import time

from . import config
from .gcode import Interpreter
from .hw import open_hardware
from .motion import Motion, Pen


class Plotter:
    def __init__(self, cfg, dry=False):
        self.cfg = cfg
        self.hw = open_hardware(cfg, dry)
        self.motion = Motion(self.hw, cfg)
        self.pen = Pen(self.hw, cfg)
        self.interp = Interpreter(self.motion, self.pen, cfg)

    def shutdown(self):
        try:
            self.pen.up()
        finally:
            self.motion.release()
            self.hw.close()


def cmd_run(p, args):
    with open(args.file) as f:
        lines = [l.split(";", 1)[0].strip() for l in f]
    lines = [l for l in lines if l]
    start = time.monotonic()
    for i, line in enumerate(lines, 1):
        reply = p.interp.execute(line)
        if not args.quiet or reply.startswith("ERR"):
            print(f"[{100 * i / len(lines):5.1f}%] {line}  ->  {reply}", flush=True)
        if reply.startswith("ERR") and not args.keep_going:
            print("stopped on error (use --keep-going to ignore)")
            return 1
    print(f"done: {len(lines)} commands in {time.monotonic() - start:.0f} s")
    return 0


JOG_HELP = """\
  w / s   Y + / -          a / d   X - / +
  u / j   pen up / down    + / -   double / halve the jog distance
  o       set origin here  h       go to origin
  p       show position    q       quit
  anything starting with G or M is sent as G-code (e.g. G1 X10 Y10 F300)"""


def cmd_jog(p, args):
    jog = args.step
    it = p.interp
    print(JOG_HELP)

    def send(line):
        print(f"  {line}  ->  {it.execute(line)}")

    while True:
        try:
            cmd = input(f"jog {jog:g} mm> ").strip()
        except EOFError:
            break
        low = cmd.lower()
        if not cmd:
            continue
        if low == "q":
            break
        if low in ("w", "s", "a", "d"):
            dx = {"a": -jog, "d": jog}.get(low, 0.0)
            dy = {"s": -jog, "w": jog}.get(low, 0.0)
            send(f"G0 X{it.x + dx:.2f} Y{it.y + dy:.2f}")
        elif low == "u":
            send("M5")
        elif low == "j":
            send("M3")
        elif low == "o":
            send("G92")
        elif low == "h":
            send("G0 X0 Y0")
        elif low == "p":
            send("M114")
        elif low == "+":
            jog *= 2
        elif low == "-":
            jog = max(0.1, jog / 2)
        elif low[0] in "gm":
            send(cmd)
        else:
            print(JOG_HELP)
    return 0


def cmd_pen(p, args):
    pos = args.position.lower()
    if pos == "up":
        p.pen.is_down = True
        p.pen.up()
    elif pos == "down":
        p.pen.down()
    else:
        p.pen.goto(float(pos))
    print(f"servo at {p.pen.angle:g} degrees; holding {args.hold:g} s")
    time.sleep(args.hold)
    return 0


def cmd_serve(p, args):
    from .serve import Server
    if not args.pty and args.tcp is None:
        args.pty = "/tmp/penplotter"
    srv = Server(p.interp, pty_path=args.pty or None, tcp_port=args.tcp)
    if args.pty:
        print(f"virtual serial port: {args.pty}")
    if args.tcp is not None:
        print(f"TCP port: {srv.tcp_port}")
    srv.serve_forever()
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="penplot", description="Pen plotter driver for Raspberry Pi")
    ap.add_argument("-c", "--config", help="path to plotter.toml")
    ap.add_argument("--dry", action="store_true", help="no GPIO: simulate the hardware")
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("run", help="plot a G-code file")
    s.add_argument("file")
    s.add_argument("-q", "--quiet", action="store_true", help="only print errors and the summary")
    s.add_argument("--keep-going", action="store_true", help="continue past unknown commands")
    s.set_defaults(fn=cmd_run)

    s = sub.add_parser("jog", help="move the plotter by hand from the keyboard")
    s.add_argument("--step", type=float, default=1.0, help="jog distance in mm")
    s.set_defaults(fn=cmd_jog)

    s = sub.add_parser("pen", help="move the pen servo: up, down, or an angle")
    s.add_argument("position")
    s.add_argument("--hold", type=float, default=2.0, help="seconds to hold before exiting")
    s.set_defaults(fn=cmd_pen)

    s = sub.add_parser("serve", help="act as the Pico: virtual serial port and/or TCP")
    s.add_argument("--pty", nargs="?", const="/tmp/penplotter", help="virtual serial port path")
    s.add_argument("--tcp", type=int, help="TCP port to listen on")
    s.set_defaults(fn=cmd_serve)

    args = ap.parse_args(argv)
    cfg = config.load(args.config)
    try:
        p = Plotter(cfg, args.dry)
    except ImportError:
        sys.exit("lgpio is not installed: sudo apt install python3-lgpio  (or use --dry)")
    try:
        return args.fn(p, args)
    except KeyboardInterrupt:
        print("\ninterrupted: lifting pen, motors off")
        return 130
    finally:
        p.shutdown()


if __name__ == "__main__":
    sys.exit(main())
