"""End-to-end checks of the built bridge against a fake Flipper on a pty.

No device is touched: every run names its pseudo-terminal with --port.
Run: python3 tests/fake_flipper.py
Checks the bridge that ships for this machine, or the binary FLIPPER_BRIDGE names.
Not for Windows, which has no ptys.
"""
import base64, concurrent.futures, glob, json, os, platform, pty, re, select, signal, struct, subprocess, sys, tempfile, threading, time, tty, zlib

CPU = "arm64" if platform.machine() in ("arm64", "aarch64") else "x64"
BUILT = os.path.join(os.path.dirname(__file__), "..", "..", "plugins", "sidefin", "bridge", f"flipper-bridge-{sys.platform}-{CPU}")
BRIDGE = os.environ.get("FLIPPER_BRIDGE", BUILT)


def varint(n):
    out = b""
    while True:
        out += bytes([n & 127 | (128 if n > 127 else 0)])
        n >>= 7
        if not n:
            return out


def field(number, body):
    return varint(number << 3 | 2) + varint(len(body)) + body


def parse(data):
    """(field, value) pairs of one message; varints and byte strings only."""
    i, out = 0, []
    def num():
        nonlocal i
        shift = value = 0
        while True:
            b = data[i]; i += 1
            value |= (b & 127) << shift; shift += 7
            if b < 128:
                return value
    while i < len(data):
        tag = num()
        if tag & 7 == 0:
            out.append((tag >> 3, num()))
        else:
            n = num(); out.append((tag >> 3, data[i:i + n])); i += n
    return out


def picture(n):
    return bytes((x * 7 + n) & 255 for x in range(1024))


class Flipper:
    def __init__(self, fps=40, still=False, orientation=0, silent=False):
        self.master, slave = pty.openpty()
        tty.setraw(slave)
        self.path = os.ttyname(slave)
        os.close(slave)
        self.fps, self.still = fps, still
        self.orientation, self.silent = orientation, silent
        self.requests, self.raw = [], b""
        self.is_alive, self.streaming, self.sent = True, False, 0
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def message(self, body):
        os.write(self.master, varint(len(body)) + body)

    def run(self):
        buffer, rpc, due = b"", False, 0
        while self.is_alive:
            if select.select([self.master], [], [], 0.005)[0]:
                try:
                    chunk = os.read(self.master, 4096)
                except OSError:
                    chunk = b""
                if not chunk:
                    time.sleep(0.01)
                self.raw += chunk
                buffer += chunk
            if not rpc:
                if b"start_rpc_session\r" in buffer:
                    # The echo and the first bytes of the session in one write.
                    os.write(self.master, b"start_rpc_session\r\n")
                    buffer, rpc = buffer.split(b"start_rpc_session\r", 1)[1], True
                elif b"\r" in buffer:
                    os.write(self.master, b"\r\n>: ")
                    buffer = b""
            while rpc and buffer and len(buffer) > buffer[0]:
                body, buffer = buffer[1:buffer[0] + 1], buffer[buffer[0] + 1:]
                fields = dict(parse(body))
                kind = next(k for k in fields if k > 3)
                self.requests.append((kind, dict(parse(fields[kind]))))
                if kind == 19:
                    rpc = False
                    break
                self.streaming = {20: True, 21: False}.get(kind, self.streaming)
                self.message(b"\x08" + varint(fields[1]) + field(4, b""))
            if rpc and self.streaming and not self.silent and time.time() > due:
                due = time.time() + 1 / self.fps
                frame = field(1, picture(0 if self.still else self.sent))
                self.message(field(22, frame + varint(2 << 3) + varint(self.orientation)))
                self.sent += 1

    def unplug(self):
        self.is_alive = False
        self.thread.join()
        os.close(self.master)


