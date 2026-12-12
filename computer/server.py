#!/usr/bin/env python3
"""Tiltkey: use a phone as an air mouse, keyboard and gamepad for this computer."""
import argparse, asyncio, base64, datetime, hashlib, ipaddress, json, math, os
import secrets, socket, ssl, struct, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
PAD_BUTTONS = {
    "A": "A", "B": "B", "X": "X", "Y": "Y", "LB": "LEFT_SHOULDER", "RB": "RIGHT_SHOULDER",
    "START": "START", "BACK": "BACK", "UP": "DPAD_UP", "DOWN": "DPAD_DOWN",
    "LEFT": "DPAD_LEFT", "RIGHT": "DPAD_RIGHT",
}
DEFAULT_MAP = {
    "A": "space", "B": "shift", "X": "e", "Y": "r", "LB": "q", "RB": "f", "LT": "ctrl",
    "RT": "enter", "START": "esc", "BACK": "tab", "UP": "up", "DOWN": "down",
    "LEFT": "left", "RIGHT": "right", "LS_UP": "w", "LS_DOWN": "s", "LS_LEFT": "a",
    "LS_RIGHT": "d",
}


def num(value, limit):
    """Read a number from the network and clamp it."""
    value = float(value)
    return max(-limit, min(limit, value)) if math.isfinite(value) else 0.0


class Computer:
    """Sends input to the operating system. With dry=True it only prints."""

    def __init__(self, dry=False):
        self.dry = dry
        self.vg = None
        self.counts = {}          # several phones may hold the same key
        self.rx = self.ry = 0.0   # fractions of a pixel not yet moved
        self.sx = self.sy = 0.0
        if dry:
            return
        try:
            from pynput import keyboard, mouse
        except Exception as e:
            sys.exit(f"Cannot control this computer: {e}\nRun: pip install -r requirements.txt")
        self.Key, self.Button = keyboard.Key, mouse.Button
        self.kb, self.mouse = keyboard.Controller(), mouse.Controller()
        try:
            import vgamepad
            vgamepad.VX360Gamepad()  # fails here if the driver is missing
            self.vg = vgamepad
        except Exception:
            pass

    def _key(self, name):
        if len(name) == 1:
            return name
        alias = {"win": "cmd", "del": "delete", "pgup": "page_up", "pgdn": "page_down",
                 "volup": "media_volume_up", "voldown": "media_volume_down",
                 "mute": "media_volume_mute", "play": "media_play_pause",
                 "next": "media_next", "prev": "media_previous"}
        return getattr(self.Key, alias.get(name, name), None)

    def hold(self, kind, name, down):
        """Press on the first holder, release after the last one."""
        ident = (kind, name)
        count = self.counts.get(ident, 0)
        self.counts[ident] = count + 1 if down else max(0, count - 1)
        if not down:
            if count != 1:
                return
        elif count:
            return
        if self.dry:
            print(kind, name, "down" if down else "up", flush=True)
            return
        if kind == "key":
            target, device = self._key(name), self.kb
        else:
            target, device = getattr(self.Button, name, None), self.mouse
        if target is not None:
            (device.press if down else device.release)(target)

    def move(self, dx, dy):
        self.rx += dx
        self.ry += dy
        ix, iy = int(self.rx), int(self.ry)
        self.rx -= ix
        self.ry -= iy
        if (ix or iy) and self.dry:
            print("move", ix, iy, flush=True)
        elif ix or iy:
            self.mouse.move(ix, iy)

    def scroll(self, dx, dy):
        self.sx += dx
        self.sy += dy
        ix, iy = int(self.sx), int(self.sy)
        self.sx -= ix
        self.sy -= iy
        if (ix or iy) and self.dry:
            print("scroll", ix, iy, flush=True)
        elif ix or iy:
            self.mouse.scroll(ix, iy)

    def text(self, value):
        if self.dry:
            print("text", repr(value), flush=True)
        else:
            self.kb.type(value)


