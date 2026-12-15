"""Pairing: waits at the relay for a phone that types the code, then talks to it encrypted.

1. The phone sends a hash of its public key, the computer sends its own key, then
   the phone reveals its key. Committing first stops anyone in the middle from
   choosing keys that produce the same check number on both sides.
2. The person compares the number and allows the phone. An allowed phone gets a
   token so it can reconnect without being asked again while the code is valid.
"""
import asyncio, base64, hashlib, hmac, json, os, secrets, socket, ssl, struct
from urllib.parse import urlsplit

LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"      # no I or O, which look like 1 and 0


def new_code():
    return "".join(secrets.choice(LETTERS) for _ in range(6))


def room_for(code):
    return hashlib.sha256(b"tiltkey-room:" + code.encode()).hexdigest()[:32]


def b64(data):
    return base64.b64encode(data).decode()


def session_keys(shared, transcript):
    """Encryption key and the 4 digit check number."""
    key = hashlib.sha256(b"tiltkey-key" + shared + transcript).digest()
    number = int.from_bytes(hashlib.sha256(b"tiltkey-check" + shared + transcript).digest()[:4], "big")
    return key, f"{number % 10000:04d}"


def seal(cipher, obj):
    iv = os.urandom(12)
    return json.dumps({"e": b64(iv + cipher.encrypt(iv, json.dumps(obj).encode(), None))})


def unseal(cipher, text):
    raw = base64.b64decode(json.loads(text)["e"])
    return json.loads(cipher.decrypt(raw[:12], raw[12:], None))


def masked(data, opcode=1):
    mask = os.urandom(4)
    size = bytes([128 | len(data)]) if len(data) < 126 else bytes([254]) + struct.pack("!H", len(data))
    return bytes([128 | opcode]) + size + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(data))


async def read_text(reader):
    while True:
        b1, b2 = await reader.readexactly(2)
        size = b2 & 127
        if size == 126:
            size = struct.unpack("!H", await reader.readexactly(2))[0]
        elif size == 127:
            raise ConnectionError("message too large")
        data = await reader.readexactly(size)
        if b1 & 15 == 8:
            raise ConnectionError("closed")
        if b1 & 15 == 1:
            return data.decode()


async def open_socket(relay, room):
    url = urlsplit(relay)
    secure = url.scheme == "wss"
    context = None
    if secure:
        context = ssl.create_default_context()
        try:
            import certifi
            context.load_verify_locations(certifi.where())
        except ImportError:
            pass
    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(url.hostname, url.port or (443 if secure else 80), ssl=context), 90)
    key = b64(os.urandom(16))
    writer.write((f"GET /ws?room={room}&role=host HTTP/1.1\r\nHost: {url.netloc}\r\nUpgrade: websocket\r\n"
                  f"Connection: Upgrade\r\nUser-Agent: Tiltkey\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
    head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 90)   # a sleeping relay is slow to wake
    if b" 101 " not in head.split(b"\r\n")[0]:
        writer.close()
        raise ConnectionError("the pairing server refused the connection")
    return reader, writer


async def host_once(server, relay, code, approve, status, tokens):
    """Wait for one phone, serve it until it leaves, then return."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    reader, writer = await open_socket(relay, room_for(code))

    async def keep_alive():
        while True:
            await asyncio.sleep(20)
            writer.write(masked(b'{"relay":"ping"}'))

    async def incoming(seconds=60):
        message = json.loads(await asyncio.wait_for(read_text(reader), seconds))
        if message.get("relay") == "gone":
            raise ConnectionError("the phone left")
        return message

    pinger = asyncio.create_task(keep_alive())
    try:
        status("Waiting for your phone.")
        while (await incoming()).get("relay") != "peer":
            pass
        while "commit" not in (hello := await incoming()):
            pass
        private = ec.generate_private_key(ec.SECP256R1())
        mine = private.public_key().public_bytes(serialization.Encoding.X962,
                                                 serialization.PublicFormat.UncompressedPoint)
        writer.write(masked(json.dumps({"pub": b64(mine)}).encode()))
        while "pub" not in (reveal := await incoming()):
            pass
        theirs = base64.b64decode(reveal["pub"])
        if b64(hashlib.sha256(theirs).digest()) != hello["commit"]:
            raise ConnectionError("the phone's key did not match")
        shared = private.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))
        transcript = mine + theirs
        key, number = session_keys(shared, transcript)
        cipher = AESGCM(key)
        sent, last = 0, 0

        def send(obj):
            nonlocal sent
            sent += 1
            writer.write(masked(seal(cipher, {**obj, "from": "h", "n": sent}).encode()))

        async def receive():
            nonlocal last
            while True:
                try:
                    outer = await incoming(None)
                except ConnectionError:
                    return None
                if "e" not in outer:
                    continue
                try:
                    message = unseal(cipher, json.dumps(outer))
                except Exception:
                    continue
                # Refuse anything replayed or reflected.
                if message.get("from") == "c" and message.get("n", 0) > last:
                    last = message["n"]
                    return message

        auth = await asyncio.wait_for(receive(), 30)
        if not auth or auth.get("t") != "auth":
            return
        known = any(hmac.compare_digest(str(auth.get("proof", "")),
                                        hmac.new(t.encode(), transcript, "sha256").hexdigest()) for t in tokens)
        token = None
        if not known:
            status("A device is asking to connect.")
            if not await asyncio.wait_for(approve(number), 120):
                send({"t": "denied"})
                await writer.drain()
                await asyncio.sleep(.5)
                return
            token = secrets.token_hex(32)
            tokens.add(token)
        send({"t": "ready", "name": socket.gethostname(), "gamepad": bool(server.pc.vg), "resume": token})
        status("Phone connected.")
        await server.session(receive, send)
    finally:
        pinger.cancel()
        writer.close()


async def host(server, relay, code, approve, status):
    tokens = set()
    while True:
        try:
            await host_once(server, relay, code, approve, status, tokens)
        except asyncio.CancelledError:
            raise
        except asyncio.TimeoutError:
            pass
        except Exception as e:
            status(f"Reconnecting ({e or type(e).__name__})")
        await asyncio.sleep(2)
