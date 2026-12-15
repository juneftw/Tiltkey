"""Run with: python -m unittest discover computer"""
import asyncio, base64, hashlib, hmac, json, os, shutil, socket, subprocess, sys, unittest
from pathlib import Path
import internet, server

ROOT = Path(__file__).resolve().parent.parent


def start_relay():
    """Runs the real Cloudflare worker code locally."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    process = subprocess.Popen(["node", str(ROOT / "relay/local.mjs")], env={**os.environ, "PORT": str(port)},
                               stdout=subprocess.PIPE, text=True)
    process.stdout.readline()
    return process, port
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class PairingTest(unittest.TestCase):
    def test_code_is_six_letters(self):
        code = internet.new_code()
        self.assertEqual(len(code), 6)
        self.assertTrue(set(code) <= set(internet.LETTERS))

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_pair_refuse_allow_and_replay(self):
        async def run():
            process, port = start_relay()
            self.addCleanup(process.wait)
            self.addCleanup(process.stdout.close)
            self.addCleanup(process.kill)
            computer = server.Computer(dry=True)
            typed, answers, numbers = [], [False, True], []
            computer.text = typed.append

            async def approve(number):
                numbers.append(number)
                return answers.pop(0)

            host = asyncio.create_task(internet.host(
                server.Server(computer), f"ws://127.0.0.1:{port}", "ABCDEF", approve, lambda _: None))
            await asyncio.sleep(.3)

            async def phone():
                reader, writer = await asyncio.open_connection("127.0.0.1", port)
                writer.write((f"GET /ws?room={internet.room_for('ABCDEF')}&role=ctl HTTP/1.1\r\n"
                              "Host: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: x\r\n\r\n").encode())
                await reader.readuntil(b"\r\n\r\n")

                def raw(obj):
                    writer.write(internet.masked(json.dumps(obj).encode()))

                async def until(field):
                    while True:
                        message = json.loads(await asyncio.wait_for(internet.read_text(reader), 5))
                        if field in message:
                            return message

                await until("relay")
                key = ec.generate_private_key(ec.SECP256R1())
                mine = key.public_key().public_bytes(serialization.Encoding.X962,
                                                     serialization.PublicFormat.UncompressedPoint)
                raw({"commit": internet.b64(hashlib.sha256(mine).digest())})
                theirs = base64.b64decode((await until("pub"))["pub"])
                raw({"pub": internet.b64(mine)})
                shared = key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))
                secret, number = internet.session_keys(shared, theirs + mine)
                cipher = AESGCM(secret)
                raw(json.loads(internet.seal(cipher, {"from": "c", "n": 1, "t": "auth"})))
                reply = internet.unseal(cipher, json.dumps(await until("e")))
                return reply, number, cipher, writer

            reply, number, _, writer = await phone()
            self.assertEqual((reply["t"], number), ("denied", numbers[0]))
            writer.close()
            await asyncio.sleep(3)
            reply, number, cipher, writer = await phone()
            self.assertEqual((reply["t"], number), ("ready", numbers[1]))
            packet = internet.masked(internet.seal(cipher, {"from": "c", "n": 2, "t": "text", "s": "hi"}).encode())
            writer.write(packet + packet)      # the replay must be ignored
            await asyncio.sleep(.3)
            self.assertEqual(typed, ["hi"])
            writer.close()
            host.cancel()

        asyncio.run(run())



class WindowsKeysTest(unittest.TestCase):
    def test_layout_and_table(self):
        import ctypes, winkeys
        if ctypes.sizeof(ctypes.c_void_p) == 8:
            self.assertEqual(ctypes.sizeof(winkeys.INPUT), 40)      # what SendInput expects
        for key in ("up", "down", "left", "right", "w", "space", "f12", "\\"):
            self.assertIn(key, winkeys.VK)


if __name__ == "__main__":
    unittest.main()