class Player:
    """One connected phone. Tracks what it holds so nothing stays stuck."""

    def __init__(self, pc):
        self.pc = pc
        self.held = set()
        self.map = dict(DEFAULT_MAP)
        self.pad = None
        self.look = (0.0, 0.0)
        self.as_keys = False

    def hold(self, kind, name, down):
        ident = (kind, name)
        if down != (ident in self.held):
            self.held.symmetric_difference_update({ident})
            self.pc.hold(kind, name, down)

    def gamepad(self):
        if self.as_keys:
            return None
        if self.pc.vg and not self.pad:
            self.pad = self.pc.vg.VX360Gamepad()
        return self.pad

    def mapped(self, control, down):
        # Each control gets its own holder, so two controls can share one key.
        ident = ("map", control)
        key = str(self.map.get(control, ""))
        if down and ident not in self.held and key:
            self.held.add(ident)
            setattr(self, "_k_" + control, key)
            self.pc.hold("key", key, True)
        elif not down and ident in self.held:
            self.held.remove(ident)
            self.pc.hold("key", getattr(self, "_k_" + control), False)

    def handle(self, m):
        t = m.get("t")
        down = bool(m.get("d"))
        if t == "move":
            self.pc.move(num(m["x"], 400), num(m["y"], 400))
        elif t == "scroll":
            self.pc.scroll(num(m.get("x", 0), 20), num(m.get("y", 0), 20))
        elif t == "mouse" and m.get("b") in ("left", "right", "middle"):
            self.hold("mouse", m["b"], down)
        elif t == "key":
            self.hold("key", str(m["k"])[:20], down)
        elif t == "text":
            self.pc.text(str(m["s"])[:2000])
        elif t == "map":
            self.release()
            self.as_keys = bool(m.get("asKeys"))
            self.map.update({k: str(v)[:20] for k, v in m["map"].items() if k in DEFAULT_MAP})
        elif t == "pad" and m.get("b") in PAD_BUTTONS:
            pad = self.gamepad()
            if pad:
                button = getattr(self.pc.vg.XUSB_BUTTON, "XUSB_GAMEPAD_" + PAD_BUTTONS[m["b"]])
                (pad.press_button if down else pad.release_button)(button=button)
                pad.update()
            else:
                self.mapped(m["b"], down)
        elif t == "trigger" and m.get("s") in ("LT", "RT"):
            pad = self.gamepad()
            if pad:
                side = pad.left_trigger_float if m["s"] == "LT" else pad.right_trigger_float
                side(value_float=1.0 if down else 0.0)
                pad.update()
            else:
                self.mapped(m["s"], down)
        elif t == "stick":
            x, y = num(m["x"], 1), num(m["y"], 1)   # y is positive upwards
            left = m.get("s") == "l"
            pad = self.gamepad()
            if pad:
                (pad.left_joystick_float if left else pad.right_joystick_float)(
                    x_value_float=x, y_value_float=y)
                pad.update()
            elif left:
                for name, on in (("UP", y > .4), ("DOWN", y < -.4),
                                 ("LEFT", x < -.4), ("RIGHT", x > .4)):
                    self.mapped("LS_" + name, on)
            else:
                self.look = (x, y)
        elif t == "release":
            self.release()

    def release(self):
        self.look = (0.0, 0.0)
        for ident in list(self.held):
            if ident[0] == "map":
                self.mapped(ident[1], False)
            else:
                self.hold(ident[0], ident[1], False)
        if self.pad:
            self.pad.reset()
            self.pad.update()


async def read_frame(reader):
    b1, b2 = await reader.readexactly(2)
    size = b2 & 127
    if size == 126:
        size = struct.unpack("!H", await reader.readexactly(2))[0]
    elif size == 127:
        size = struct.unpack("!Q", await reader.readexactly(8))[0]
    if size > 65536 or not b2 & 128 or not b1 & 128:
        raise ConnectionError("unsupported frame")
    mask = await reader.readexactly(4)
    data = await reader.readexactly(size)
    return b1 & 15, bytes(c ^ mask[i % 4] for i, c in enumerate(data))


def frame(data, opcode=1):
    head = bytes([128 | opcode])
    if len(data) < 126:
        head += bytes([len(data)])
    else:
        head += bytes([126]) + struct.pack("!H", len(data))
    return head + data


