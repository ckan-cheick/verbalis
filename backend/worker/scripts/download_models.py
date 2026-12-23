#!/usr/bin/env python3
"""Download the ONNX models (Apache 2.0 / MIT / CC-BY-4.0) and check them against known SHA-256 sums.

Run by the `models` service on every start: files already present are only checked.
With --cabin, also fetch the model used to train seat belt and phone detection.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request

ATTEMPTS = 5
CHUNK = 1024 * 512

MODELS = [
    {
        "filename": "yolox_s.onnx",
        "url": "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx",
        "license": "Apache-2.0",
        "sha256": "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
    },
    {
        "filename": "helmet_classifier.onnx",
        "url": "https://huggingface.co/yomaestro/motorcycle-helmet-classifier/resolve/f51c956b014881833eba57478a81051bd8074669/helmet_classifier.onnx",
        "license": "CC-BY-4.0 (ConvNeXt-Tiny Apache-2.0)",
        "sha256": "95603b5f8445a56a75aebb95534e411ff20bdcca103a9238634e4017bcb33a2d",
    },
    {
        "filename": "yolo-v9-t-384-license-plates-end2end.onnx",
        "url": "https://github.com/ankandrew/open-image-models/releases/download/assets/yolo-v9-t-384-license-plates-end2end.onnx",
        "license": "MIT",
        "sha256": "888397b96d761c89db40bc9c305838e8652660f5e282c2cadebbe8d2951a77a8",
    },
]
CABIN_MODEL = {
    "filename": "siglip2_vision_fp16.onnx",
    "url": "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/dedd1e35000301332db9d8d769b3c0f9d5af72ad/onnx/vision_model_fp16.onnx",
    "license": "Apache-2.0",
    "sha256": "a1959f7bd3993a607e48839f6d01e25b876fe76afda301b028b78eef68aabd95",
}


def sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(url: str, part: pathlib.Path) -> None:
    """Download into `part`, carrying on from what an earlier attempt already wrote."""
    start = part.stat().st_size if part.exists() else 0
    headers = {"User-Agent": "model-downloader/1.0"}
    if start:
        headers["Range"] = f"bytes={start}-"
    try:
        response = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60)
    except urllib.error.HTTPError as error:
        if error.code == 416:  # everything is already there: the checksum decides
            return
        raise
    with response, part.open("ab" if response.status == 206 else "wb") as out:
        done = out.tell()
        total = done + int(response.headers.get("Content-Length") or 0)
        shown = -1
        while chunk := response.read(CHUNK):
            out.write(chunk)
            done += len(chunk)
            step = done * 10 // total if total else 0
            if step != shown:
                shown = step
                print(f"  {done / 1e6:.0f} / {total / 1e6:.0f} Mo", flush=True)
    if total and done < total:
        raise ConnectionError("connexion coupée")


def install(spec: dict, target_dir: pathlib.Path) -> None:
    dest = target_dir / spec["filename"]
    if dest.exists():
        if sha256_file(dest) == spec["sha256"]:
            print(f"[OK] {dest.name}", flush=True)
            return
        print(f"[!] {dest.name} est abîmé ou différent : nouveau téléchargement", flush=True)
    part = dest.with_name(dest.name + ".part")
    for attempt in range(1, ATTEMPTS + 1):
        print(f"[..] {dest.name} ({spec['license']})", flush=True)
        try:
            fetch(spec["url"], part)
            if sha256_file(part) != spec["sha256"]:
                part.unlink()
                raise ValueError("empreinte SHA-256 incorrecte")
        except (OSError, ValueError) as error:
            print(f"[!] {dest.name} : {error} (essai {attempt}/{ATTEMPTS})", flush=True)
            if attempt < ATTEMPTS:
                time.sleep(2**attempt)
            continue
        part.replace(dest)
        print(f"[OK] {dest.name}", flush=True)
        return
    raise SystemExit(f"Impossible de télécharger {dest.name}. Vérifiez la connexion, puis relancez la commande.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", nargs="?", type=pathlib.Path, help="dossier des modèles")
    parser.add_argument("--cabin", action="store_true", help="ajouter le modèle ceinture / téléphone (186 Mo)")
    args = parser.parse_args()

    target_dir = args.target or pathlib.Path(os.environ.get("DATA_DIR", "/data")) / "models"
    target_dir.mkdir(parents=True, exist_ok=True)
    # Once seat belt or phone detection is trained, the worker needs this model too.
    with_cabin = args.cabin or (target_dir / "cabin_head.npz").exists()
    for spec in MODELS + ([CABIN_MODEL] if with_cabin else []):
        install(spec, target_dir)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
