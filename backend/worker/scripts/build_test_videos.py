#!/usr/bin/env python3
"""
Builds realistic 1280x720 @ 15fps H.264 Bamako CCTV test videos from generated source scenes,
overlaying perspective-fitted synthetic Mali license plates on the blank rear fender plate
and animating smooth virtual CCTV camera motion so ByteTrack tracks continuously across frames.
Also writes ground_truth.json and cvat_annotations.xml.
"""

from __future__ import annotations

import json
import math
import pathlib
import subprocess
import sys
import urllib.request

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[3]
SOURCES_DIR = ROOT / "data" / "videos" / "sources"
VIDEOS_DIR = ROOT / "data" / "videos"

sys.path.insert(0, str(ROOT / "backend" / "worker"))
from eval.cvat_io import export_cvat_xml  # noqa: E402


def _load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/seguisb.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for path in candidates:
        if pathlib.Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def render_mali_plate_rgba(
    line1: str,
    line2: str,
    region: str = "BKO",
    width: int = 340,
    height: int = 210,
    bg_color=(244, 244, 238),
) -> np.ndarray:
    """Render a crisp 2-line Mali motorcycle license plate image (BGR)."""
    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)

    # Outer dark border
    draw.rounded_rectangle([4, 4, width - 5, height - 5], radius=12, outline=(22, 26, 32), width=6)

    # Tiny Mali flag stripe on top-left corner + ML badge
    stripe_w = 18
    draw.rectangle([16, 16, 16 + stripe_w, 54], fill=(20, 181, 58))
    draw.rectangle([16 + stripe_w, 16, 16 + stripe_w * 2, 54], fill=(252, 209, 22))
    draw.rectangle([16 + stripe_w * 2, 16, 16 + stripe_w * 3, 54], fill=(206, 17, 38))
    f_small = _load_font(22, bold=True)
    draw.text((16, 58), "ML", fill=(20, 24, 30), font=f_small)
    draw.text((width - 82, 20), region, fill=(35, 42, 52), font=f_small)

    # Large bold characters
    f_main = _load_font(68, bold=True)
    bb1 = draw.textbbox((0, 0), line1, font=f_main)
    tw1 = bb1[2] - bb1[0]
    draw.text(((width - tw1) / 2 + 10, 44), line1, fill=(15, 18, 22), font=f_main)

    bb2 = draw.textbbox((0, 0), line2, font=f_main)
    tw2 = bb2[2] - bb2[0]
    draw.text(((width - tw2) / 2, 118), line2, fill=(15, 18, 22), font=f_main)

    arr = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
    return arr


def find_blank_white_plate_quad(img_bgr: np.ndarray, roi: tuple[int, int, int, int]) -> np.ndarray | None:
    """
    Locate the largest bright near-white rectangular license plate inside `roi` (x1, y1, x2, y2).
    Returns 4 ordered corner points (TL, TR, BR, BL) in full image coordinates.
    """
    x1, y1, x2, y2 = roi
    sub = img_bgr[y1:y2, x1:x2]
    hsv = cv2.cvtColor(sub, cv2.COLOR_BGR2HSV)
    # White / light grey blank metal plate
    mask = cv2.inRange(hsv, (0, 0, 165), (180, 65, 255))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best_cnt = None
    best_area = 0.0
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < 450:
            continue
        bx, by, bw, bh = cv2.boundingRect(cnt)
        aspect = bw / max(1, bh)
        if 0.8 <= aspect <= 2.6 and area > best_area:
            best_area = area
            best_cnt = cnt
    if best_cnt is None:
        return None
    rect = cv2.minAreaRect(best_cnt)
    box = cv2.boxPoints(rect)
    # Order TL, TR, BR, BL
    s = box.sum(axis=1)
    diff = np.diff(box, axis=1).reshape(-1)
    ordered = np.zeros((4, 2), dtype=np.float32)
    ordered[0] = box[np.argmin(s)]
    ordered[2] = box[np.argmax(s)]
    ordered[1] = box[np.argmin(diff)]
    ordered[3] = box[np.argmax(diff)]
    ordered[:, 0] += x1
    ordered[:, 1] += y1
    return ordered


