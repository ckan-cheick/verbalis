#!/usr/bin/env python3
"""Download permissive ONNX models (Apache 2.0 / MIT / CC-BY-4.0) into data/models/."""

from __future__ import annotations

import hashlib
import pathlib
import sys
import urllib.request

MODELS = [
    {
        "filename": "yolox_s.onnx",
        "url": "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx",
        "license": "Apache-2.0",
        "min_bytes": 30_000_000,
    },
    {
        "filename": "helmet_classifier.onnx",
        "url": "https://huggingface.co/yomaestro/motorcycle-helmet-classifier/resolve/main/helmet_classifier.onnx",
        "license": "CC-BY-4.0 (ConvNeXt-Tiny Apache-2.0)",
        "min_bytes": 90_000_000,
    },
    {
        "filename": "yolo-v9-t-384-license-plates-end2end.onnx",
        "url": "https://github.com/ankandrew/open-image-models/releases/download/assets/yolo-v9-t-384-license-plates-end2end.onnx",
        "license": "MIT",
        "min_bytes": 5_000_000,
    },
]


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download(target_dir: pathlib.Path) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    for spec in MODELS:
        dest = target_dir / spec["filename"]
        if dest.exists() and dest.stat().st_size >= spec["min_bytes"]:
            print(f"[SKIP] {dest.name} already present ({dest.stat().st_size / 1e6:.1f} MB)")
            continue
        print(f"[DOWN] {spec['filename']} ({spec['license']}) ...")
        req = urllib.request.Request(
            spec["url"],
            headers={"User-Agent": "SurveillanceRoutiereMVP/1.0"},
        )
        tmp = dest.with_suffix(dest.suffix + ".part")
        with urllib.request.urlopen(req, timeout=180) as resp, tmp.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            done = 0
            while True:
                chunk = resp.read(1024 * 512)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                if total:
                    pct = done * 100.0 / total
                    print(f"\r  {done / 1e6:6.1f} / {total / 1e6:6.1f} MB ({pct:5.1f}%)", end="", flush=True)
        print()
        tmp.replace(dest)
        size = dest.stat().st_size
        if size < spec["min_bytes"]:
            raise RuntimeError(f"Downloaded file {dest.name} too small: {size} bytes")
        digest = sha256_file(dest)
        print(f"[ OK ] {dest.name} ({size / 1e6:.1f} MB) sha256={digest[:16]}...")


if __name__ == "__main__":
    default_dir = pathlib.Path(__file__).resolve().parents[3] / "data" / "models"
    out_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else default_dir
    download(out_dir)
