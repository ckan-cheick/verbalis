#!/usr/bin/env python3
"""Extract the Mali basemap (OpenStreetMap, ODbL) from the latest Protomaps world build.

Run by the `map` service on every start; does nothing once the file is there.
Without it the platform works, but the map has no streets behind the regions.
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import urllib.request

BUILDS = "https://build-metadata.protomaps.dev/builds.json"
MALI = "-12.3,10.0,4.3,25.1"
MAX_ZOOM = "13"


def main() -> None:
    dest = pathlib.Path(os.environ.get("DATA_DIR", "/data")) / "geo" / "mali.pmtiles"
    if dest.exists():
        print("[OK] fond de carte déjà présent", flush=True)
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name("mali.part.pmtiles")
    part.unlink(missing_ok=True)
    try:
        request = urllib.request.Request(BUILDS, headers={"User-Agent": "map-downloader/1.0"})
        with urllib.request.urlopen(request, timeout=60) as response:
            build = max(json.load(response), key=lambda item: item["uploaded"])["key"]
        print(f"[..] fond de carte du Mali depuis {build} (environ 200 Mo)", flush=True)
        subprocess.run(
            ["pmtiles", "extract", f"https://build.protomaps.com/{build}", str(part),
             f"--bbox={MALI}", f"--maxzoom={MAX_ZOOM}"],
            check=True,
        )
        subprocess.run(["pmtiles", "verify", str(part)], check=True)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        part.unlink(missing_ok=True)
        raise SystemExit(f"Fond de carte non téléchargé ({error}). Relancez : docker compose up -d map")
    part.replace(dest)
    print("[OK] fond de carte installé", flush=True)


if __name__ == "__main__":
    main()
