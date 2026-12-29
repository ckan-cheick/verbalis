"""
Red-light setup without expertise: watch the camera for a few seconds, find the traffic light,
the stop line and the direction of the traffic, or try out zones drawn by a person.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import requests

from .detector import Detection, YoloxDetector
from .live_stream import VEHICLE_CLASSES, _encode_jpeg, open_stream, read_snapshot
from .line_crossing import LineCrossing
from .red_light import RedLightAnalyzer, classify_traffic_light_crop
from .tracker import ByteTracker
from .wrong_way import WrongWayAnalyzer

logger = logging.getLogger("worker.calibration")

SAMPLE_FPS = 5.0
MAX_FRAMES = 150  # 30 s of traffic: a red light is usually seen within that time.
MAX_WIDTH = 1280
TRAFFIC_LIGHT = {9}
MAX_LIGHTS = 4
# 3 s: a vehicle driving away hardly moves on the picture once it is far, but it still does.
STANDING_FRAMES = 15

Box = Tuple[float, float, float, float]


# ----- Frames -----


def sample_frames(source: str, data_dir: Path, max_frames: int = MAX_FRAMES) -> List[bytes]:
    """
    About SAMPLE_FPS frames per second, kept as JPEG: raw frames would take hundreds of MB.
    A file is read faster than real time, a camera is filmed for as long as it takes.
    """
    is_url = "://" in source
    if is_url:
        cap, is_snapshot, error = open_stream(source, data_dir)
        if error:
            raise RuntimeError(error)
    else:
        cap, is_snapshot = cv2.VideoCapture(source), False
        if not cap.isOpened():
            raise RuntimeError("Vidéo illisible.")
    live = is_url and not source.lower().startswith("loop://")

    frames: List[bytes] = []
    try:
        if live:
            interval = 1.0 / SAMPLE_FPS
            end, next_at = time.monotonic() + max_frames * interval, 0.0
            while time.monotonic() < end and len(frames) < max_frames:
                if is_snapshot:
                    time.sleep(max(0.0, next_at - time.monotonic()))
                    frame = read_snapshot(source)
                else:
                    # Read everything: skipping would leave old pictures in the buffer.
                    ok, frame = cap.read()
                    frame = frame if ok else None
                if frame is None:
                    break
                if time.monotonic() >= next_at:
                    next_at = time.monotonic() + interval
                    frames.append(_encode_jpeg(_shrink(frame), 92))
        else:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            step = max(1, round((fps if 1.0 < fps <= 120.0 else 15.0) / SAMPLE_FPS))
            index = 0
            while len(frames) < max_frames and cap.grab():
                if index % step == 0:
                    ok, frame = cap.retrieve()
                    if ok and frame is not None:
                        frames.append(_encode_jpeg(_shrink(frame), 92))
                index += 1
    finally:
        if cap is not None:
            cap.release()
    if not frames:
        raise RuntimeError("Aucune image reçue.")
    return frames


def _shrink(frame: np.ndarray) -> np.ndarray:
    h, w = frame.shape[:2]
    return frame if w <= MAX_WIDTH else cv2.resize(frame, (MAX_WIDTH, int(h * MAX_WIDTH / w)))


def _decode(jpeg: bytes) -> np.ndarray:
    return cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)


def camera_moves(frames: List[bytes]) -> bool:
    """Zones drawn on a picture mean nothing if the camera turns, or is held in the hand."""
    if len(frames) < 2:
        return False
    first, last = (
        cv2.resize(cv2.cvtColor(_decode(jpeg), cv2.COLOR_BGR2GRAY), (320, 180)).astype(np.float32)
        for jpeg in (frames[0], frames[-1])
    )
    (dx, dy), confidence = cv2.phaseCorrelate(first, last, cv2.createHanningWindow((320, 180), cv2.CV_32F))
    return confidence > 0.08 and float(np.hypot(dx, dy)) > 5.0


# ----- Traffic light -----


def _iou(a: Box, b: Box) -> float:
    inter = max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def _zoomed_lights(detector: YoloxDetector, frame: np.ndarray) -> List[Detection]:
    """A light is tiny in a wide shot: look for it in enlarged parts of the upper picture."""
    h, w = frame.shape[:2]
    tile_h, tile_w = int(h * 0.6), int(w * 0.45)
    found = []
    for top in (0, int(h * 0.25)):
        for left in (0, (w - tile_w) // 2, w - tile_w):
            tile = frame[top : top + tile_h, left : left + tile_w]
            for det in detector.detect_classes(tile, TRAFFIC_LIGHT, score_thr=0.25):
                x1, y1, x2, y2 = det.bbox
                found.append(
                    Detection((x1 + left, y1 + top, x2 + left, y2 + top), det.score, det.class_id, det.class_name)
                )
    return found


def find_lights(per_frame: List[List[Detection]]) -> List[Dict[str, Any]]:
    """Boxes seen again and again at the same place; per_frame holds one list per examined frame."""
    groups: List[Dict[str, Any]] = []
    for index, dets in enumerate(per_frame):
        for det in dets:
            group = next((g for g in groups if _iou(g["boxes"][-1], det.bbox) > 0.3), None)
            if group is None:
                group = {"boxes": [], "scores": [], "frames": set()}
                groups.append(group)
            group["boxes"].append(det.bbox)
            group["scores"].append(det.score)
            group["frames"].add(index)
    needed = max(1, round(len(per_frame) * 0.3))
    return [
        {
            "box": tuple(float(v) for v in np.median(np.array(g["boxes"]), axis=0)),
            "score": float(np.mean(g["scores"])) * len(g["frames"]) / len(per_frame),
        }
        for g in groups
        if len(g["frames"]) >= needed
    ]


def _light_state(frame: np.ndarray, box: Box) -> str:
    x1, y1, x2, y2 = (int(round(v)) for v in box)
    return classify_traffic_light_crop(frame[max(0, y1) : y2, max(0, x1) : x2])[0]


# ----- Traffic -----


def _standing_place(points: List[Tuple[int, float, float, float]]) -> Optional[Tuple[np.ndarray, float]]:
    """Where a vehicle stood still for STANDING_FRAMES, the last time it did, and its height."""
    for end in range(len(points), STANDING_FRAMES - 1, -1):
        window = np.array([p[1:4] for p in points[end - STANDING_FRAMES : end]])
        size = float(np.median(window[:, 2]))
        if np.linalg.norm(np.ptp(window[:, :2], axis=0)) < size * 0.15:
            return np.median(window[:, :2], axis=0), size
    return None


def propose_line(
    paths: Dict[int, List[Tuple[int, float, float, float]]], red_frames: set, width: int, height: int
) -> Optional[Dict[str, Any]]:
    """
    paths: for each vehicle, (frame, x, y, box height) of the bottom centre of its box, the
    point the crossing test follows. Returns the line across the main flow of vehicles.
    """
    diagonal = float(np.hypot(width, height))
    moving = {}
    for track_id, points in paths.items():
        move = np.array(points[-1][1:3]) - np.array(points[0][1:3])
        if len(points) >= 4 and np.linalg.norm(move) > diagonal * 0.05:
            moving[track_id] = move
    if len(moving) < 2:
        return None

    # The camera sees the lamps, so the drivers who obey them drive away from it, up the picture.
    away = [track_id for track_id, move in moving.items() if move[1] < 0]
    chosen = away if len(away) >= max(2, len(moving) * 0.25) else list(moving)
    flow = np.median([moving[t] / np.linalg.norm(moving[t]) for t in chosen], axis=0)
    if np.linalg.norm(flow) < 0.3:
        return None
    flow = flow / np.linalg.norm(flow)
    chosen = [t for t in chosen if np.dot(moving[t], flow) / np.linalg.norm(moving[t]) > 0.6]
    if len(chosen) < 2:
        return None
    # Seen from a camera above the road, the stop line is nearly level even when the road leaves
    # sideways; it only stands up when the traffic goes across the picture.
    if abs(flow[1]) > 0.45:
        across, ahead = np.array([1.0, 0.0]), np.array([0.0, float(np.sign(flow[1]))])
    else:
        across, ahead = np.array([-flow[1], flow[0]]), flow

    # Vehicles that stand still at red stop just before the real line.
    stops = []
    for points in paths.values():
        still = _standing_place([p for p in points if p[0] in red_frames])
        if still is None:
            continue
        place, size = still
        # Parked vehicles stand still too, but they never drove along the road.
        if place @ flow - np.array(points[0][1:3]) @ flow > size * 0.5:
            stops.append((float(place @ ahead), size, place))

    points = np.array([p[1:3] for t in chosen for p in paths[t]])
    along, lateral = points @ ahead, points @ across
    lanes = (np.percentile(lateral, 3), np.percentile(lateral, 97))
    in_lanes = [s for s in stops if lanes[0] - s[1] <= float(s[2] @ across) <= lanes[1] + s[1]]
    if in_lanes:
        front = max(in_lanes, key=lambda s: s[0])
        position, basis = front[0] + front[1] * 0.35, "stopped"
    else:
        position, basis = float(np.percentile(along, 50)), "traffic"

    # A road narrows with distance: measure its width where the line goes.
    near = lateral[np.abs(along - position) < diagonal * 0.12]
    if len(near) >= 6:
        lanes = (np.percentile(near, 3), np.percentile(near, 97))
    margin = max(diagonal * 0.02, float(np.median([p[3] for t in chosen for p in paths[t]])) * 0.4)
    ends = [ahead * position + across * (lanes[0] - margin), ahead * position + across * (lanes[1] + margin)]
    ends.sort(key=lambda p: (p[0], p[1]))
    (ax, ay), (bx, by) = [
        (float(np.clip(x / width, 0.0, 1.0)), float(np.clip(y / height, 0.0, 1.0))) for x, y in ends
    ]
    if np.hypot((bx - ax) * width, (by - ay) * height) < diagonal * 0.03:
        return None
    forward = (bx - ax) * width * flow[1] - (by - ay) * height * flow[0] > 0
    return {
        "stop_line": [[round(ax, 4), round(ay, 4)], [round(bx, 4), round(by, 4)]],
        "crossing_direction": "FORWARD" if forward else "BACKWARD",
        "basis": basis,
    }


# ----- The two requests -----


def _watch(detector, frames: List[bytes], lock, analyzer: Optional[RedLightAnalyzer] = None):
    """Track the vehicles through the sample. Yields (index, frame, detections, tracks)."""
    tracker = ByteTracker(high_thresh=0.35, low_thresh=0.18)
    for index, jpeg in enumerate(frames):
        frame = _decode(jpeg)
        with lock:
            dets = detector.detect(frame)
        if analyzer is not None:
            analyzer.update_light_state(frame, [d for d in dets if d.class_name == "traffic_light"])
        yield index, frame, dets, tracker.update([d for d in dets if d.class_name in VEHICLE_CLASSES], index)


def suggest_zones(detector: YoloxDetector, frames: List[bytes], lock) -> Dict[str, Any]:
    paths: Dict[int, List[Tuple[int, float, float, float]]] = {}
    zoomed_at = set(np.linspace(0, len(frames) - 1, num=min(6, len(frames)), dtype=int).tolist())
    whole, zoomed = [], []
    height = width = 0
    for index, frame, dets, tracks in _watch(detector, frames, lock):
        height, width = frame.shape[:2]
        whole.append([d for d in dets if d.class_name == "traffic_light"])
        if index in zoomed_at:
            with lock:
                zoomed.append(_zoomed_lights(detector, frame))
        for track in tracks:
            x1, y1, x2, y2 = track.bbox
            paths.setdefault(track.track_id, []).append((index, (x1 + x2) / 2, y2, y2 - y1))

    lights = find_lights(whole)
    lights += [c for c in find_lights(zoomed) if all(_iou(c["box"], known["box"]) < 0.2 for known in lights)]
    for light in lights:
        light["states"] = []
    for jpeg in frames:
        frame = _decode(jpeg)
        for light in lights:
            light["states"].append(_light_state(frame, light["box"]))
    # A light whose colour can be read faces the camera; the others are seen from behind.
    for light in lights:
        readable = sum(state != "UNKNOWN" for state in light["states"]) / len(frames)
        area = (light["box"][2] - light["box"][0]) * (light["box"][3] - light["box"][1])
        light["rank"] = readable * light["score"] * float(np.sqrt(area))
        light["readable"] = readable
    lights = sorted((c for c in lights if c["readable"] >= 0.3), key=lambda c: -c["rank"])[:MAX_LIGHTS]

    red_frames = {i for i, state in enumerate(lights[0]["states"]) if state == "RED"} if lights else set()
    line = propose_line(paths, red_frames, width, height)
    return {
        "lights": [
            {
                "box": [
                    round(light["box"][0] / width, 4),
                    round(light["box"][1] / height, 4),
                    round(light["box"][2] / width, 4),
                    round(light["box"][3] / height, 4),
                ],
                "states": _count(light["states"]),
            }
            for light in lights
        ],
        "line": line,
        "vehicles": sum(len(points) >= 4 for points in paths.values()),
        "seconds": round(len(frames) / SAMPLE_FPS),
    }


def _count(states: List[str]) -> Dict[str, int]:
    return {state: states.count(state) for state in ("RED", "AMBER", "GREEN", "UNKNOWN")}


def try_zones(detector: YoloxDetector, frames: List[bytes], lock, roi_config: Dict[str, Any]) -> Dict[str, Any]:
    """Run the real analysis on the sample, without creating any dossier."""
    if roi_config.get("wrong_way_line"):
        return _try_wrong_way(detector, frames, lock, roi_config)
    analyzer = RedLightAnalyzer(roi_config)
    states: List[str] = []
    seen: Dict[int, int] = {}
    on_red = 0
    for _index, frame, _dets, tracks in _watch(detector, frames, lock, analyzer):
        states.append(analyzer.current_state)
        for track in tracks:
            seen[track.track_id] = seen.get(track.track_id, 0) + 1
            if analyzer.check_track_crossing(track.track_id, track.bbox, frame.shape) is not None:
                on_red += 1
    return {
        "states": _count(states),
        "timeline": "".join(state[0] for state in states),
        "vehicles": sum(count >= 4 for count in seen.values()),
        "crossed": analyzer.crossed_count,
        "crossed_on_red": on_red,
        "seconds": round(len(frames) / SAMPLE_FPS),
    }


def _try_wrong_way(detector: YoloxDetector, frames: List[bytes], lock, roi_config: Dict[str, Any]) -> Dict[str, Any]:
    analyzer = WrongWayAnalyzer(roi_config)
    allowed = LineCrossing(analyzer.line, str(analyzer.allowed_direction))
    seen: Dict[int, int] = {}
    for _index, frame, _dets, tracks in _watch(detector, frames, lock):
        for track in tracks:
            seen[track.track_id] = seen.get(track.track_id, 0) + 1
            analyzer.check(track.track_id, track.bbox, frame.shape)
            allowed.update(track.track_id, track.bbox, frame.shape)
    return {
        "vehicles": sum(count >= 4 for count in seen.values()),
        "right_way": len(allowed.crossed),
        "wrong_way": len(analyzer.reported),
        "seconds": round(len(frames) / SAMPLE_FPS),
    }


class CalibrationRunner:
    """Answers the setup requests in its own thread, between the frames of the live cameras."""

    def __init__(self, detector, lock, api_base: str, worker_token: str, poll_interval: float = 2.0):
        self.detector = detector
        self.lock = lock
        self.api_base = api_base.rstrip("/")
        self.headers = {"X-Worker-Token": worker_token}
        self.poll_interval = poll_interval
        self.data_dir = Path(os.environ.get("DATA_DIR", "/data"))

    def start(self) -> None:
        threading.Thread(target=self._loop, name="calibration", daemon=True).start()

    def _loop(self) -> None:
        while True:
            try:
                worked = self.run_once()
            except Exception as exc:
                logger.warning(f"Calibration poll error: {exc}")
                worked = False
            if not worked:
                time.sleep(self.poll_interval)

    def run_once(self) -> bool:
        # A video being analysed keeps the models for minutes: leave the request in the queue.
        if not self.lock.acquire(timeout=5.0):
            return False
        self.lock.release()
        resp = requests.post(f"{self.api_base}/internal/calibrations/claim/", headers=self.headers, timeout=10)
        resp.raise_for_status()
        request = resp.json().get("calibration")
        if not request:
            return False
        try:
            answer = {"result": self._answer(request)}
        except Exception as exc:
            logger.warning(f"Calibration failed for {request['camera_code']}: {exc}")
            # Our own messages are written for people, those of the libraries are not.
            known = isinstance(exc, RuntimeError)
            answer = {"error": str(exc) if known else "La caméra n'a pas pu être lue. Vérifiez l'adresse du flux."}
        requests.patch(
            f"{self.api_base}/internal/calibrations/{request['id']}/",
            json=answer,
            headers=self.headers,
            timeout=10,
        )
        return True

    def _answer(self, request: Dict[str, Any]) -> Dict[str, Any]:
        frames = sample_frames(request["source"], self.data_dir)
        self._save_picture(request["camera_code"], frames[len(frames) // 2])
        if request["mode"] == "TEST":
            result = try_zones(self.detector, frames, self.lock, request.get("roi_config") or {})
        else:
            result = suggest_zones(self.detector, frames, self.lock)
        return {**result, "camera_moves": camera_moves(frames)}

    def _save_picture(self, camera_code: str, jpeg: bytes) -> None:
        live_dir = self.data_dir / "live"
        live_dir.mkdir(parents=True, exist_ok=True)
        tmp_path = live_dir / f".{camera_code}.calibration.tmp.jpg"
        tmp_path.write_bytes(jpeg)
        os.replace(tmp_path, live_dir / f"{camera_code}.calibration.jpg")
