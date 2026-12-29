from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Deque, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .detector import Detection
from .line_crossing import DIRECTIONS, LineCrossing, parse_line


@dataclass
class RedLightCrossingEvent:
    track_id: int
    traffic_light_state: str
    red_confidence: float
    stop_line_crossed: bool


def classify_traffic_light_crop(crop_bgr: np.ndarray) -> Tuple[str, float]:
    """
    Estimate traffic light color state (RED / AMBER / GREEN / UNKNOWN) via HSV
    analysis across upper (red), middle (amber), and lower (green) bands.
    """
    if crop_bgr is None or crop_bgr.size == 0 or crop_bgr.shape[0] < 9 or crop_bgr.shape[1] < 5:
        return "UNKNOWN", 0.0
    if crop_bgr.shape[1] > crop_bgr.shape[0] * 1.3:
        # Horizontal light, red on the left: turn it so that red is on top.
        crop_bgr = cv2.rotate(crop_bgr, cv2.ROTATE_90_CLOCKWISE)

    hsv = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2HSV)
    h, w = hsv.shape[:2]
    # Trim thin border edges to ignore pole/sky background
    mx = max(0, int(w * 0.12))
    inner = hsv[:, mx : max(mx + 1, w - mx)]
    ih = inner.shape[0]

    top = inner[0 : max(1, int(ih * 0.36)), :]
    mid = inner[int(ih * 0.30) : max(int(ih * 0.30) + 1, int(ih * 0.70)), :]
    bot = inner[int(ih * 0.64) : ih, :]

    def weighted_mask_score(region: np.ndarray, masks: List[np.ndarray]) -> float:
        m = np.zeros(region.shape[:2], dtype=bool)
        for part in masks:
            m |= part > 0
        if not np.any(m):
            return 0.0
        # Weight pixels by brightness * saturation so glowing lamps beat dull paint
        val = region[:, :, 2].astype(np.float32) / 255.0
        sat = region[:, :, 1].astype(np.float32) / 255.0
        return float((val[m] * sat[m]).sum()) / float(max(1, region.shape[0] * region.shape[1]))

    red_m1 = cv2.inRange(top, np.array([0, 90, 120]), np.array([12, 255, 255]))
    red_m2 = cv2.inRange(top, np.array([162, 90, 120]), np.array([180, 255, 255]))
    red_score = weighted_mask_score(top, [red_m1, red_m2])

    amber_m = cv2.inRange(mid, np.array([13, 100, 130]), np.array([34, 255, 255]))
    amber_score = weighted_mask_score(mid, [amber_m])

    green_m = cv2.inRange(bot, np.array([40, 75, 110]), np.array([98, 255, 255]))
    green_score = weighted_mask_score(bot, [green_m])

    scores = {"RED": red_score, "AMBER": amber_score, "GREEN": green_score}
    best_state = max(scores, key=lambda k: scores[k])
    best_val = scores[best_state]
    total = sum(scores.values()) + 1e-6

    if best_val < 0.015:
        return "UNKNOWN", 0.0
    confidence = min(0.99, max(0.0, best_val / total))
    return best_state, round(float(confidence), 4)