def start(path):
    child = subprocess.Popen([BRIDGE, "--port", path, "--baud", "0"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    child.events, child.times = [], []
    def pump():
        for line in child.stdout:
            child.events.append(json.loads(line)); child.times.append(time.time())
    child.pump = threading.Thread(target=pump); child.pump.start()
    return child


def until(check, timeout=8):
    end = time.time() + timeout
    while not check():
        assert time.time() < end, "timed out"
        time.sleep(0.01)


def kinds(child):
    return [e["type"] for e in child.events]


def finish(child):
    code = child.wait(5); child.pump.join()
    return code


def is_free(path):
    if sys.platform == "linux":  # often has no lsof
        for fd in glob.glob("/proc/[0-9]*/fd/*"):
            try:
                if os.readlink(fd) == path:
                    return False
            except OSError:
                pass  # closed since, or of a process that is not ours to read
        return True
    return not subprocess.run(["lsof", "-t", "--", path], capture_output=True).stdout


def ended_cleanly(flipper, child):
    assert finish(child) == 0, child.stderr.read()
    assert kinds(child)[-1] == "closed", kinds(child)[-3:]
    until(lambda: any(k == 19 for k, _ in flipper.requests))
    assert [k for k, _ in flipper.requests][-2:] == [21, 19], flipper.requests
    assert is_free(flipper.path)


def test_snapshot():
    flipper = Flipper(still=True)
    with tempfile.TemporaryDirectory() as folder:
        file = os.path.join(folder, "frame.png")
        ran = subprocess.run([BRIDGE, "snapshot", file, "--port", flipper.path, "--baud", "0"], capture_output=True, text=True)
        assert ran.returncode == 0, ran.stderr
        png = open(file, "rb").read()
    assert struct.unpack(">II", png[16:24]) == (512, 256)
    at, idat = 8, b""
    while at < len(png):
        size = struct.unpack(">I", png[at:at + 4])[0]
        if png[at + 4:at + 8] == b"IDAT":
            idat += png[at + 8:at + 8 + size]
        at += size + 12
    assert zlib.decompress(idat)
    assert is_free(flipper.path)


def test_ten_frames_a_second():
    flipper = Flipper(fps=40); child = start(flipper.path)
    until(lambda: "frame" in kinds(child)); time.sleep(3)
    child.stdin.write('{"cmd":"quit"}\n'); child.stdin.flush()
    ended_cleanly(flipper, child)
    times = [t for t, e in zip(child.times, child.events) if e["type"] == "frame"]
    rate = (len(times) - 1) / (times[-1] - times[0])
    assert 7 < rate <= 10.2, rate
    assert len(base64.b64decode(next(e for e in child.events if e["type"] == "frame")["data"])) == 1024
    return f"{rate:.1f} fps out of {flipper.fps}"


def test_buttons():
    flipper = Flipper(still=True); child = start(flipper.path)
    until(lambda: "ready" in kinds(child))
    for key, press in [("up", "short"), ("back", "long")]:
        child.stdin.write(json.dumps({"cmd": "input", "key": key, "press": press}) + "\n")
    child.stdin.write("nonsense\n"); child.stdin.flush()
    until(lambda: "error" in kinds(child))
    child.stdin.close()  # closing stdin is a quit
    ended_cleanly(flipper, child)
    sent = [(v.get(1, 0), v.get(2, 0)) for k, v in flipper.requests if k == 23]
    assert sent == [(0, 0), (0, 2), (0, 1), (5, 0), (5, 3), (5, 1)], sent
    log = [e["message"] for e in child.events if e["type"] == "log"]
    assert log[:4] == [f"[SERIAL] Opening {flipper.path}", "[RPC] Session started", "[RPC] (1) Gui Start Screen Stream START", "[RPC] (1) Gui Start Screen Stream SUCCESS"], log
    for line in ["(2) Gui Send Input (UP PRESS)", "(6) Gui Send Input (BACK LONG)"]:
        assert log.count(f"[RPC] {line} START") == log.count(f"[RPC] {line} SUCCESS") == 1, log
    assert log[-1] == "[RPC] Session stopped", log
    assert kinds(child).count("frame") == 1, "a still screen is sent once"


def ask(child, **request):
    child.stdin.write(json.dumps(request) + "\n"); child.stdin.flush()
    answer = lambda: [e for e in child.events if e.get("id") == request["id"]]
    until(answer)
    return answer()[0]


def test_screenshots():
    flipper = Flipper(still=True, orientation=2); child = start(flipper.path)
    until(lambda: "frame" in kinds(child))
    with tempfile.TemporaryDirectory() as root:
        folder = os.path.join(root, "not", "there")
        paths = []
        for i, (scale, colors) in enumerate([(4, "panel"), (1, "mono"), (3, "mono")]):
            answer = ask(child, cmd="screenshot", id=i, scale=scale, colors=colors, folder=folder)
            assert answer["type"] == "saved", answer
            paths.append(answer["path"])
            png = open(answer["path"], "rb").read()
            # Orientation 2 is vertical: the picture stands upright.
            assert struct.unpack(">II", png[16:24]) == (64 * scale, 128 * scale)
        assert len(set(paths)) == 3 and sorted(os.listdir(folder)) == sorted(map(os.path.basename, paths))
        stamp = r"flipper_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(_\d+)?\.png"
        assert all(re.fullmatch(stamp, os.path.basename(p)) for p in paths), paths
        taken = os.path.join(root, "file"); open(taken, "w").close()
        answer = ask(child, cmd="screenshot", id=9, scale=4, colors="panel", folder=taken)
        assert answer["type"] == "failed" and taken in answer["message"], answer
    child.stdin.write('{"cmd":"quit"}\n'); child.stdin.flush()
    ended_cleanly(flipper, child)


def test_no_screenshot_before_a_frame():
    flipper = Flipper(silent=True); child = start(flipper.path)
    until(lambda: "ready" in kinds(child))
    answer = ask(child, cmd="screenshot", id=1, scale=4, colors="panel", folder="/nowhere")
    assert answer["type"] == "failed" and "no frame yet" in answer["message"], answer
    child.stdin.close()
    ended_cleanly(flipper, child)


def test_sigterm():
    flipper = Flipper(); child = start(flipper.path)
    until(lambda: "frame" in kinds(child))
    child.send_signal(signal.SIGTERM)
    ended_cleanly(flipper, child)


def test_unplugged():
    flipper = Flipper(); child = start(flipper.path)
    until(lambda: "frame" in kinds(child))
    flipper.unplug()
    assert finish(child) == 1
    assert child.events[-1]["type"] == "error" and child.events[-1]["fatal"]


def test_busy_port_is_left_alone():
    flipper = Flipper()
    holder = os.open(flipper.path, os.O_RDWR | os.O_NOCTTY)
    child = start(flipper.path)
    assert finish(child) == 1
    assert "is in use by" in child.events[-1]["message"], child.events
    assert flipper.raw == b"", flipper.raw
    os.close(holder)
    return child.events[-1]["message"]


def main():
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_")]
    failed = False
    with concurrent.futures.ThreadPoolExecutor() as pool:
        for name, job in [(n, pool.submit(f)) for n, f in tests]:
            try:
                print("ok  ", name, job.result() or "")
            except BaseException as e:
                failed = True
                print("FAIL", name, type(e).__name__, e)
    sys.stdout.flush()
    os._exit(failed)


main()
