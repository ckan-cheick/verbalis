from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Tuple

import numpy as np
from scipy.optimize import linear_sum_assignment

from .detector import Detection


def _xyxy_to_xyah(bbox: Tuple[float, float, float, float]) -> np.ndarray:
    x1, y1, x2, y2 = bbox
    w = max(1.0, x2 - x1)
    h = max(1.0, y2 - y1)
    cx = x1 + w / 2.0
    cy = y1 + h / 2.0
    return np.array([cx, cy, w / h, h], dtype=np.float32)


def _xyah_to_xyxy(xyah: np.ndarray) -> Tuple[float, float, float, float]:
    cx, cy, a, h = xyah
    h = max(1.0, float(h))
    w = max(1.0, float(a) * h)
    return (float(cx - w / 2.0), float(cy - h / 2.0), float(cx + w / 2.0), float(cy + h / 2.0))


def _iou_matrix(boxes_a: List[Tuple[float, float, float, float]], boxes_b: List[Tuple[float, float, float, float]]) -> np.ndarray:
    if not boxes_a or not boxes_b:
        return np.zeros((len(boxes_a), len(boxes_b)), dtype=np.float32)
    a = np.array(boxes_a, dtype=np.float32)
    b = np.array(boxes_b, dtype=np.float32)
    xx1 = np.maximum(a[:, None, 0], b[None, :, 0])
    yy1 = np.maximum(a[:, None, 1], b[None, :, 1])
    xx2 = np.minimum(a[:, None, 2], b[None, :, 2])
    yy2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
    area_a = np.maximum(0.0, a[:, 2] - a[:, 0]) * np.maximum(0.0, a[:, 3] - a[:, 1])
    area_b = np.maximum(0.0, b[:, 2] - b[:, 0]) * np.maximum(0.0, b[:, 3] - b[:, 1])
    union = area_a[:, None] + area_b[None, :] - inter + 1e-6
    return inter / union


class SimpleKalman:
    """Constant-velocity Kalman filter on [cx, cy, a, h, vx, vy, va, vh]."""

    def __init__(self, xyah: np.ndarray):
        self.mean = np.zeros(8, dtype=np.float32)
        self.mean[:4] = xyah
        self.cov = np.eye(8, dtype=np.float32) * 10.0
        self.F = np.eye(8, dtype=np.float32)
        for i in range(4):
            self.F[i, i + 4] = 1.0
        self.H = np.eye(4, 8, dtype=np.float32)
        self.Q = np.eye(8, dtype=np.float32) * 0.5
        self.R = np.eye(4, dtype=np.float32) * 2.0

    def predict(self) -> np.ndarray:
        self.mean = self.F @ self.mean
        self.cov = self.F @ self.cov @ self.F.T + self.Q
        return self.mean[:4]

    def update(self, measurement: np.ndarray) -> None:
        y = measurement - self.H @ self.mean
        S = self.H @ self.cov @ self.H.T + self.R
        K = self.cov @ self.H.T @ np.linalg.inv(S)
        self.mean = self.mean + K @ y
        self.cov = (np.eye(8, dtype=np.float32) - K @ self.H) @ self.cov


@dataclass
class Track:
    track_id: int
    class_id: int
    class_name: str
    bbox: Tuple[float, float, float, float]
    score: float
    kf: SimpleKalman
    state: str = "TRACKED"  # TRACKED | LOST | REMOVED
    hits: int = 1
    age: int = 0
    time_since_update: int = 0
    last_frame_idx: int = 0
    history: List[Tuple[float, float]] = field(default_factory=list)

    def predict(self) -> None:
        pred_xyah = self.kf.predict()
        self.bbox = _xyah_to_xyxy(pred_xyah)
        self.age += 1
        self.time_since_update += 1

    def update(self, det: Detection, frame_idx: int) -> None:
        self.kf.update(_xyxy_to_xyah(det.bbox))
        self.bbox = det.bbox
        self.score = det.score
        self.state = "TRACKED"
        self.hits += 1
        self.time_since_update = 0
        self.last_frame_idx = frame_idx
        cx = (det.bbox[0] + det.bbox[2]) / 2.0
        cy = (det.bbox[1] + det.bbox[3]) / 2.0
        self.history.append((cx, cy))
        if len(self.history) > 40:
            self.history.pop(0)