class Server:
    def __init__(self, pc, pin):
        self.pc, self.pin = pc, pin
        self.fails = {}

    async def client(self, reader, writer):
        try:
            head = (await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)).decode("latin1")
            lines = head.split("\r\n")
            path = lines[0].split(" ")[1].split("?")[0]
            headers = {k.strip().lower(): v.strip() for k, _, v in
                       (line.partition(":") for line in lines[1:] if line)}
            if headers.get("upgrade", "").lower() == "websocket":
                await self.socket(reader, writer, headers)
            elif path == "/":
                self.reply(writer, "200 OK", "text/html; charset=utf-8",
                           (HERE.parent / "app/src/main/assets/controller.html").read_bytes())
            elif path == "/cert.crt":
                self.reply(writer, "200 OK", "application/x-x509-ca-cert",
                           (DATA / "cert.pem").read_bytes())
            else:
                self.reply(writer, "404 Not Found", "text/plain", b"Not found")
            await writer.drain()
        except (ConnectionError, OSError, asyncio.IncompleteReadError, asyncio.TimeoutError,
                asyncio.LimitOverrunError, IndexError, ValueError):
            pass
        finally:
            writer.close()

    def reply(self, writer, status, kind, body):
        writer.write((f"HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {len(body)}\r\n"
                      "Cache-Control: no-store\r\nConnection: close\r\n\r\n").encode() + body)

    async def socket(self, reader, writer, headers):
        # Refuse pages from other sites trying to reach this server.
        origin = headers.get("origin", "")
        if origin.split("://")[-1] != headers.get("host"):
            return self.reply(writer, "403 Forbidden", "text/plain", b"Wrong origin")
        accept = base64.b64encode(hashlib.sha1(
            (headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()
        ).digest()).decode()
        writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
                      f"Connection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n").encode())
        ip = writer.get_extra_info("peername")[0]

        def send(obj):
            writer.write(frame(json.dumps(obj).encode()))

        op, data = await asyncio.wait_for(read_frame(reader), 60)
        hello = json.loads(data)
        count, since = self.fails.get(ip, (0, 0))
        if time.time() - since > 60:
            count = 0
        if count >= 5:
            send({"t": "denied", "why": "Too many wrong PINs. Wait a minute."})
            return
        if not secrets.compare_digest(str(hello.get("pin", "")).encode(), self.pin.encode()):
            self.fails[ip] = (count + 1, time.time())
            send({"t": "denied", "why": "Wrong PIN. Check the computer's screen."})
            return

        player = Player(self.pc)
        send({"t": "ready", "name": socket.gethostname(), "gamepad": bool(self.pc.vg)})
        print(f"Connected: {ip}", flush=True)

        async def look():
            while True:
                x, y = player.look
                if abs(x) > .12 or abs(y) > .12:
                    self.pc.move(x * 14, -y * 14)
                await asyncio.sleep(1 / 60)

        task = asyncio.create_task(look())
        try:
            while True:
                # The phone pings every 2s. Silence means the link is gone.
                op, data = await asyncio.wait_for(read_frame(reader), 8)
                if op == 8:
                    break
                if op != 1:
                    continue
                try:
                    message = json.loads(data)
                    if message.get("t") == "ping":
                        send({"t": "pong", "at": message.get("at")})
                    else:
                        player.handle(message)
                except Exception as e:  # one bad message must not drop the link
                    print("Ignored:", e, flush=True)
        finally:
            task.cancel()
            player.release()
            print(f"Disconnected: {ip}", flush=True)


def addresses():
    found = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        found += [a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass
    return [a for a in dict.fromkeys(found) if not a.startswith("127.")]


def certificate(ips):
    """Phones only share motion sensors with HTTPS pages, so make a certificate."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    DATA.mkdir(exist_ok=True)
    cert_file, key_file, ip_file = DATA / "cert.pem", DATA / "key.pem", DATA / "ips.txt"
    wanted = ",".join(sorted(ips))
    if (cert_file.exists() and key_file.exists() and ip_file.exists()
            and ip_file.read_text() == wanted
            and time.time() - cert_file.stat().st_mtime < 300 * 86400):
        return cert_file, key_file
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Tiltkey on " + socket.gethostname()[:40])])
    now = datetime.datetime.now(datetime.timezone.utc)
    alt = [x509.IPAddress(ipaddress.ip_address(i)) for i in ips + ["127.0.0.1"]]
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=365))
            .add_extension(x509.SubjectAlternativeName(alt), False)
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
            .sign(key, hashes.SHA256()))
    fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                  serialization.NoEncryption()))
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    ip_file.write_text(wanted)
    return cert_file, key_file


async def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--pin", help="use a fixed PIN (6 or more characters)")
    p.add_argument("--dry-run", action="store_true", help="print input instead of sending it")
    args = p.parse_args()
    if args.pin and len(args.pin) < 6:
        p.error("the PIN needs at least 6 characters")
    pin = args.pin or f"{secrets.randbelow(10**6):06d}"
    pc = Computer(args.dry_run)
    ips = addresses()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(*certificate(ips))
    server = await asyncio.start_server(Server(pc, pin).client, "0.0.0.0", args.port, ssl=context)
    print("\nTiltkey is running. Open one of these on your phone:\n")
    for ip in ips or ["127.0.0.1"]:
        url = f"https://{ip}:{args.port}/#{pin}"
        print("  " + url)
        try:
            import qrcode
            q = qrcode.QRCode(border=2)
            q.add_data(url)
            q.print_ascii(invert=True)
        except ImportError:
            pass
    print(f"\nPIN: {pin}")
    print("Gamepad:", "virtual Xbox controller" if pc.vg else "keyboard keys (no virtual pad driver)")
    print("Press Ctrl+C to stop.\n", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
