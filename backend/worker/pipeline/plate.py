from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass
from typing import Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort
from rapidocr_onnxruntime import RapidOCR

logger = logging.getLogger("worker.plate")


@dataclass
class PlateResult:
    raw_text: str
    normalized_plate: str
    format_detected: str
    det_score: float
    ocr_score: float
    plate_bbox: Optional[Tuple[int, int, int, int]]  # in full frame coords
    plate_crop_bgr: Optional[np.ndarray]


def normalize_mali_plate(raw_text: str) -> tuple[str, str]:
    """
    Normalize OCR output against Mali license plate formats:
    - MALI_NEW: LL CCC LL (e.g. 'AB 412 CD')
    - MALI_CLASSIC: LL CCCC MD (e.g. 'BK 8821 MD')
    Strips common side/header noise tokens like 'ML', 'MALI', 'BKO', 'A1'..'A7'.
    """
    cleaned = re.sub(r"[^A-Z0-9 ]+", " ", (raw_text or "").upper())
    tokens = [t for t in cleaned.split() if t]
    # Remove known border tokens when other tokens remain
    filtered = [t for t in tokens if t not in {"ML", "MALI", "BKO", "SKO", "KAY", "MOP", "SEG", "KOU"}]
    filtered = [t for t in filtered if not re.fullmatch(r"A[1-7]", t)]
    compact = "".join(filtered) if filtered else "".join(tokens)

    # Pattern 1: LL CCC LL (e.g. AB412CD)
    m_new = re.search(r"([A-Z]{2})([0-9OILBS]{3})([A-Z]{2})", compact)
    if m_new:
        g1, g2, g3 = m_new.groups()
        g2 = g2.replace("O", "0").replace("I", "1").replace("L", "1").replace("B", "8").replace("S", "5")
        if g2.isdigit():
            return f"{g1} {g2} {g3}", "MALI_NEW"

    # Pattern 2: LL CCCC LL (classic Bamako/regional e.g. BK8821MD)
    m_cls = re.search(r"([A-Z]{2})([0-9OILBS]{4})([A-Z]{2})", compact)
    if m_cls:
        g1, g2, g3 = m_cls.groups()
        g2 = g2.replace("O", "0").replace("I", "1").replace("L", "1").replace("B", "8").replace("S", "5")
        if g2.isdigit():
            return f"{g1} {g2} {g3}", "MALI_CLASSIC"

    # Fallback: clean compact string
    return compact[:12], "UNKNOWN"


def _letterbox_384(img: np.ndarray, size: int = 384) -> tuple[np.ndarray, float, int, int]:
    h, w = img.shape[:2]
    r = min(size / h, size / w)
    nw, nh = int(round(w * r)), int(round(h * r))
    resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    pad_w = (size - nw) // 2
    pad_h = (size - nh) // 2
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[pad_h : pad_h + nh, pad_w : pad_w + nw] = resized
    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    chw = np.transpose(rgb, (2, 0, 1))[None, :, :, :]
    return np.ascontiguousarray(chw), r, pad_w, pad_h


