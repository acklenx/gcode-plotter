"""Expose the plotter as a virtual serial port (PTY) and/or a TCP port.

Both speak the firmware's line protocol: one G-code line in, one reply out.
The PTY lets the original host script talk to the Pi as if it were the Pico.
"""
import os
import select
import socket
import tty

from .gcode import BANNER


class Server:
    def __init__(self, interp, pty_path=None, tcp_port=None, log=print):
        self.interp = interp
        self.log = log
        self.pty_path = pty_path
        self.master = self.slave = None
        self.listener = None
        self.clients = {}       # socket -> bytearray buffer
        self.pty_buf = bytearray()
        self._stop_r, self._stop_w = os.pipe()
        if pty_path:
            self.master, self.slave = os.openpty()   # slave kept open: no EIO between clients
            tty.setraw(self.slave)
            if os.path.islink(pty_path):
                os.unlink(pty_path)
            os.symlink(os.ttyname(self.slave), pty_path)
            os.write(self.master, (BANNER + "\n").encode())
        if tcp_port is not None:
            self.listener = socket.socket()
            self.listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self.listener.bind(("0.0.0.0", tcp_port))
            self.listener.listen(1)
            self.tcp_port = self.listener.getsockname()[1]

    def stop(self):
        os.write(self._stop_w, b"x")

    def close(self):
        for c in list(self.clients):
            c.close()
        if self.listener:
            self.listener.close()
        if self.master is not None:
            os.close(self.master)
            os.close(self.slave)
            if os.path.islink(self.pty_path):
                os.unlink(self.pty_path)
        os.close(self._stop_r)
        os.close(self._stop_w)

    def _lines(self, buf):
        while True:
            i = min((j for j in (buf.find(b"\n"), buf.find(b"\r")) if j >= 0), default=-1)
            if i < 0:
                return
            line = buf[:i].decode("utf-8", "ignore").strip()
            del buf[: i + 1]
            if line:
                yield line

    def _run(self, line):
        reply = self.interp.execute(line)
        self.log(f"{line}  ->  {reply}")
        return (reply + "\n").encode()

    def serve_forever(self):
        try:
            while True:
                fds = [self._stop_r] + list(self.clients)
                if self.master is not None:
                    fds.append(self.master)
                if self.listener:
                    fds.append(self.listener)
                ready, _, _ = select.select(fds, [], [])
                for fd in ready:
                    if fd == self._stop_r:
                        return
                    if fd == self.master:
                        self.pty_buf += os.read(self.master, 4096)
                        for line in self._lines(self.pty_buf):
                            os.write(self.master, self._run(line))
                    elif fd is self.listener:
                        conn, addr = self.listener.accept()
                        self.clients[conn] = bytearray()
                        conn.sendall((BANNER + "\n").encode())
                        self.log(f"client connected: {addr[0]}")
                    else:
                        try:
                            data = fd.recv(4096)
                        except OSError:
                            data = b""
                        if not data:
                            del self.clients[fd]
                            fd.close()
                            continue
                        buf = self.clients[fd]
                        buf += data
                        try:
                            for line in self._lines(buf):
                                fd.sendall(self._run(line))
                        except OSError:
                            self.clients.pop(fd, None)
                            fd.close()
        finally:
            self.close()
