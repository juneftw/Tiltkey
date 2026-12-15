#!/usr/bin/env python3
"""Tiltkey for computers: shows a pairing code and lets a paired phone control this computer."""
import argparse, asyncio, json, math, os, re, socket, sys
from pathlib import Path

import winkeys

HERE = Path(__file__).resolve().parent
# A packaged app unpacks config.js to a temporary folder (sys._MEIPASS).
ASSETS = Path(getattr(sys, "_MEIPASS", HERE.parent / "app/src/main/assets"))
# Windows virtual key codes, so letters and symbols combine with Shift and Ctrl like real keys.
WIN_VK = {";": 0xBA, "=": 0xBB, ",": 0xBC, "-": 0xBD, ".": 0xBE, "/": 0xBF, "`": 0xC0,
          "[": 0xDB, "\\": 0xDC, "]": 0xDD, "'": 0xDE}
PAD_BUTTONS = {
    "A": "A", "B": "B", "X": "X", "Y": "Y", "LB": "LEFT_SHOULDER", "RB": "RIGHT_SHOULDER",
    "START": "START", "BACK": "BACK", "UP": "DPAD_UP", "DOWN": "DPAD_DOWN",
    "LEFT": "DPAD_LEFT", "RIGHT": "DPAD_RIGHT", "L3": "LEFT_THUMB", "R3": "RIGHT_THUMB",
    "HOME": "GUIDE",
}
DEFAULT_MAP = {
    "A": "space", "B": "shift", "X": "e", "Y": "r", "LB": "q", "RB": "f", "LT": "ctrl",
    "RT": "enter", "START": "esc", "BACK": "tab", "UP": "up", "DOWN": "down",
    "LEFT": "left", "RIGHT": "right", "LS_UP": "w", "LS_DOWN": "s", "LS_LEFT": "a",
    "LS_RIGHT": "d", "HOME": "win", "L3": "c", "R3": "v",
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
            if sys.platform == "win32":
                from pynput.keyboard import KeyCode
                vk = WIN_VK.get(name) or (ord(name.upper()) if name.isascii() and name.isalnum() else None)
                if vk:
                    return KeyCode.from_vk(vk)
            return name
        alias = {"win": "cmd", "del": "delete", "pgup": "page_up", "pgdn": "page_down",
                 "volup": "media_volume_up", "voldown": "media_volume_down",
                 "mute": "media_volume_mute", "play": "media_play_pause",
                 "next": "media_next", "prev": "media_previous",
                 "caps": "caps_lock", "prtsc": "print_screen"}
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
        if kind == "key" and sys.platform == "win32" and winkeys.press(name, down):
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

    def recenter(self):
        """Put the cursor in the middle of the main screen."""
        if self.dry:
            print("recenter", flush=True)
            return
        try:
            if sys.platform == "win32":
                import ctypes
                user = ctypes.windll.user32
                width, height = user.GetSystemMetrics(0), user.GetSystemMetrics(1)
            elif sys.platform == "darwin":
                from Quartz import CGDisplayBounds, CGMainDisplayID
                size = CGDisplayBounds(CGMainDisplayID()).size
                width, height = size.width, size.height
            else:
                from Xlib.display import Display
                screen = Display().screen()
                width, height = screen.width_in_pixels, screen.height_in_pixels
            self.mouse.position = (int(width / 2), int(height / 2))
        except Exception as e:
            print("Could not recenter:", e, flush=True)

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
        elif t == "recenter":
            self.pc.recenter()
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


class Server:
    """Runs one paired phone's messages. The connection itself is in internet.py."""

    def __init__(self, pc):
        self.pc = pc
        self.connected = 0

    async def session(self, receive, send):
        player = Player(self.pc)
        self.connected += 1
        print("Connected", flush=True)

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
                message = await asyncio.wait_for(receive(), 8)
                if message is None:
                    break
                try:
                    if message.get("t") == "ping":
                        send({"t": "pong", "at": message.get("at")})
                    else:
                        player.handle(message)
                except Exception as e:  # one bad message must not drop the link
                    print("Ignored:", e, flush=True)
        finally:
            task.cancel()
            player.release()
            self.connected -= 1
            print("Disconnected", flush=True)


def relay_address(given=None):
    """The RELAY line in config.js, which every Tiltkey app shares."""
    if not given:
        try:
            found = re.search(r"^const RELAY = '(.*)';", (ASSETS / "config.js").read_text(), re.M)
            given = found[1] if found else ""
        except OSError:
            given = ""
    return re.sub("^http", "ws", given.rstrip("/"))


def console(args, pc, relay):
    async def approve(number):
        print(f"\nA device wants to control this computer.\nCheck that it shows the number {number}.", flush=True)
        if args.yes:
            return True
        answer = await asyncio.get_running_loop().run_in_executor(None, input, "Allow? [y/N] ")
        return answer.strip().lower() == "y"

    code = args.code or internet.new_code()
    print(f"\nTiltkey is running.\nPairing code: {code}\nPress Ctrl+C to stop.\n", flush=True)
    try:
        asyncio.run(internet.host(Server(pc), relay, code, approve, lambda text: print(text, flush=True)))
    except KeyboardInterrupt:
        pass


def window(args, pc, relay):
    """The desktop window used by the packaged apps."""
    import concurrent.futures
    import queue
    import threading
    import tkinter as tk
    from tkinter import messagebox
    events = queue.Queue()
    server = Server(pc)
    code = internet.new_code()

    async def approve(number):
        answer = concurrent.futures.Future()
        events.put(("ask", number, answer))
        return await asyncio.wrap_future(answer)

    threading.Thread(daemon=True, target=lambda: asyncio.run(internet.host(
        server, relay, code, approve, lambda text: events.put(("status", text))))).start()

    root = tk.Tk()
    root.title("Tiltkey")
    root.configure(bg="#4b3a8f", padx=36, pady=24)

    def label(text, size=12, bold=False):
        item = tk.Label(root, text=text, bg="#4b3a8f", fg="white",
                        font=("Helvetica", size, "bold" if bold else "normal"), wraplength=380)
        item.pack(pady=4)
        return item

    label("Your pairing code")
    label(" ".join(code), 36, True)
    label("Type it into Tiltkey on your phone.")
    status = label("Starting…", 10)

    def poll():
        while not events.empty():
            event = events.get()
            if event[0] == "status":
                status.config(text=event[1])
            else:
                root.lift()
                event[2].set_result(messagebox.askyesno(
                    "Tiltkey", f"A device wants to control this computer.\n\nAllow it only if it shows {event[1]}."))
        root.after(200, poll)

    poll()
    root.mainloop()


def main():
    global internet
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dry-run", action="store_true", help="print input instead of sending it")
    p.add_argument("--window", action="store_true", help="show a window instead of using the terminal")
    p.add_argument("--relay", help=argparse.SUPPRESS)
    p.add_argument("--code", help=argparse.SUPPRESS)
    p.add_argument("--yes", action="store_true", help=argparse.SUPPRESS)
    args = p.parse_args()
    if (args.yes or args.code) and not args.dry_run:
        p.error("test options only work with --dry-run")
    import internet
    relay = relay_address(args.relay)
    if not relay:
        sys.exit("This build has no pairing server. Set RELAY in config.js.")
    pc = Computer(args.dry_run)
    if args.window or getattr(sys, "frozen", False):
        window(args, pc, relay)
    else:
        console(args, pc, relay)


if __name__ == "__main__":
    main()