class RedLightAnalyzer:
    """
    Monitors a configured traffic light box (or auto-detected YOLOX traffic_light)
    and a calibrated stop_line from camera.roi_config.
    """

    def __init__(self, roi_config: Optional[Dict[str, Any]] = None):
        cfg = roi_config or {}
        self.traffic_light_box: Optional[List[float]] = None
        tl = cfg.get("traffic_light_box")
        if isinstance(tl, list) and len(tl) == 4:
            self.traffic_light_box = [float(v) for v in tl]

        self.stop_line = parse_line(cfg.get("stop_line"))
        direction = str(cfg.get("crossing_direction") or "ANY").upper()
        self.crossing_direction = direction if direction in DIRECTIONS else "ANY"

        self._history: Deque[Tuple[str, float]] = deque(maxlen=3)
        self._last_light_bbox_px: Optional[Tuple[int, int, int, int]] = None
        self._crossing = LineCrossing(self.stop_line, self.crossing_direction)
        self.current_state: str = "UNKNOWN"
        self.current_red_score: float = 0.0

    @property
    def is_stop_line_configured(self) -> bool:
        return self.stop_line is not None

    def _resolve_light_bbox(
        self, frame_shape: Tuple[int, int, int], traffic_light_dets: List[Detection]
    ) -> Optional[Tuple[int, int, int, int]]:
        h, w = frame_shape[:2]
        if self.traffic_light_box is not None:
            x1, y1, x2, y2 = self.traffic_light_box
            px1 = int(max(0, min(w - 1, min(x1, x2) * w)))
            py1 = int(max(0, min(h - 1, min(y1, y2) * h)))
            px2 = int(max(px1 + 1, min(w, max(x1, x2) * w)))
            py2 = int(max(py1 + 1, min(h, max(y1, y2) * h)))
            return (px1, py1, px2, py2)

        # Automatic fallback: pick most confident traffic_light in upper 60% of frame
        upper = [d for d in traffic_light_dets if (d.bbox[1] + d.bbox[3]) * 0.5 <= h * 0.65]
        if not upper:
            return None
        best = max(upper, key=lambda d: d.score)
        x1, y1, x2, y2 = best.bbox
        return (
            int(max(0, x1)),
            int(max(0, y1)),
            int(min(w, max(x1 + 1, x2))),
            int(min(h, max(y1 + 1, y2))),
        )

    def update_light_state(
        self, frame_bgr: np.ndarray, traffic_light_dets: List[Detection]
    ) -> Tuple[str, float]:
        bbox = self._resolve_light_bbox(frame_bgr.shape, traffic_light_dets)
        self._last_light_bbox_px = bbox
        if bbox is None:
            self.current_state = "UNKNOWN"
            self.current_red_score = 0.0
            return self.current_state, self.current_red_score

        x1, y1, x2, y2 = bbox
        crop = frame_bgr[y1:y2, x1:x2]
        state, conf = classify_traffic_light_crop(crop)
        self._history.append((state, conf))

        # Temporal smoothing over last 3 frames
        counts: Dict[str, int] = {}
        confs: Dict[str, List[float]] = {}
        for st, cf in self._history:
            counts[st] = counts.get(st, 0) + 1
            confs.setdefault(st, []).append(cf)
        smooth_state = max(counts, key=lambda k: (counts[k], float(np.mean(confs[k]))))
        smooth_conf = float(np.mean(confs[smooth_state]))

        self.current_state = smooth_state
        self.current_red_score = round(smooth_conf if smooth_state == "RED" else 0.0, 4)
        return self.current_state, self.current_red_score

    def check_track_crossing(
        self,
        track_id: int,
        bbox: Tuple[float, float, float, float],
        frame_shape: Tuple[int, int, int],
    ) -> Optional[RedLightCrossingEvent]:
        # What counts is the light at the moment the line was reached.
        red_now = self.current_red_score if self.current_state == "RED" else 0.0
        crossing = self._crossing.update(track_id, bbox, frame_shape, note=red_now)
        if crossing is None or crossing.note < 0.55:
            return None
        return RedLightCrossingEvent(
            track_id=track_id,
            traffic_light_state="RED",
            red_confidence=crossing.note,
            stop_line_crossed=True,
        )

    @property
    def crossed_count(self) -> int:
        """Vehicles that crossed the line, whatever the light."""
        return len(self._crossing.crossed)

    def draw_overlay(self, canvas: np.ndarray) -> np.ndarray:
        h, w = canvas.shape[:2]
        is_red = self.current_state == "RED"

        if self.stop_line is not None:
            p1 = (int(self.stop_line[0][0] * w), int(self.stop_line[0][1] * h))
            p2 = (int(self.stop_line[1][0] * w), int(self.stop_line[1][1] * h))
            line_color = (48, 59, 255) if is_red else (34, 197, 94)
            cv2.line(canvas, p1, p2, line_color, 3, cv2.LINE_AA)
            mid = ((p1[0] + p2[0]) // 2, max(20, (p1[1] + p2[1]) // 2 - 8))
            cv2.putText(
                canvas,
                "LIGNE D'EFFET (ROUGE)" if is_red else "LIGNE D'EFFET",
                mid,
                cv2.FONT_HERSHEY_SIMPLEX,
                0.48,
                line_color,
                2,
                cv2.LINE_AA,
            )

        if self._last_light_bbox_px is not None:
            x1, y1, x2, y2 = self._last_light_bbox_px
            if is_red:
                color = (48, 59, 255)
                label = f"FEU ROUGE {self.current_red_score:.2f}"
            elif self.current_state == "AMBER":
                color = (0, 180, 255)
                label = "FEU ORANGE"
            elif self.current_state == "GREEN":
                color = (34, 197, 94)
                label = "FEU VERT"
            else:
                color = (148, 163, 184)
                label = "FEU ?"
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)
            cv2.putText(
                canvas,
                label,
                (x1, max(18, y1 - 6)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.48,
                color,
                2,
                cv2.LINE_AA,
            )
        return canvas
