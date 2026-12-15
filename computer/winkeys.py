"""Windows key presses with hardware scan codes. Many games ignore keys sent without them."""
import ctypes

WORD, DWORD, LONG, PTR = ctypes.c_ushort, ctypes.c_uint32, ctypes.c_int32, ctypes.c_size_t


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", WORD), ("wScan", WORD), ("dwFlags", DWORD), ("time", DWORD), ("dwExtraInfo", PTR)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", LONG), ("dy", LONG), ("mouseData", DWORD), ("dwFlags", DWORD),
                ("time", DWORD), ("dwExtraInfo", PTR)]


class _UNION(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", DWORD), ("u", _UNION)]


VK = {"up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "space": 0x20, "enter": 0x0D, "esc": 0x1B,
      "tab": 0x09, "backspace": 0x08, "shift": 0x10, "ctrl": 0x11, "alt": 0x12, "win": 0x5B, "cmd": 0x5B,
      "home": 0x24, "end": 0x23, "pgup": 0x21, "pgdn": 0x22, "insert": 0x2D, "delete": 0x2E, "caps": 0x14,
      ";": 0xBA, "=": 0xBB, ",": 0xBC, "-": 0xBD, ".": 0xBE, "/": 0xBF, "`": 0xC0, "[": 0xDB,
      "\\": 0xDC, "]": 0xDD, "'": 0xDE}
VK.update({f"f{n}": 0x6F + n for n in range(1, 13)})
VK.update({c: ord(c.upper()) for c in "abcdefghijklmnopqrstuvwxyz0123456789"})
EXTENDED = {"up", "down", "left", "right", "home", "end", "pgup", "pgdn", "insert", "delete", "win", "cmd"}


def press(name, down):
    """Returns False for keys this table does not cover (media keys and the like)."""
    vk = VK.get(name)
    if vk is None:
        return False
    user = ctypes.windll.user32
    flags = 0x0008 | (0x0001 if name in EXTENDED else 0) | (0 if down else 0x0002)
    event = INPUT(1, _UNION(ki=KEYBDINPUT(0, user.MapVirtualKeyW(vk, 0), flags, 0, 0)))
    user.SendInput(1, ctypes.byref(event), ctypes.sizeof(INPUT))
    return True