def overlay_plate_perspective(
    img_bgr: np.ndarray,
    plate_bgr: np.ndarray,
    dst_quad: np.ndarray,
    contrast_alpha: float = 1.0,
    blur_ksize: int = 0,
    opacity: float = 0.96,
) -> np.ndarray:
    out = img_bgr.copy()
    ph, pw = plate_bgr.shape[:2]
    src_quad = np.array([[0, 0], [pw - 1, 0], [pw - 1, ph - 1], [0, ph - 1]], dtype=np.float32)

    p_adj = plate_bgr.copy()
    if contrast_alpha != 1.0:
        p_adj = cv2.convertScaleAbs(p_adj, alpha=contrast_alpha, beta=0)
    if blur_ksize and blur_ksize >= 3:
        k = blur_ksize if blur_ksize % 2 == 1 else blur_ksize + 1
        p_adj = cv2.GaussianBlur(p_adj, (k, k), 0)

    M = cv2.getPerspectiveTransform(src_quad, dst_quad.astype(np.float32))
    warped = cv2.warpPerspective(p_adj, M, (out.shape[1], out.shape[0]), flags=cv2.INTER_CUBIC)
    mask = np.zeros((out.shape[0], out.shape[1]), dtype=np.float32)
    cv2.fillConvexPoly(mask, dst_quad.astype(np.int32), opacity)
    mask = cv2.GaussianBlur(mask, (3, 3), 0)[:, :, None]
    blended = out.astype(np.float32) * (1.0 - mask) + warped.astype(np.float32) * mask
    return np.clip(blended, 0, 255).astype(np.uint8)


