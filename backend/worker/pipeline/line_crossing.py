"""Vehicles going past a line drawn on the picture, in one direction or both."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Deque, Dict, List, Optional, Tuple

import numpy as np

BBox = Tuple[float, float, float, float]
Point = Tuple[float, float]

# A vehicle has crossed once it stands this far past the line, in vehicle heights. The box of a
# car waiting at the line trembles, and gets shorter when another vehicle passes in front of it:
# its bottom edge then goes past the line although the car did not move.
CROSSING_MARGIN = 0.35
# A vehicle driving away gets smaller but keeps its proportions; a half-hidden one gets flatter.
# Below this share of its usual height/width ratio, wait for the box to be whole again.
CROSSING_MIN_SHAPE = 0.85
SHAPE_HISTORY = 15
DIRECTIONS = ("ANY", "TOP_TO_BOTTOM", "BOTTOM_TO_TOP", "FORWARD", "BACKWARD")


def parse_line(value: Any) -> Optional[List[List[float]]]:
    """[[x1, y1], [x2, y2]] in fractions of the picture, or None."""
    if not isinstance(value, list) or len(value) != 2:
        return None
    if not all(isinstance(point, list) and len(point) == 2 for point in value):
        return None
    return [[float(x), float(y)] for x, y in value]


def _segments_cross_side(p1: Point, p2: Point, a: Point, b: Point, direction: str = "ANY") -> bool:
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


def _distance_to_line(p: Point, a: Point, b: Point) -> float:
    """Signed distance in pixels, positive on the FORWARD side of a -> b."""
    length = max(1e-6, float(np.hypot(b[0] - a[0], b[1] - a[1])))
    return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length


@dataclass
class Crossing:
    # What the caller knew when the vehicle reached the line, such as the colour of the light.
    note: Any = None


class LineCrossing:
    """Tells, once per vehicle, that it went past the line."""

    def __init__(self, line: Optional[List[List[float]]], direction: str = "ANY"):
        self.line = line
        self.direction = direction
        self.crossed: set[int] = set()
        self._previous: Dict[int, Point] = {}
        # Tracks just past the line: the side they went to, and the note of that moment.
        self._reached: Dict[int, Tuple[float, Any]] = {}
        self._shapes: Dict[int, Deque[float]] = {}

    def distance(self, bbox: BBox, frame_shape: Tuple[int, ...]) -> float:
        """How far the wheels are past the line, in pixels: positive on its FORWARD side."""
        a, b = self._ends(frame_shape)
        return _distance_to_line(((bbox[0] + bbox[2]) * 0.5, float(bbox[3])), a, b)

    def _ends(self, frame_shape: Tuple[int, ...]) -> Tuple[Point, Point]:
        assert self.line is not None
        h, w = frame_shape[:2]
        return (self.line[0][0] * w, self.line[0][1] * h), (self.line[1][0] * w, self.line[1][1] * h)

    def update(
        self, track_id: int, bbox: BBox, frame_shape: Tuple[int, ...], note: Any = None
    ) -> Optional[Crossing]:
        curr = ((bbox[0] + bbox[2]) * 0.5, float(bbox[3]))
        prev = self._previous.get(track_id)
        self._previous[track_id] = curr
        height = float(bbox[3] - bbox[1])
        shape = height / max(1.0, float(bbox[2] - bbox[0]))
        shapes = self._shapes.setdefault(track_id, deque(maxlen=SHAPE_HISTORY))
        shapes.append(shape)

        if prev is None or self.line is None or track_id in self.crossed:
            return None

        a, b = self._ends(frame_shape)
        distance = _distance_to_line(curr, a, b)
        if track_id not in self._reached:
            if not _segments_cross_side(prev, curr, a, b, self.direction):
                return None
            # The side it drives to, known even when its wheels are exactly on the line.
            self._reached[track_id] = (1.0 if distance > _distance_to_line(prev, a, b) else -1.0, note)

        side, first_note = self._reached[track_id]
        if distance * side < 0:
            del self._reached[track_id]  # It went back behind the line.
            return None
        if distance * side < CROSSING_MARGIN * height or shape < CROSSING_MIN_SHAPE * float(np.median(shapes)):
            return None
        del self._reached[track_id]
        self.crossed.add(track_id)
        return Crossing(first_note)
