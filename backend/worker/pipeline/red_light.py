from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Deque, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .detector import Detection


@dataclass
class RedLightCrossingEvent:
    track_id: int
    traffic_light_state: str
    red_confidence: float
    stop_line_crossed: bool


def _segments_cross_side(
    p1: Tuple[float, float],
    p2: Tuple[float, float],
    a: Tuple[float, float],
    b: Tuple[float, float],
    direction: str = "ANY",
) -> bool:
    """
    Check if movement segment p1 -> p2 crosses line segment a -> b.
    direction: 'ANY', 'TOP_TO_BOTTOM', 'BOTTOM_TO_TOP', or the side of the line a -> b the
    vehicles drive to: 'FORWARD' / 'BACKWARD', which also work on a steep line.
    """
    def ccw(ax, ay, bx, by, cx, cy):
        return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax)

    def intersects(p, q, r, s):
        return (ccw(p[0], p[1], r[0], r[1], s[0], s[1]) != ccw(q[0], q[1], r[0], r[1], s[0], s[1])) and (
            ccw(p[0], p[1], q[0], q[1], r[0], r[1]) != ccw(p[0], p[1], q[0], q[1], s[0], s[1])
        )

    if not intersects(p1, p2, a, b):
        return False

    if direction in ("FORWARD", "BACKWARD"):
        side = (b[0] - a[0]) * (p2[1] - p1[1]) - (b[1] - a[1]) * (p2[0] - p1[0])
        return side > 0 if direction == "FORWARD" else side < 0

    dy = p2[1] - p1[1]
    if direction == "TOP_TO_BOTTOM" and dy <= 1.0:
        return False
    if direction == "BOTTOM_TO_TOP" and dy >= -1.0:
        return False
    return True


def _distance_to_line(p: Tuple[float, float], a: Tuple[float, float], b: Tuple[float, float]) -> float:
    """Signed distance in pixels, positive on the FORWARD side of a -> b."""
    length = max(1e-6, float(np.hypot(b[0] - a[0], b[1] - a[1])))
    return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length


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


# A vehicle has crossed once it stands this far past the line, in vehicle heights. The box of a
# car waiting at the line trembles, and gets shorter when another vehicle passes in front of it:
# its bottom edge then goes past the line although the car did not move.
CROSSING_MARGIN = 0.35
# A vehicle driving away gets smaller but keeps its proportions; a half-hidden one gets flatter.
# Below this share of its usual height/width ratio, wait for the box to be whole again.
CROSSING_MIN_SHAPE = 0.85
SHAPE_HISTORY = 15
DIRECTIONS = ("ANY", "TOP_TO_BOTTOM", "BOTTOM_TO_TOP", "FORWARD", "BACKWARD")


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

        self.stop_line: Optional[List[List[float]]] = None
        sl = cfg.get("stop_line")
        if (
            isinstance(sl, list)
            and len(sl) == 2
            and isinstance(sl[0], list)
            and isinstance(sl[1], list)
            and len(sl[0]) == 2
            and len(sl[1]) == 2
        ):
            self.stop_line = [[float(sl[0][0]), float(sl[0][1])], [float(sl[1][0]), float(sl[1][1])]]

        direction = str(cfg.get("crossing_direction") or "ANY").upper()
        self.crossing_direction = direction if direction in DIRECTIONS else "ANY"

        self._history: Deque[Tuple[str, float]] = deque(maxlen=3)
        self._last_light_bbox_px: Optional[Tuple[int, int, int, int]] = None
        self._track_prev_pos: Dict[int, Tuple[float, float]] = {}
        self._crossed_tracks: set[int] = set()
        # Tracks just past the line, with the red score at that moment (0 when not red).
        self._crossing: Dict[int, Tuple[float, float]] = {}
        self._track_shapes: Dict[int, Deque[float]] = {}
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
        h, w = frame_shape[:2]
        curr = ((bbox[0] + bbox[2]) * 0.5, float(bbox[3]))
        prev = self._track_prev_pos.get(track_id)
        self._track_prev_pos[track_id] = curr
        height = float(bbox[3] - bbox[1])
        shape = height / max(1.0, float(bbox[2] - bbox[0]))
        shapes = self._track_shapes.setdefault(track_id, deque(maxlen=SHAPE_HISTORY))
        shapes.append(shape)

        if prev is None or self.stop_line is None or track_id in self._crossed_tracks:
            return None

        a = (self.stop_line[0][0] * w, self.stop_line[0][1] * h)
        b = (self.stop_line[1][0] * w, self.stop_line[1][1] * h)
        distance = _distance_to_line(curr, a, b)
        if track_id not in self._crossing:
            if not _segments_cross_side(prev, curr, a, b, self.crossing_direction):
                return None
            side = 1.0 if distance >= 0 else -1.0
            red_score = self.current_red_score if self.current_state == "RED" else 0.0
            self._crossing[track_id] = (side, red_score)

        side, red_score = self._crossing[track_id]
        if distance * side < 0:
            del self._crossing[track_id]  # It went back behind the line.
            return None
        if distance * side < CROSSING_MARGIN * height or shape < CROSSING_MIN_SHAPE * float(np.median(shapes)):
            return None
        # What counts is the light at the moment the line was reached.
        del self._crossing[track_id]
        self._crossed_tracks.add(track_id)
        if red_score < 0.55:
            return None
        return RedLightCrossingEvent(
            track_id=track_id,
            traffic_light_state="RED",
            red_confidence=red_score,
            stop_line_crossed=True,
        )

    @property
    def crossed_count(self) -> int:
        """Vehicles that crossed the line, whatever the light."""
        return len(self._crossed_tracks)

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
