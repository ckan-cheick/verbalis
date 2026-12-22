from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Dict, List, Tuple

import cv2
import numpy as np
import onnxruntime as ort

from .detector import Detection


@dataclass
class HelmetResult:
    no_helmet_score: float
    helmet_score: float
    has_no_helmet: bool
    rider_breakdown: Dict[str, Dict[str, float]]
    union_bbox: Tuple[int, int, int, int]  # x1, y1, x2, y2
    crop_bgr: np.ndarray


def compute_rider_union_bbox(
    moto_bbox: Tuple[float, float, float, float],
    person_dets: List[Detection],
    frame_shape: Tuple[int, int, int],
    margin_ratio: float = 0.15,
) -> Tuple[int, int, int, int]:
    """
    Merge a motorcycle bounding box with overlapping/seated person boxes,
    then expand by +15% margin (per helmet_classifier.onnx model card).
    """
    h_img, w_img = frame_shape[:2]
    x1, y1, x2, y2 = moto_bbox
    mw = max(1.0, x2 - x1)
    mh = max(1.0, y2 - y1)
    ux1, uy1, ux2, uy2 = x1, y1, x2, y2

    for p in person_dets:
        px1, py1, px2, py2 = p.bbox
        pcx = (px1 + px2) / 2.0
        pcy = (py1 + py2) / 2.0
        # Associate person if horizontally aligned with moto and overlapping or directly above seat
        horiz_ok = (x1 - 0.30 * mw) <= pcx <= (x2 + 0.30 * mw)
        vert_ok = (y1 - 1.15 * mh) <= pcy <= (y2 + 0.10 * mh)
        overlap_x = max(0.0, min(x2, px2) - max(x1, px1))
        overlap_y = max(0.0, min(y2 + 0.1 * mh, py2) - max(y1 - 0.9 * mh, py1))
        if (horiz_ok and vert_ok) and (overlap_x > 0.15 * min(mw, px2 - px1) and overlap_y > 0):
            ux1 = min(ux1, px1)
            uy1 = min(uy1, py1)
            ux2 = max(ux2, px2)
            uy2 = max(uy2, py2)

    bw = ux2 - ux1
    bh = uy2 - uy1
    mx = bw * margin_ratio
    my = bh * margin_ratio
    ix1 = int(max(0, np.floor(ux1 - mx)))
    iy1 = int(max(0, np.floor(uy1 - my)))
    ix2 = int(min(w_img, np.ceil(ux2 + mx)))
    iy2 = int(min(h_img, np.ceil(uy2 + my)))
    return (ix1, iy1, max(ix1 + 1, ix2), max(iy1 + 1, iy2))


class HelmetClassifier:
    """
    CC-BY-4.0 / ConvNeXt-Tiny (Apache 2.0) multi-rider helmet classifier.
    Input: BGR uint8 [1, 224, 224, 3]. Output: probabilities [1, 5, 3].
    Positions: P0,D,P1,P2,P3 — Classes: absent,helmet,no_helmet.
    """

    def __init__(
        self,
        model_path: str,
        no_helmet_threshold: float = 0.55,
        intra_op_threads: int = 2,
    ):
        if not os.path.exists(model_path):
            raise FileNotFoundError(f"Helmet classifier model not found: {model_path}")
        self.no_helmet_threshold = no_helmet_threshold
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            model_path, sess_options=opts, providers=["CPUExecutionProvider"]
        )
        self.input_name = self.session.get_inputs()[0].name
        meta = self.session.get_modelmeta().custom_metadata_map or {}
        self.positions = meta.get("positions", "P0,D,P1,P2,P3").split(",")
        self.classes = meta.get("classes", "absent,helmet,no_helmet").split(",")
        self.idx_absent = self.classes.index("absent") if "absent" in self.classes else 0
        self.idx_helmet = self.classes.index("helmet") if "helmet" in self.classes else 1
        self.idx_no_helmet = self.classes.index("no_helmet") if "no_helmet" in self.classes else 2

    def classify_crop(self, crop_bgr: np.ndarray, union_bbox: Tuple[int, int, int, int]) -> HelmetResult:
        resized = cv2.resize(crop_bgr, (224, 224), interpolation=cv2.INTER_AREA)
        inp = np.ascontiguousarray(resized[None, :, :, :], dtype=np.uint8)
        probs = self.session.run(None, {self.input_name: inp})[0][0]  # (5, 3)

        rider_breakdown: Dict[str, Dict[str, float]] = {}
        max_no_helmet = 0.0
        max_helmet_driver = 0.0

        for pos, vec in zip(self.positions, probs):
            p_abs = float(vec[self.idx_absent])
            p_hel = float(vec[self.idx_helmet])
            p_no = float(vec[self.idx_no_helmet])
            label_idx = int(np.argmax(vec))
            rider_breakdown[pos] = {
                "absent": round(p_abs, 4),
                "helmet": round(p_hel, 4),
                "no_helmet": round(p_no, 4),
                "predicted": self.classes[label_idx],
            }
            if pos in ("D", "P1", "P2", "P3"):
                if p_no > max_no_helmet:
                    max_no_helmet = p_no
            if pos == "D":
                max_helmet_driver = p_hel

        return HelmetResult(
            no_helmet_score=round(max_no_helmet, 4),
            helmet_score=round(max_helmet_driver, 4),
            has_no_helmet=max_no_helmet >= self.no_helmet_threshold,
            rider_breakdown=rider_breakdown,
            union_bbox=union_bbox,
            crop_bgr=crop_bgr,
        )

    def classify_motorcycle(
        self,
        frame_bgr: np.ndarray,
        moto_bbox: Tuple[float, float, float, float],
        person_dets: List[Detection],
    ) -> HelmetResult:
        ub = compute_rider_union_bbox(moto_bbox, person_dets, frame_bgr.shape, margin_ratio=0.15)
        crop = frame_bgr[ub[1] : ub[3], ub[0] : ub[2]].copy()
        return self.classify_crop(crop, ub)
