from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort

from .detector import YoloxDetector

logger = logging.getLogger("worker.cabin")

UNREACHABLE = 2.0


@dataclass
class CabinResult:
    cabin_visible_score: float
    no_seatbelt_score: float
    phone_driving_score: float
    cell_phone_det_score: float
    cabin_bbox: Tuple[int, int, int, int]
    crop_bgr: np.ndarray


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-8:
        return vec
    return vec / norm


def phone_detection_score(detector: YoloxDetector, crop_bgr: np.ndarray) -> float:
    """How surely YOLOX sees a phone in the cabin (0 when it sees none)."""
    return max((d.score for d in detector.detect_classes(crop_bgr, allowed_class_ids={67}, score_thr=0.05)), default=0.0)


def extract_cabin_crop(
    frame_bgr: np.ndarray, vehicle_bbox: Tuple[float, float, float, float]
) -> Tuple[np.ndarray, Tuple[int, int, int, int]]:
    """Crop the windshield / front driver area of a car/truck/bus."""
    h_img, w_img = frame_bgr.shape[:2]
    x1, y1, x2, y2 = vehicle_bbox
    vw = max(1.0, x2 - x1)
    vh = max(1.0, y2 - y1)
    cx1 = int(max(0, x1 + 0.08 * vw))
    cx2 = int(min(w_img, x2 - 0.08 * vw))
    cy1 = int(max(0, y1 + 0.05 * vh))
    cy2 = int(min(h_img, y1 + 0.65 * vh))
    cx2 = max(cx1 + 1, cx2)
    cy2 = max(cy1 + 1, cy2)
    return frame_bgr[cy1:cy2, cx1:cx2].copy(), (cx1, cy1, cx2, cy2)


def driver_side(crop_bgr: np.ndarray) -> np.ndarray:
    """The half of the cabin where the driver sits: on the right of the picture, the wheel being on the left."""
    return crop_bgr[:, crop_bgr.shape[1] // 2 :]


class CabinInfractionClassifier:
    """
    Seat belt and phone, seen through the windshield.

    SigLIP 2 (Apache 2.0) turns the cabin into numbers; a small model trained by
    `eval.train_cabin` on annotated roadside photos reads them. An infraction is only checked if
    that model passed its exam on cameras it had never seen: without it, nothing is reported.
    """

    def __init__(self, model_path: str, head_path: str, intra_op_threads: int = 2, for_training: bool = False):
        # Scores are at most 1: an infraction without a proven model can never reach this.
        self.seatbelt_threshold = UNREACHABLE
        self.phone_threshold = UNREACHABLE
        self.available = False
        self.session: Optional[ort.InferenceSession] = None
        self.head: dict[str, np.ndarray] = {}

        if os.path.exists(head_path):
            with np.load(head_path) as data:
                self.head = {key: data[key] for key in data.files}
            for code, attribute in (("NO_SEATBELT", "seatbelt_threshold"), ("PHONE_DRIVING", "phone_threshold")):
                threshold = float(self.head.get(f"{code}_threshold", np.nan))
                if np.isfinite(threshold):
                    setattr(self, attribute, threshold)
        trained = min(self.seatbelt_threshold, self.phone_threshold) < UNREACHABLE
        if not (trained or for_training):
            logger.warning("Seat belt and phone are off: no model has passed its exam yet (%s).", head_path)
            return
        if not os.path.exists(model_path):
            logger.warning("SigLIP 2 model missing (%s); seat belt and phone are off.", model_path)
            return

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            model_path, sess_options=opts, providers=["CPUExecutionProvider"]
        )
        inp = self.session.get_inputs()[0]
        self.input_name = inp.name
        self.input_dtype = np.float16 if "float16" in str(inp.type).lower() else np.float32

        # Prefer pooler_output (2D [1, 768]) over last_hidden_state (3D)
        outputs = self.session.get_outputs()
        self.output_index = 0
        for i, out in enumerate(outputs):
            if "pooler" in out.name.lower() or len(out.shape) == 2:
                self.output_index = i
                break

        self.available = True
        logger.info("Cabin model loaded (seat belt: %s, phone: %s).", self.seatbelt_threshold, self.phone_threshold)

    def encode_image(self, crop_bgr: np.ndarray) -> Optional[np.ndarray]:
        if not self.available or self.session is None or crop_bgr is None or crop_bgr.size == 0:
            return None
        rgb = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(rgb, (224, 224), interpolation=cv2.INTER_AREA)
        arr = resized.astype(np.float32) / 255.0
        arr = (arr - 0.5) / 0.5
        tensor = np.ascontiguousarray(arr.transpose(2, 0, 1)[None, :, :, :], dtype=self.input_dtype)
        out = self.session.run(None, {self.input_name: tensor})[self.output_index]
        if out.ndim == 3:
            vec = out[0].mean(axis=0)
        else:
            vec = out[0]
        return _l2_normalize(vec.astype(np.float32))

    def _score(self, code: str, features: np.ndarray) -> float:
        value = float(features @ self.head[f"{code}_weights"] + self.head[f"{code}_bias"])
        return float(1.0 / (1.0 + np.exp(-np.clip(value, -30, 30))))

    def analyze_cabin(
        self,
        frame_bgr: np.ndarray,
        vehicle_bbox: Tuple[float, float, float, float],
        detector: Optional[YoloxDetector] = None,
        check_seatbelt: bool = True,
        check_phone: bool = True,
    ) -> Optional[CabinResult]:
        if not self.available:
            return None
        vw = vehicle_bbox[2] - vehicle_bbox[0]
        vh = vehicle_bbox[3] - vehicle_bbox[1]
        if vw < 130 or vh < 95:
            return None

        crop, cabin_bbox = extract_cabin_crop(frame_bgr, vehicle_bbox)
        driver = driver_side(crop)
        emb = self.encode_image(driver)
        if emb is None:
            return None

        # A car seen from behind or from above looks like none of the photos learnt from.
        readable = float(emb @ self.head["centroid"]) >= float(self.head["min_similarity"])
        no_seatbelt_score = phone_driving_score = cell_phone_det_score = 0.0
        if readable and check_seatbelt and self.seatbelt_threshold < UNREACHABLE:
            no_seatbelt_score = self._score("NO_SEATBELT", emb)
        if readable and check_phone and self.phone_threshold < UNREACHABLE:
            cell_phone_det_score = phone_detection_score(detector, driver) if detector is not None else 0.0
            phone_driving_score = self._score("PHONE_DRIVING", np.append(emb, cell_phone_det_score))

        return CabinResult(
            cabin_visible_score=float(readable),
            no_seatbelt_score=round(no_seatbelt_score, 4),
            phone_driving_score=round(phone_driving_score, 4),
            cell_phone_det_score=round(cell_phone_det_score, 4),
            cabin_bbox=cabin_bbox,
            crop_bgr=crop,
        )
