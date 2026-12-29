"""Vehicles driving against the direction of a one-way road or lane."""

from __future__ import annotations

from collections import deque
from typing import Any, Deque, Dict, Optional, Tuple

import cv2
import numpy as np

from .line_crossing import BBox, LineCrossing, parse_line

OPPOSITE = {"FORWARD": "BACKWARD", "BACKWARD": "FORWARD"}
HISTORY = 15
# When a vehicle hides another one, the tracker may hand its number to the vehicle behind: the
# track then jumps backwards at once. A vehicle really driving the wrong way keeps doing it, so
# this distance (in vehicle heights) must remain once the biggest jump is taken away.
MIN_STEADY_TRAVEL = 0.35


class WrongWayAnalyzer:
    """
    Reads `wrong_way_line` and `allowed_direction` from camera.roi_config. The line must only
    cover lanes that all go the same way: on a two-way road, everyone opposite would be accused.
    """

    def __init__(self, roi_config: Optional[Dict[str, Any]] = None):
        cfg = roi_config or {}
        self.allowed_direction = cfg.get("allowed_direction")
        line = parse_line(cfg.get("wrong_way_line"))
        # Without the allowed direction nobody can be wrong.
        self.line = line if self.allowed_direction in OPPOSITE else None
        self._crossing = LineCrossing(self.line, OPPOSITE.get(self.allowed_direction, "ANY"))
        self._sign = -1.0 if self.allowed_direction == "FORWARD" else 1.0
        self._distances: Dict[int, Deque[float]] = {}
        self._to_confirm: set[int] = set()
        self.reported: set[int] = set()

    @property
    def is_configured(self) -> bool:
        return self.line is not None

    def check(self, track_id: int, bbox: BBox, frame_shape: Tuple[int, ...]) -> bool:
        """True once per vehicle, when it is past the line in the forbidden direction."""
        if self.line is None or track_id in self.reported:
            return False
        # Positive on the side only a wrong-way vehicle drives to.
        distance = self._sign * self._crossing.distance(bbox, frame_shape)
        distances = self._distances.setdefault(track_id, deque(maxlen=HISTORY))
        distances.append(distance)
        if self._crossing.update(track_id, bbox, frame_shape) is not None:
            self._to_confirm.add(track_id)
        if track_id not in self._to_confirm:
            return False
        if distance < 0:
            # Back on the right side: it may still do it later.
            self._to_confirm.discard(track_id)
            self._crossing.crossed.discard(track_id)
            return False
        biggest_jump = max(0.0, float(np.max(np.diff(distances))))
        if distances[-1] - distances[0] - biggest_jump < MIN_STEADY_TRAVEL * float(bbox[3] - bbox[1]):
            return False
        self._to_confirm.discard(track_id)
        self.reported.add(track_id)
        return True

    def draw_overlay(self, canvas: np.ndarray) -> np.ndarray:
        if self.line is None:
            return canvas
        h, w = canvas.shape[:2]
        a, b = [np.array([x * w, y * h]) for x, y in self.line]
        colour = (250, 204, 21)[::-1]
        cv2.line(canvas, tuple(int(v) for v in a), tuple(int(v) for v in b), colour, 3, cv2.LINE_AA)
        along = (b - a) / max(1e-6, float(np.hypot(*(b - a))))
        allowed = np.array([-along[1], along[0]]) * -self._sign
        middle = (a + b) / 2
        tip = middle + allowed * 48
        cv2.arrowedLine(
            canvas, tuple(int(v) for v in middle), tuple(int(v) for v in tip), colour, 3, cv2.LINE_AA, tipLength=0.4
        )
        cv2.putText(
            canvas, "SENS AUTORISE", (int(middle[0]) + 12, max(20, int(middle[1]) - 8)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.48, colour, 2, cv2.LINE_AA,
        )
        return canvas