def generate_video_from_scene(
    base_bgr: np.ndarray,
    output_mp4: pathlib.Path,
    camera_label: str,
    condition: str,
    fps: int = 15,
    duration_s: float = 8.0,
    add_dust_haze: bool = False,
    add_night_noise: bool = False,
) -> None:
    out_w, out_h = 1280, 720
    src_h, src_w = base_bgr.shape[:2]
    total_frames = int(fps * duration_s)

    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-r",
        str(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(output_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    rng = np.random.default_rng(42)

    for i in range(total_frames):
        t = i / max(1, total_frames - 1)
        # Smooth CCTV zoom/pan drift keeping motorcycle centered and clearly readable across frames
        zoom = 1.0 + 0.14 * (0.5 - 0.5 * math.cos(t * math.pi))
        crop_w = int(src_w / zoom)
        crop_h = int(src_h / zoom)
        max_dx = max(0, src_w - crop_w)
        max_dy = max(0, src_h - crop_h)
        cx = int(max_dx * (0.35 + 0.35 * t))
        cy = int(max_dy * (0.55 - 0.25 * t))
        crop = base_bgr[cy : cy + crop_h, cx : cx + crop_w]
        frame = cv2.resize(crop, (out_w, out_h), interpolation=cv2.INTER_LINEAR)

        if add_dust_haze:
            haze = np.full_like(frame, (155, 198, 225))  # warm Harmattan dust BGR
            alpha = 0.08 + 0.04 * math.sin(t * math.pi * 2)
            frame = cv2.addWeighted(frame, 1.0 - alpha, haze, alpha, 0)

        if add_night_noise:
            noise = rng.normal(0, 4.5, frame.shape).astype(np.int16)
            frame = np.clip(frame.astype(np.int16) + noise, 0, 255).astype(np.uint8)

        # Subtle authentic CCTV camera overlay in bottom-left
        sec = i / fps
        ts_str = f"{camera_label}  |  2026-12-21 08:{12 + int(sec // 60):02d}:{int(sec % 60):02d}.{int((sec % 1) * 10)}"
        cv2.rectangle(frame, (12, out_h - 36), (470, out_h - 10), (0, 0, 0), -1)
        cv2.putText(frame, ts_str, (20, out_h - 17), cv2.FONT_HERSHEY_SIMPLEX, 0.50, (235, 240, 245), 1, cv2.LINE_AA)

        ok, enc = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if ok:
            proc.stdin.write(enc.tobytes())

    proc.stdin.close()
    stderr = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg failed for {output_mp4.name}: {stderr}")
    print(f"[VIDEO OK] {output_mp4.name} ({output_mp4.stat().st_size / 1e6:.2f} MB) [{condition}]")


def download_wikimedia_clip() -> pathlib.Path | None:
    dest = VIDEOS_DIR / "05_trafic_reel_cctv_wikimedia.mp4"
    if dest.exists() and dest.stat().st_size > 200_000:
        print(f"[SKIP] {dest.name} already exists")
        return dest
    tmp_webm = VIDEOS_DIR / "_tmp_wikimedia.webm"
    url = "https://upload.wikimedia.org/wikipedia/commons/9/99/Traffic-d7-high.webm"
    try:
        print("[DOWN] Downloading CC BY-SA 4.0 real street traffic clip from Wikimedia Commons...")
        req = urllib.request.Request(url, headers={"User-Agent": "SurveillanceRoutiereMVP/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp, tmp_webm.open("wb") as out:
            out.write(resp.read())
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(tmp_webm),
                "-t",
                "10",
                "-vf",
                "scale=1280:720,fps=12",
                "-an",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "26",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(dest),
            ],
            check=True,
        )
        print(f"[VIDEO OK] {dest.name} ({dest.stat().st_size / 1e6:.2f} MB)")
        return dest
    except Exception as exc:
        print(f"[WARN] Could not fetch Wikimedia clip: {exc}")
        return None
    finally:
        if tmp_webm.exists():
            tmp_webm.unlink(missing_ok=True)


def main() -> None:
    VIDEOS_DIR.mkdir(parents=True, exist_ok=True)

    configs = [
        {
            "source": "scene_01_no_helmet_day.jpg",
            "filename": "01_bamako_sans_casque_nominal.mp4",
            "condition": "jour_nominal",
            "condition_label": "Jour ensoleillé (nominal)",
            "label": "Bamako — Sans casque (jour nominal)",
            "camera_label": "CAM-BKO-01 LAFIABOUGOU",
            "has_no_helmet_violation": True,
            "plate_number": "AB 412 CD",
            "line1": "AB 412",
            "line2": "CD",
            "region": "BKO",
            "plate_box": (776, 550, 845, 601),
            "plate_scale": 1.32,
            "contrast_alpha": 1.0,
            "blur_ksize": 0,
            "add_dust_haze": False,
            "add_night_noise": False,
            "description": "Moto Jakarta rouge circulant de jour sans casque (scénario nominal de démonstration).",
            "edge_case_note": "",
        },
        {
            "source": "scene_02_with_helmet_day.jpg",
            "filename": "02_bamako_avec_casque_conforme.mp4",
            "condition": "casque_conforme",
            "condition_label": "Conducteur conforme (casque blanc)",
            "label": "Bamako — Avec casque blanc (conforme)",
            "camera_label": "CAM-BKO-02 INDEPENDANCE",
            "has_no_helmet_violation": False,
            "plate_number": "BK 8821 MD",
            "line1": "BK 8821",
            "line2": "MD",
            "region": "BKO",
            "plate_box": (459, 548, 524, 593),
            "plate_scale": 1.30,
            "contrast_alpha": 1.0,
            "blur_ksize": 0,
            "add_dust_haze": False,
            "add_night_noise": False,
            "description": "Moto 125cc circulant avec un casque intégral blanc — ne doit pas générer de faux positif.",
            "edge_case_note": "",
        },
        {
            "source": "scene_03_no_helmet_dusk_dust.jpg",
            "filename": "03_bamako_poussiere_sans_casque.mp4",
            "condition": "poussiere_contre_jour",
            "condition_label": "Poussière d'Harmattan & contre-jour",
            "label": "Bamako — Sans casque duo (poussière)",
            "camera_label": "CAM-BKO-03 BADALABOUGOU",
            "has_no_helmet_violation": True,
            "plate_number": "SG 2094 MD",
            "line1": "SG 2094",
            "line2": "MD",
            "region": "BKO",
            "plate_box": (435, 522, 498, 572),
            "plate_scale": 1.35,
            "contrast_alpha": 0.96,
            "blur_ksize": 0,
            "add_dust_haze": True,
            "add_night_noise": False,
            "description": "Deux occupants sans casque dans la brume d'Harmattan (contre-jour).",
            "edge_case_note": "Brume poussiéreuse d'Harmattan réduisant le contraste de la plaque et des silhouettes.",
        },
        {
            "source": "scene_04_dark_helmet_night.jpg",
            "filename": "04_bamako_nuit_cas_limite.mp4",
            "condition": "nuit_faible_luminosite",
            "condition_label": "Nuit / Casque noir mat (cas limite)",
            "label": "Bamako — Casque noir mat (nuit, cas limite)",
            "camera_label": "CAM-BKO-04 ACI-2000",
            "has_no_helmet_violation": False,
            "plate_number": "KY 5103 MD",
            "line1": "KY 5103",
            "line2": "MD",
            "region": "BKO",
            "plate_box": (476, 546, 539, 593),
            "plate_scale": 1.28,
            "contrast_alpha": 0.88,
            "blur_ksize": 3,
            "add_dust_haze": False,
            "add_night_noise": True,
            "description": "Cas limite documenté : conducteur portant un casque noir mat de nuit sous lampadaires.",
            "edge_case_note": "Confusion connue entre casque noir mat et chevelure sous faible luminosité.",
        },
    ]

    gt_entries = []
    preview_dir = VIDEOS_DIR / "previews"
    preview_dir.mkdir(parents=True, exist_ok=True)

    for cfg in configs:
        src_path = SOURCES_DIR / cfg["source"]
        img = cv2.imread(str(src_path))
        if img is None:
            raise FileNotFoundError(f"Source image missing: {src_path}")
        px1, py1, px2, py2 = cfg["plate_box"]
        quad = np.array([[px1, py1], [px2, py1], [px2, py2], [px1, py2]], dtype=np.float32)
        plate_img = render_mali_plate_rgba(cfg["line1"], cfg["line2"], region=cfg["region"])

        center = quad.mean(axis=0, keepdims=True)
        scaled_quad = center + (quad - center) * cfg["plate_scale"]
        img_with_plate = overlay_plate_perspective(
            img,
            plate_img,
            scaled_quad,
            contrast_alpha=cfg["contrast_alpha"],
            blur_ksize=cfg["blur_ksize"],
        )
        print(f"[PLATE] {cfg['filename']}: placed at {scaled_quad.round(0).tolist()}")

        # Save preview PNG so we can inspect plate alignment
        cv2.imwrite(str(preview_dir / f"{pathlib.Path(cfg['filename']).stem}.jpg"), cv2.resize(img_with_plate, (1280, 720)))

        out_mp4 = VIDEOS_DIR / cfg["filename"]
        generate_video_from_scene(
            img_with_plate,
            out_mp4,
            camera_label=cfg["camera_label"],
            condition=cfg["condition"],
            fps=15,
            duration_s=8.0,
            add_dust_haze=cfg["add_dust_haze"],
            add_night_noise=cfg["add_night_noise"],
        )

        gt_entries.append(
            {
                "filename": cfg["filename"],
                "condition": cfg["condition"],
                "condition_label": cfg["condition_label"],
                "label": cfg["label"],
                "has_no_helmet_violation": cfg["has_no_helmet_violation"],
                "plate_number": cfg["plate_number"],
                "description": cfg["description"],
                "edge_case_note": cfg["edge_case_note"],
                "track_id": 1,
            }
        )

    gt_payload = {
        "disclaimer": "Vérité terrain du jeu de test MVP (scènes Bamako synthétiques + plaques fictives).",
        "generated_at": "2026-12-21T07:15:00Z",
        "videos": gt_entries,
    }
    (VIDEOS_DIR / "ground_truth.json").write_text(json.dumps(gt_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    export_cvat_xml(gt_entries, VIDEOS_DIR / "cvat_annotations.xml")
    download_wikimedia_clip()
    print("[DONE] All test videos, ground_truth.json, and cvat_annotations.xml generated.")


if __name__ == "__main__":
    main()