class PlateReader:
    """
    Event-driven License Plate Detector (YOLOv9-T ONNX, MIT) + OCR (RapidOCR/PaddleOCR ONNX, Apache 2.0).
    """

    def __init__(
        self,
        det_model_path: str,
        det_conf_threshold: float = 0.20,
        intra_op_threads: int = 2,
    ):
        if not os.path.exists(det_model_path):
            raise FileNotFoundError(f"Plate detector model not found: {det_model_path}")
        self.det_conf_threshold = det_conf_threshold
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads
        opts.inter_op_num_threads = 1
        self.det_session = ort.InferenceSession(
            det_model_path, sess_options=opts, providers=["CPUExecutionProvider"]
        )
        self.det_input_name = self.det_session.get_inputs()[0].name
        self.det_input_shape = self.det_session.get_inputs()[0].shape
        self.det_size = int(self.det_input_shape[-1]) if isinstance(self.det_input_shape[-1], int) else 384

        # RapidOCR (Apache 2.0 PP-OCRv4 ONNX CPU)
        self.ocr = RapidOCR()

    def _detect_plate_in_crop(self, crop_bgr: np.ndarray) -> tuple[Optional[Tuple[int, int, int, int]], float]:
        h_c, w_c = crop_bgr.shape[:2]
        tensor, ratio, pad_w, pad_h = _letterbox_384(crop_bgr, self.det_size)
        outputs = self.det_session.run(None, {self.det_input_name: tensor})
        arr = np.asarray(outputs[0])
        # Support end2end format: [N, 7] -> (batch_id, x1, y1, x2, y2, cls_id, score)
        # or [1, N, 6] -> (x1, y1, x2, y2, score, cls_id)
        best_box = None
        best_score = 0.0

        if arr.ndim == 2 and arr.shape[1] >= 7:
            for row in arr:
                score = float(row[6])
                if score > best_score and score >= self.det_conf_threshold:
                    x1 = (float(row[1]) - pad_w) / ratio
                    y1 = (float(row[2]) - pad_h) / ratio
                    x2 = (float(row[3]) - pad_w) / ratio
                    y2 = (float(row[4]) - pad_h) / ratio
                    best_score = score
                    best_box = (x1, y1, x2, y2)
        elif arr.ndim == 3 and arr.shape[-1] >= 6:
            for row in arr[0]:
                score = float(row[4])
                if score > best_score and score >= self.det_conf_threshold:
                    x1 = (float(row[0]) - pad_w) / ratio
                    y1 = (float(row[1]) - pad_h) / ratio
                    x2 = (float(row[2]) - pad_w) / ratio
                    y2 = (float(row[3]) - pad_h) / ratio
                    best_score = score
                    best_box = (x1, y1, x2, y2)

        if best_box is None:
            return None, 0.0
        px1 = int(max(0, np.floor(best_box[0])))
        py1 = int(max(0, np.floor(best_box[1])))
        px2 = int(min(w_c, np.ceil(best_box[2])))
        py2 = int(min(h_c, np.ceil(best_box[3])))
        if px2 - px1 < 10 or py2 - py1 < 6:
            return None, 0.0
        return (px1, py1, px2, py2), best_score

    def _enhance_for_ocr(self, plate_bgr: np.ndarray) -> np.ndarray:
        h, w = plate_bgr.shape[:2]
        if h < 64:
            scale = 80.0 / max(1, h)
            plate_bgr = cv2.resize(
                plate_bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC
            )
        # Light CLAHE on luminance channel for dust/night resilience
        lab = cv2.cvtColor(plate_bgr, cv2.COLOR_BGR2LAB)
        l, a, b = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(4, 4))
        l2 = clahe.apply(l)
        enhanced = cv2.cvtColor(cv2.merge((l2, a, b)), cv2.COLOR_LAB2BGR)
        # Add clean white quiet zone border to help OCR detector
        enhanced = cv2.copyMakeBorder(
            enhanced, 8, 8, 12, 12, cv2.BORDER_CONSTANT, value=(245, 245, 245)
        )
        return enhanced

    def _run_ocr(self, img_bgr: np.ndarray) -> tuple[str, float]:
        res, _ = self.ocr(img_bgr)
        if not res:
            return "", 0.0
        # Sort boxes top-to-bottom then left-to-right (handles 2-line motorcycle plates!)
        items = []
        for entry in res:
            box, text, score = entry
            ys = [pt[1] for pt in box]
            xs = [pt[0] for pt in box]
            cy = sum(ys) / len(ys)
            cx = sum(xs) / len(xs)
            items.append((cy, cx, str(text).strip(), float(score)))

        # Cluster into lines using y-coordinate proximity
        items.sort(key=lambda t: (round(t[0] / 25.0), t[1]))
        texts = [t[2] for t in items if t[2]]
        confs = [t[3] for t in items if t[2]]
        if not texts:
            return "", 0.0
        joined = " ".join(texts)
        avg_conf = float(sum(confs) / len(confs))
        return joined, avg_conf

    def read_plate(
        self,
        frame_bgr: np.ndarray,
        union_bbox: Tuple[int, int, int, int],
    ) -> PlateResult:
        h_img, w_img = frame_bgr.shape[:2]
        ux1, uy1, ux2, uy2 = union_bbox
        # Focus plate detection on the lower 60% of the motorcycle union bbox
        search_y1 = int(uy1 + 0.35 * (uy2 - uy1))
        search_y1 = max(0, min(search_y1, h_img - 10))
        search_crop = frame_bgr[search_y1:uy2, ux1:ux2]
        if search_crop.size == 0:
            return PlateResult("", "", "UNKNOWN", 0.0, 0.0, None, None)

        local_box, det_score = self._detect_plate_in_crop(search_crop)
        if local_box is None:
            # Try full motorcycle union crop as fallback
            full_crop = frame_bgr[uy1:uy2, ux1:ux2]
            local_box, det_score = self._detect_plate_in_crop(full_crop)
            if local_box is not None:
                fx1, fy1, fx2, fy2 = (
                    ux1 + local_box[0],
                    uy1 + local_box[1],
                    ux1 + local_box[2],
                    uy1 + local_box[3],
                )
            else:
                return PlateResult("", "", "UNKNOWN", 0.0, 0.0, None, None)
        else:
            fx1, fy1, fx2, fy2 = (
                ux1 + local_box[0],
                search_y1 + local_box[1],
                ux1 + local_box[2],
                search_y1 + local_box[3],
            )

        # Add generous small margin around detected plate for crisp OCR
        pw = fx2 - fx1
        ph = fy2 - fy1
        pad_x = max(4, int(pw * 0.08))
        pad_y = max(3, int(ph * 0.12))
        cx1 = max(0, fx1 - pad_x)
        cy1 = max(0, fy1 - pad_y)
        cx2 = min(w_img, fx2 + pad_x)
        cy2 = min(h_img, fy2 + pad_y)
        plate_crop = frame_bgr[cy1:cy2, cx1:cx2].copy()
        if plate_crop.size == 0:
            return PlateResult("", "", "UNKNOWN", det_score, 0.0, None, None)

        # Run OCR on enhanced crop and raw upscaled crop, pick best Mali-matched or highest confidence
        enhanced = self._enhance_for_ocr(plate_crop)
        raw_text_e, conf_e = self._run_ocr(enhanced)
        norm_e, fmt_e = normalize_mali_plate(raw_text_e)

        upscaled_raw = plate_crop
        if plate_crop.shape[0] < 64:
            sc = 80.0 / max(1, plate_crop.shape[0])
            upscaled_raw = cv2.resize(
                plate_crop, (int(plate_crop.shape[1] * sc), int(plate_crop.shape[0] * sc)), interpolation=cv2.INTER_CUBIC
            )
        raw_text_r, conf_r = self._run_ocr(upscaled_raw)
        norm_r, fmt_r = normalize_mali_plate(raw_text_r)

        score_e = conf_e + (0.25 if fmt_e in ("MALI_NEW", "MALI_CLASSIC") else 0.0)
        score_r = conf_r + (0.25 if fmt_r in ("MALI_NEW", "MALI_CLASSIC") else 0.0)
        if score_e >= score_r:
            raw_best, norm_best, fmt_best, conf_best = raw_text_e, norm_e, fmt_e, conf_e
        else:
            raw_best, norm_best, fmt_best, conf_best = raw_text_r, norm_r, fmt_r, conf_r

        return PlateResult(
            raw_text=raw_best,
            normalized_plate=norm_best,
            format_detected=fmt_best,
            det_score=round(float(det_score), 4),
            ocr_score=round(float(conf_best), 4),
            plate_bbox=(cx1, cy1, cx2, cy2),
            plate_crop_bgr=plate_crop,
        )
