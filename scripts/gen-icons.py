#!/usr/bin/env python3
"""Build the macOS ICNS and sync Vite's public files from the OmniRec icon suite."""

from pathlib import Path
from shutil import copyfile
from struct import pack

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "assets" / "icons"
MACOS = ICONS / "app_icon" / "macos"
ICONSET = MACOS / "OmniRec.iconset"
PUBLIC = ROOT / "public"

# ICNS keeps different logical sizes separate even when their pixel dimensions match.
ICNS_REPRESENTATIONS = (
    (b"icp4", "16x16"),
    (b"ic11", "16x16@2x"),
    (b"icp5", "32x32"),
    (b"ic12", "32x32@2x"),
    (b"ic07", "128x128"),
    (b"ic13", "128x128@2x"),
    (b"ic08", "256x256"),
    (b"ic14", "256x256@2x"),
    (b"ic09", "512x512"),
    (b"ic10", "512x512@2x"),
)


def main():
    representations = []
    for code, size in ICNS_REPRESENTATIONS:
        png = (ICONSET / f"icon_{size}.png").read_bytes()
        representations.append(pack(">4sI", code, 8 + len(png)) + png)

    payload = b"".join(representations)
    (MACOS / "OmniRec.icns").write_bytes(pack(">4sI", b"icns", 8 + len(payload)) + payload)

    for favicon in (ICONS / "web_favicon").iterdir():
        if favicon.suffix in {".png", ".ico"}:
            copyfile(favicon, PUBLIC / favicon.name)

    # Keep the existing Vite public URLs on the same icon suite.
    copyfile(ICONS / "app_icon/png/omnirec-app-icon-64x64.png", PUBLIC / "favicon.png")
    copyfile(ICONS / "web_favicon/android-chrome-512x512.png", PUBLIC / "icon.png")


if __name__ == "__main__":
    main()
