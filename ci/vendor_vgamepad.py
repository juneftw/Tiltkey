"""Unpacks vgamepad (virtual Xbox controller) into vendor/ without running its driver installer."""
import io, json, tarfile, urllib.request
from pathlib import Path

info = json.load(urllib.request.urlopen("https://pypi.org/pypi/vgamepad/json"))
url = next(f["url"] for f in info["urls"] if f["packagetype"] == "sdist")
with tarfile.open(fileobj=io.BytesIO(urllib.request.urlopen(url).read())) as archive:
    for member in archive.getmembers():
        parts = Path(member.name).parts
        if member.isfile() and len(parts) > 2 and parts[1] == "vgamepad" and ".." not in parts:
            target = Path("vendor", *parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.extractfile(member).read())
print("vgamepad ready")
