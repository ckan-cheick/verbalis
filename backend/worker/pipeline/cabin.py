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


@dataclass
class CabinResult:
    cabin_visible_score: float
    no_seatbelt_score: float
    phone_driving_score: float
    siglip_phone_score: float
    cell_phone_det_score: float
    cabin_bbox: Tuple[int, int, int, int]
    crop_bgr: np.ndarray


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-8:
        return vec
    return vec / norm


def _softmax2(pos_sim: float, neg_sim: float, temp: float = 12.0) -> float:
    a = pos_sim * temp
    b = neg_sim * temp
    m = max(a, b)
    ea = np.exp(a - m)
    eb = np.exp(b - m)
    return float(ea / (ea + eb))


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


class CabinInfractionClassifier:
    """
    Apache 2.0 Google SigLIP 2 Base FP16 zero-shot vision classifier for cabin
    infractions (NO_SEATBELT, PHONE_DRIVING), fused with YOLOX COCO class 67
    (cell_phone) detection on the zoomed windshield crop.
    """

    def __init__(
        self,
        model_path: str,
        prompts_path: str,
        seatbelt_threshold: float = 0.62,
        phone_threshold: float = 0.62,
        cabin_visibility_threshold: float = 0.45,
        intra_op_threads: int = 2,
    ):
        self.seatbelt_threshold = seatbelt_threshold
        self.phone_threshold = phone_threshold
        self.cabin_visibility_threshold = cabin_visibility_threshold
        self.available = False
        self.session: Optional[ort.InferenceSession] = None
        self.input_name = ""
        self.input_dtype: np.dtype = np.float32
        self.output_index = 0
        self.prompts: dict[str, np.ndarray] = {}

        if not os.path.exists(model_path) or not os.path.exists(prompts_path):
            logger.warning(
                "SigLIP 2 cabin model or prompts file missing (%s / %s); cabin AI disabled.",
                model_path,
                prompts_path,
            )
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

        data = np.load(prompts_path)
        for key in ("cabin_visible", "cabin_occluded", "no_seatbelt", "seatbelt_on", "phone_driving", "no_phone"):
            if key in data:
                self.prompts[key] = _l2_normalize(data[key].astype(np.float32).reshape(-1))

        self.available = len(self.prompts) == 6
        if self.available:
            dtype_label = "FP16" if self.input_dtype == np.float16 else "FP32"
            logger.info("SigLIP 2 %s cabin classifier loaded successfully (Apache 2.0).", dtype_label)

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
        emb = self.encode_image(crop)
        if emb is None:
            return None

        vis_score = _softmax2(
            float(np.dot(emb, self.prompts["cabin_visible"])),
            float(np.dot(emb, self.prompts["cabin_occluded"])),
            temp=12.0,
        )

        no_seatbelt_score = 0.0
        if check_seatbelt and vis_score >= self.cabin_visibility_threshold:
            no_seatbelt_score = _softmax2(
                float(np.dot(emb, self.prompts["no_seatbelt"])),
                float(np.dot(emb, self.prompts["seatbelt_on"])),
                temp=12.0,
            )

        siglip_phone_score = 0.0
        cell_phone_det_score = 0.0
        phone_driving_score = 0.0
        if check_phone and vis_score >= self.cabin_visibility_threshold:
            siglip_phone_score = _softmax2(
                float(np.dot(emb, self.prompts["phone_driving"])),
                float(np.dot(emb, self.prompts["no_phone"])),
                temp=12.0,
            )
            if detector is not None:
                phone_dets = detector.detect_classes(crop, allowed_class_ids={67}, score_thr=0.22)
                if phone_dets:
                    cell_phone_det_score = max(d.score for d in phone_dets)
            if cell_phone_det_score >= 0.25 and siglip_phone_score >= 0.45:
                phone_driving_score = min(0.99, max(siglip_phone_score, cell_phone_det_score) + 0.15)
            else:
                phone_driving_score = max(siglip_phone_score, cell_phone_det_score)

        return CabinResult(
            cabin_visible_score=round(vis_score, 4),
            no_seatbelt_score=round(no_seatbelt_score, 4),
            phone_driving_score=round(phone_driving_score, 4),
            siglip_phone_score=round(siglip_phone_score, 4),
            cell_phone_det_score=round(cell_phone_det_score, 4),
            cabin_bbox=cabin_bbox,
            crop_bgr=crop,
        )
