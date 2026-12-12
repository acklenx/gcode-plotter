import os
import socket
import sys
import threading

import pytest

from conftest import Rig
from penplot.serve import Server

UPSTREAM = os.path.join(os.path.dirname(__file__), "..", "upstream", "PenPlotter_Pico", "software", "host")


@pytest.fixture
def server(tmp_path):
    rig = Rig()
    path = str(tmp_path / "plotter")
    srv = Server(rig.gc, pty_path=path, tcp_port=0, log=lambda s: None)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    yield rig, srv, path
    srv.stop()
    th.join(2)
    assert not os.path.lexists(path)


def test_tcp_round_trip(server):
    rig, srv, _ = server
    with socket.create_connection(("127.0.0.1", srv.tcp_port), timeout=5) as s:
        f = s.makefile("rw", newline="\n")
        assert f.readline().strip() == "OK PLOTTER READY"
        for line, want in [("G0 X1 Y1", "OK"), ("M3", "OK PEN DOWN"),
                           ("M114", "X:1.00 Y:1.00 PEN:DOWN"), ("BOGUS", "ERR UNKNOWN CMD")]:
            f.write(line + "\r\n")
            f.flush()
            assert f.readline().strip() == want
    assert rig.hw.rotor == {"x": 100, "y": 100}


def test_original_host_script_talks_to_the_pty(server, monkeypatch, capsys):
    pytest.importorskip("serial")
    if not os.path.isdir(UPSTREAM):
        pytest.skip("upstream repo not cloned")
    rig, _, path = server
    monkeypatch.syspath_prepend(UPSTREAM)
    sys.modules.pop("main", None)
    import main as host
    monkeypatch.setattr(host.time, "sleep", lambda s: None)
    conn = host.PlotterConnection()
    conn.connect(path)
    try:
        ok = host.send_gcode(conn, ["G28", "G0 X2.00 Y1.00", "M3", "G1 X4.00 Y1.00 F500",
                                    "G2 X4.00 Y1.00 I1.00 J0.00 F500", "M5", "G0 X0 Y0"])
        assert ok is True
        assert conn.send("M114") == "X:0.00 Y:0.00 PEN:UP"
    finally:
        conn.disconnect()
    out = capsys.readouterr().out
    assert "OK HOMED" in out and "OK PEN DOWN" in out and "ERR" not in out
    assert rig.hw.rotor == {"x": 0, "y": 0}
    assert max(x for x, _ in rig.hw.trace) >= 590   # the circle reached X = 6 mm