class ByteTracker:
    """
    Two-stage ByteTrack multi-object tracker using Kalman prediction and Hungarian IoU matching.
    """

    def __init__(
        self,
        high_thresh: float = 0.45,
        low_thresh: float = 0.18,
        match_thresh_high: float = 0.25,
        match_thresh_low: float = 0.30,
        track_buffer: int = 30,
    ):
        self.high_thresh = high_thresh
        self.low_thresh = low_thresh
        self.match_thresh_high = match_thresh_high
        self.match_thresh_low = match_thresh_low
        self.track_buffer = track_buffer
        self.tracks: List[Track] = []
        self._next_id = 1

    def _associate(
        self, tracks: List[Track], dets: List[Detection], iou_thresh: float
    ) -> tuple[List[tuple[int, int]], List[int], List[int]]:
        if not tracks or not dets:
            return [], list(range(len(tracks))), list(range(len(dets)))

        iou = _iou_matrix([t.bbox for t in tracks], [d.bbox for d in dets])
        # Prevent cross-class matching
        for ti, tr in enumerate(tracks):
            for di, d in enumerate(dets):
                if tr.class_id != d.class_id:
                    iou[ti, di] = 0.0

        cost = 1.0 - iou
        row_ind, col_ind = linear_sum_assignment(cost)
        matched: List[tuple[int, int]] = []
        unmatched_t = set(range(len(tracks)))
        unmatched_d = set(range(len(dets)))

        for r, c in zip(row_ind, col_ind):
            if iou[r, c] >= iou_thresh:
                matched.append((int(r), int(c)))
                unmatched_t.discard(int(r))
                unmatched_d.discard(int(c))

        return matched, sorted(unmatched_t), sorted(unmatched_d)

    def update(self, detections: List[Detection], frame_idx: int) -> List[Track]:
        high_dets = [d for d in detections if d.score >= self.high_thresh]
        low_dets = [d for d in detections if self.low_thresh <= d.score < self.high_thresh]

        active_tracks = [t for t in self.tracks if t.state != "REMOVED"]
        for tr in active_tracks:
            tr.predict()

        # Stage 1: match active tracks with high-confidence detections
        matched_1, unmatched_t1, unmatched_d1 = self._associate(
            active_tracks, high_dets, self.match_thresh_high
        )
        for ti, di in matched_1:
            active_tracks[ti].update(high_dets[di], frame_idx)

        # Stage 2: match remaining active tracks with low-confidence detections
        rem_tracks = [active_tracks[i] for i in unmatched_t1 if active_tracks[i].state == "TRACKED"]
        matched_2, unmatched_t2, _ = self._associate(
            rem_tracks, low_dets, self.match_thresh_low
        )
        for r_idx, di in matched_2:
            rem_tracks[r_idx].update(low_dets[di], frame_idx)

        matched_rem_set = {unmatched_t1[i] for i in range(len(unmatched_t1)) if active_tracks[unmatched_t1[i]].time_since_update == 0}
        for ti in unmatched_t1:
            if ti not in matched_rem_set:
                active_tracks[ti].state = "LOST"

        # Spawn new tracks for unmatched high-confidence detections
        for di in unmatched_d1:
            det = high_dets[di]
            tr = Track(
                track_id=self._next_id,
                class_id=det.class_id,
                class_name=det.class_name,
                bbox=det.bbox,
                score=det.score,
                kf=SimpleKalman(_xyxy_to_xyah(det.bbox)),
                last_frame_idx=frame_idx,
            )
            tr.history.append(((det.bbox[0] + det.bbox[2]) / 2.0, (det.bbox[1] + det.bbox[3]) / 2.0))
            self._next_id += 1
            self.tracks.append(tr)

        # Purge stale lost tracks
        for tr in self.tracks:
            if tr.state == "LOST" and tr.time_since_update > self.track_buffer:
                tr.state = "REMOVED"
        self.tracks = [t for t in self.tracks if t.state != "REMOVED"]

        return [t for t in self.tracks if t.state == "TRACKED" and t.time_since_update == 0]
