from __future__ import annotations

import logging
import os
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import cv2
import numpy as np
import requests

from .plate import PlateResult
from .processor import (
    MotorcycleTrackRecord,
    VisionPipeline,
    _clamp_bbox,
    _draw_annotations,
    _sharpness,
    add_cabin_sample,
    cabin_infractions,
    draw_cabin_snapshot,
    line_infractions,
    new_cabin_record,
)
from .red_light import RedLightAnalyzer
from .ring_buffer import CircularFrameBuffer, encode_jpegs_to_mp4
from .storage import EvidenceUploader
from .tracker import ByteTracker, Track
from .wrong_way import WrongWayAnalyzer

logger = logging.getLogger("worker.live")


def _write_live_jpeg(live_dir: Path, camera_code: str, frame_bgr: np.ndarray, quality: int = 78) -> None:
    live_dir.mkdir(parents=True, exist_ok=True)
    ok, enc = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return
    tmp_path = live_dir / f".{camera_code}.tmp.jpg"
    final_path = live_dir / f"{camera_code}.jpg"
    tmp_path.write_bytes(enc.tobytes())
    os.replace(tmp_path, final_path)


def _draw_live_banner(frame_bgr: np.ndarray, camera_code: str, live_fps: float, status_text: str) -> np.ndarray:
    canvas = frame_bgr
    h, w = canvas.shape[:2]
    # Small live dot in top-right corner
    badge_w = 180
    cv2.rectangle(canvas, (w - badge_w - 10, 8), (w - 10, 30), (20, 24, 34), -1)
    cv2.circle(canvas, (w - badge_w + 4, 19), 5, (34, 197, 94), -1)
    cv2.putText(
        canvas,
        f"LIVE {live_fps:4.1f} ips | {status_text}",
        (w - badge_w + 15, 23),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.42,
        (241, 245, 249),
        1,
        cv2.LINE_AA,
    )
    return canvas


def _resolve_loop_path(stream_url: str, data_dir: Path) -> Path:
    parsed = urlparse(stream_url)
    filename = (parsed.netloc + parsed.path).lstrip("/")
    safe = Path(filename).name
    p = data_dir / "videos" / safe
    if not p.is_file():
        p = Path("/data/videos") / safe
    return p


def open_stream(url: str, data_dir: Path) -> tuple[Optional[cv2.VideoCapture], bool, Optional[str]]:
    """Returns (cap_or_none, is_http_jpg_snapshot, error_msg)."""
    url = url.strip()
    lower = url.lower()
    if lower.startswith(("http://", "https://")) and lower.split("?")[0].endswith((".jpg", ".jpeg")):
        return None, True, None

    if lower.startswith("loop://"):
        path = _resolve_loop_path(url, data_dir)
        if not path.is_file():
            return None, False, f"Vidéo locale introuvable : {path.name}"
        cap = cv2.VideoCapture(str(path))
        if not cap.isOpened():
            return None, False, f"Impossible d'ouvrir {path.name}"
        return cap, False, None

    # RTSP / HTTP MJPEG
    if lower.startswith(("rtsp://", "rtsps://")):
        os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp|stimeout;5000000"
    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    if not cap.isOpened():
        return None, False, "Flux inaccessible — vérifiez l'IP du téléphone, le Wi-Fi et l'appli caméra."
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap, False, None


def read_snapshot(url: str) -> Optional[np.ndarray]:
    resp = requests.get(url, timeout=4)
    resp.raise_for_status()
    return cv2.imdecode(np.frombuffer(resp.content, dtype=np.uint8), cv2.IMREAD_COLOR)


VEHICLE_CLASSES = ("motorcycle", "car", "bus", "truck", "bicycle")
CABIN_CLASSES = ("car", "truck", "bus")
# Longest gap between two analysed frames before the positions known so far mean nothing:
# a new vehicle could otherwise inherit an old track and "cross" the line in one jump.
MAX_ANALYSIS_GAP_S = 3.0
# Frames without news of a vehicle before it is forgotten.
STALE_AFTER_FRAMES = 40
MAX_CABIN_SAMPLES = 8


@dataclass
class LiveEvent:
    """A detected infraction, kept until the end of its clip is filmed."""

    category: str
    track_id: int
    score: float
    det_score: float
    predictions: Dict[str, Any]
    frame: np.ndarray
    frame_index: int
    bbox: Tuple[int, int, int, int]
    crop_bbox: Tuple[int, int, int, int]
    draw: Callable[[Optional[PlateResult]], np.ndarray]
    clip_frames: List[bytes]
    post_remaining: int
    plate: Optional[PlateResult] = None
    metadata: Dict[str, Any] = field(default_factory=dict)
    occurred_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    pre_frames: int = 0

    def __post_init__(self) -> None:
        self.pre_frames = len(self.clip_frames)


def _encode_jpeg(image: np.ndarray, quality: int) -> bytes:
    ok, encoded = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise RuntimeError("Encodage JPEG impossible.")
    return encoded.tobytes()


class CameraStreamRunner:
    """
    Continuously reads a single camera stream (RTSP, HTTP MJPEG, HTTP JPEG snapshot,
    or loop://<filename.mp4>), runs the analyses enabled on the camera (helmet, red light,
    wrong way, seat belt, phone), writes atomic annotated preview frames to /data/live/<code>.jpg,
    and emits a WORM dossier for each confirmed infraction.
    """

    def __init__(
        self,
        cam_config: Dict[str, Any],
        pipeline: VisionPipeline,
        uploader: EvidenceUploader,
        api_base: str,
        worker_token: str,
        inference_lock: threading.Lock,
        data_dir: Path,
        target_fps: float = 4.0,
        emit_cooldown_s: float = 25.0,
    ):
        self.cam_id: int = int(cam_config["id"])
        self.cam_code: str = str(cam_config["code"])
        self.stream_url: str = str(cam_config["stream_url"])
        # A video file waits for the AI, a camera does not: no picture of the video is skipped,
        # and a slow computer only plays it more slowly.
        self.is_loop = self.stream_url.lower().startswith("loop://")
        self.pipeline = pipeline
        self.uploader = uploader
        self.api_base = api_base.rstrip("/")
        self.headers = {"X-Worker-Token": worker_token, "Content-Type": "application/json"}
        self.inference_lock = inference_lock
        self.data_dir = data_dir
        self.live_dir = data_dir / "live"
        self.target_fps = max(1.0, target_fps)
        self.target_interval = 1.0 / self.target_fps
        self.emit_cooldown_s = emit_cooldown_s

        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._last_heartbeat = 0.0
        self._last_emit: Dict[str, float] = {}

        self.frame_idx = 0
        # Frames actually filmed per second, slower than the target on a loaded machine.
        self.cadence = self.target_fps
        self._last_analysis = 0.0
        self._events: List[LiveEvent] = []
        # A looped video shows the same vehicles again and again: the infractions reported during
        # one pass are not reported during the next ones.
        self._pass_categories: set[str] = set()
        self._known_categories: set[str] = set()
        # The manager writes the settings, the stream thread applies them between two frames.
        self._settings = self._read_settings(cam_config)
        self._applied: Optional[tuple] = None
        self._apply_settings()
        self._reset_stream()

    @staticmethod
    def _read_settings(cam_config: Dict[str, Any]) -> tuple:
        return (
            frozenset(cam_config.get("infraction_types", ["NO_HELMET_MOTO"])),
            cam_config.get("roi_config") or {},
        )

    def update_config(self, cam_config: Dict[str, Any]) -> None:
        """Take new zones and infractions into account without restarting the stream."""
        self._settings = self._read_settings(cam_config)

    def _apply_settings(self) -> None:
        settings = self._settings
        if settings == self._applied:
            return
        first = self._applied is None
        self._applied = settings
        self.infraction_types, self.roi_config = settings
        self._pass_categories.clear()
        self._known_categories.clear()
        self._reset_tracking()
        if not first:
            logger.info(
                f"Settings updated for {self.cam_code}",
                extra={"event": "live_settings_updated", "camera": self.cam_code},
            )

    def _reset_tracking(self) -> None:
        self.tracker = ByteTracker(high_thresh=self.pipeline.det_conf, low_thresh=0.18)
        self.moto_records: Dict[int, MotorcycleTrackRecord] = {}
        self.cabin_records: Dict[int, Dict[str, Any]] = {}
        self.red_light_analyzer = (
            RedLightAnalyzer(self.roi_config) if "RED_LIGHT" in self.infraction_types else None
        )
        self.wrong_way_analyzer = (
            WrongWayAnalyzer(self.roi_config) if "WRONG_WAY" in self.infraction_types else None
        )

    def _reset_stream(self) -> None:
        """The next frame does not follow the previous one: the clips stop here."""
        self._flush_events()
        self.ring = CircularFrameBuffer(
            fps=self.target_fps, pre_seconds=2.5, post_seconds=2.5, jpeg_quality=80
        )
        self._reset_tracking()

    def start(self) -> None:
        self._thread = threading.Thread(
            target=self._run, name=f"live-{self.cam_code}", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3.0)

    def _report_status(
        self,
        status: str,
        live_fps: float = 0.0,
        frame_captured: bool = False,
        error: str = "",
        force: bool = False,
    ) -> None:
        now = time.monotonic()
        if not force and (now - self._last_heartbeat) < 2.5:
            return
        self._last_heartbeat = now
        try:
            requests.patch(
                f"{self.api_base}/internal/cameras/{self.cam_id}/status/",
                json={
                    "stream_status": status,
                    "live_fps": round(live_fps, 1),
                    "frame_captured": frame_captured,
                    "last_stream_error": error[:250],
                },
                headers=self.headers,
                timeout=5,
            )
        except Exception:
            pass

    # ----- Detection -----

    def _next_pass(self) -> None:
        """The looped video starts again."""
        self._known_categories |= self._pass_categories
        self._pass_categories.clear()
        self._reset_stream()

    def _open_event(self, event: LiveEvent) -> None:
        if event.category in self._known_categories:
            return
        self._pass_categories.add(event.category)
        self._last_emit[event.category] = time.monotonic()
        self._events.append(event)

    def _cooled_down(self, category: str) -> bool:
        """A vehicle whose track is lost and found again must not open two dossiers."""
        last = self._last_emit.get(category)
        return last is None or time.monotonic() - last >= self.emit_cooldown_s

    def _analyse(self, frame: np.ndarray) -> List[Track]:
        """One frame through the models. The caller holds the inference lock."""
        now = time.monotonic()
        if not self.is_loop and self._last_analysis and now - self._last_analysis > MAX_ANALYSIS_GAP_S:
            self._reset_tracking()

        dets = self.pipeline.detector.detect(frame)
        if self.red_light_analyzer is not None:
            self.red_light_analyzer.update_light_state(
                frame, [d for d in dets if d.class_name == "traffic_light"]
            )
        tracks = self.tracker.update([d for d in dets if d.class_name in VEHICLE_CLASSES], self.frame_idx)

        self._check_lines(frame, tracks)
        if "NO_HELMET_MOTO" in self.infraction_types:
            persons = [d for d in dets if d.class_name == "person"]
            for track in tracks:
                if track.class_name == "motorcycle":
                    self._check_helmet(frame, track, persons)
        self._check_cabin(frame, tracks)

        for records, last_seen in (
            (self.moto_records, lambda rec: rec.last_frame),
            (self.cabin_records, lambda rec: rec["last_frame"]),
        ):
            for track_id in [t for t, rec in records.items() if self.frame_idx - last_seen(rec) > STALE_AFTER_FRAMES]:
                del records[track_id]
        # Taken at the end: a slow analysis is not a gap.
        self._last_analysis = time.monotonic()
        return tracks

    def _check_lines(self, frame: np.ndarray, tracks: List[Track]) -> None:
        for track in tracks:
            # Reported once per track by the analyzers themselves. No cooldown: two vehicles that
            # follow each other through the light are two infractions.
            for found in line_infractions(track, frame, self.red_light_analyzer, self.wrong_way_analyzer):
                bbox = _clamp_bbox(track.bbox, frame.shape)
                self._open_event(
                    LiveEvent(
                        category=found["category"],
                        track_id=track.track_id,
                        score=found["score"],
                        det_score=round(float(track.score), 4),
                        predictions=found["predictions"],
                        frame=frame.copy(),
                        frame_index=self.frame_idx,
                        bbox=bbox,
                        crop_bbox=bbox,
                        draw=lambda _plate, image=found["annotated"]: image,
                        clip_frames=self.ring.snapshot(),
                        post_remaining=self.ring.max_post_frames,
                    )
                )

    def _check_helmet(self, frame: np.ndarray, track: Track, persons: list) -> None:
        rec = self.moto_records.get(track.track_id)
        if rec is None:
            rec = MotorcycleTrackRecord(
                track_id=track.track_id, first_frame=self.frame_idx, last_frame=self.frame_idx
            )
            self.moto_records[track.track_id] = rec
        rec.last_frame = self.frame_idx
        rec.max_det_score = max(rec.max_det_score, track.score)

        if (track.bbox[3] - track.bbox[1]) >= 60:
            result = self.pipeline.helmet_clf.classify_motorcycle(frame, track.bbox, persons)
            area = float(result.crop_bgr.shape[0] * result.crop_bgr.shape[1])
            quality = _sharpness(result.crop_bgr) * np.sqrt(max(1.0, area))
            rec.helmet_samples.append(
                {
                    "frame_idx": self.frame_idx,
                    "no_helmet_score": result.no_helmet_score,
                    "helmet_score": result.helmet_score,
                    "rider_breakdown": result.rider_breakdown,
                    "quality": quality,
                }
            )
            if quality > rec.best_quality:
                rec.best_quality = quality
                rec.best_frame_bgr = frame.copy()
                rec.best_union_bbox = result.union_bbox
                rec.best_moto_bbox = track.bbox
                rec.best_frame_index = self.frame_idx
                rec.best_helmet_result = result

            if rec.aggregate_helmet()[0] >= self.pipeline.helmet_thr:
                if not rec.clip_started:
                    rec.clip_started = True
                    rec.clip_frames = self.ring.snapshot()
                if rec.plate_result is None:
                    rec.plate_result = self.pipeline.plate_reader.read_plate(frame, result.union_bbox)

        score, _, breakdown = rec.aggregate_helmet()
        if (
            rec.emitted
            or len(rec.helmet_samples) < 2
            or score < self.pipeline.helmet_thr
            or not self._cooled_down("NO_HELMET_MOTO")
        ):
            return
        rec.emitted = True
        # The record keeps changing while the clip is filmed: the dossier shows it as it is now.
        frozen = replace(rec, helmet_samples=list(rec.helmet_samples))
        self._open_event(
            LiveEvent(
                category="NO_HELMET_MOTO",
                track_id=rec.track_id,
                score=score,
                det_score=round(rec.max_det_score, 4),
                predictions=breakdown,
                frame=rec.best_frame_bgr,
                frame_index=rec.best_frame_index,
                bbox=rec.best_union_bbox,
                crop_bbox=rec.best_union_bbox,
                draw=lambda plate: self._draw_helmet(replace(frozen, plate_result=plate)),
                clip_frames=list(rec.clip_frames),
                post_remaining=self.ring.max_post_frames,
                plate=rec.plate_result,
                metadata={"samples_evaluated": len(rec.helmet_samples)},
            )
        )

    def _draw_helmet(self, rec: MotorcycleTrackRecord) -> np.ndarray:
        track = Track(
            track_id=rec.track_id,
            class_id=3,
            class_name="motorcycle",
            bbox=rec.best_moto_bbox or tuple(float(v) for v in rec.best_union_bbox),
            score=rec.max_det_score,
            kf=None,  # type: ignore
        )
        return _draw_annotations(
            rec.best_frame_bgr,
            [track],
            {rec.track_id: rec},
            self.cam_code,
            rec.best_frame_index,
            self.target_fps,
            plate_bbox=rec.plate_result.plate_bbox if rec.plate_result else None,
            highlight_track_id=rec.track_id,
        )

    def _check_cabin(self, frame: np.ndarray, tracks: List[Track]) -> None:
        seatbelt = "NO_SEATBELT" in self.infraction_types
        phone = "PHONE_DRIVING" in self.infraction_types
        classifier = self.pipeline.cabin_clf
        if not (seatbelt or phone) or not classifier.available:
            return

        waiting = []
        for track in tracks:
            if track.class_name not in CABIN_CLASSES:
                continue
            rec = self.cabin_records.get(track.track_id)
            if rec is None:
                rec = {**new_cabin_record(track, self.frame_idx), "reported": set()}
                self.cabin_records[track.track_id] = rec
            rec["last_frame"] = self.frame_idx
            rec["det_score"] = max(rec["det_score"], track.score)
            if len(rec["samples"]) < MAX_CABIN_SAMPLES:
                waiting.append((track, rec))

        # This model is the slowest: one vehicle per frame, the least examined first.
        waiting.sort(key=lambda item: len(item[1]["samples"]))
        for track, rec in waiting:
            cabin = classifier.analyze_cabin(
                frame,
                track.bbox,
                detector=self.pipeline.detector if phone else None,
                check_seatbelt=seatbelt,
                check_phone=phone,
            )
            if cabin is not None:  # None: the vehicle is still too far away.
                add_cabin_sample(rec, cabin, frame, track.bbox, self.frame_idx)
                break

        for rec in self.cabin_records.values():
            if rec["last_frame"] != self.frame_idx:
                continue
            found, predictions = cabin_infractions(rec, classifier, seatbelt, phone)
            for category, score, label in found:
                if category in rec["reported"] or not self._cooled_down(category):
                    continue
                rec["reported"].add(category)
                annotated = draw_cabin_snapshot(
                    rec["best_frame_bgr"], rec["best_bbox"], rec["best_cabin_bbox"], rec["track_id"], label, score
                )
                self._open_event(
                    LiveEvent(
                        category=category,
                        track_id=rec["track_id"],
                        score=score,
                        det_score=round(rec["det_score"], 4),
                        predictions=predictions,
                        frame=rec["best_frame_bgr"],
                        frame_index=rec["best_frame_idx"],
                        bbox=rec["best_bbox"],
                        crop_bbox=rec["best_cabin_bbox"],
                        draw=lambda _plate, image=annotated: image,
                        clip_frames=self.ring.snapshot(),
                        post_remaining=self.ring.max_post_frames,
                        metadata={"samples_evaluated": len(rec["samples"])},
                    )
                )

    # ----- Clips and dossiers -----

    def _feed_clips(self, raw_jpeg: bytes) -> None:
        """Give the new frame to the clips being filmed, and send those that are complete."""
        if not raw_jpeg:
            return
        for rec in self.moto_records.values():
            if rec.clip_started and not rec.emitted:
                # Waiting for the cooldown: keep the most recent seconds only.
                rec.clip_frames = [*rec.clip_frames, raw_jpeg][-self.ring.max_pre_frames * 3 :]
        filming = []
        for event in self._events:
            event.clip_frames.append(raw_jpeg)
            event.post_remaining -= 1
            if event.post_remaining > 0:
                filming.append(event)
            else:
                self._send_event(event)
        self._events = filming

    def _flush_events(self) -> None:
        for event in self._events:
            self._send_event(event)
        self._events = []

    def _send_event(self, event: LiveEvent) -> None:
        # A clip is never encoded below one picture per second: its times must say the same.
        cadence = max(1.0, self.cadence)
        threading.Thread(target=self._emit_live_dossier, args=(event, cadence), daemon=True).start()

    def _emit_live_dossier(self, event: LiveEvent, cadence: float) -> None:
        try:
            self.uploader.ensure_bucket()
            plate = event.plate
            if plate is None or not plate.normalized_plate:
                with self.inference_lock:
                    plate = self.pipeline.plate_reader.read_plate(event.frame, event.bbox)

            x1, y1, x2, y2 = event.crop_bbox
            files = [
                ("SNAPSHOT_RAW", "snapshot_raw.jpg", _encode_jpeg(event.frame, 92)),
                ("SNAPSHOT_ANNOTATED", "snapshot_annotated.jpg", _encode_jpeg(event.draw(plate), 92)),
                ("RIDER_CROP", "rider_crop.jpg", _encode_jpeg(event.frame[y1:y2, x1:x2], 94)),
            ]
            if plate and plate.plate_crop_bgr is not None:
                crop = plate.plate_crop_bgr
                if crop.shape[0] < 120:
                    scale = 120.0 / max(1, crop.shape[0])
                    crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
                files.append(("PLATE_CROP", "plate_crop.jpg", _encode_jpeg(crop, 95)))

            folder = f"dossiers/live_{self.cam_code}/{uuid.uuid4().hex[:10]}"
            with tempfile.TemporaryDirectory(prefix=f"live_{self.cam_code}_") as tmp_dir:
                # Played back at the speed it was filmed.
                clip = encode_jpegs_to_mp4(event.clip_frames, Path(tmp_dir) / "clip.mp4", fps=cadence)
                uploaded = [self.uploader.upload_file(clip, f"{folder}/clip.mp4", "video/mp4", "CLIP_MP4")]
            uploaded += [
                self.uploader.upload_bytes(data, f"{folder}/{name}", "image/jpeg", kind)
                for kind, name, data in files
            ]

            resp = requests.post(
                f"{self.api_base}/internal/dossiers/",
                json={
                    "camera_id": self.cam_id,
                    "camera_code": self.cam_code,
                    "category": event.category,
                    "event_timestamp": event.occurred_at.isoformat(),
                    "video_offset_seconds": 0.0,
                    "video_fps": round(cadence, 2),
                    "event_frame_index": event.frame_index,
                    "clip_pre_seconds": round(event.pre_frames / cadence, 1),
                    "clip_post_seconds": round((len(event.clip_frames) - event.pre_frames) / cadence, 1),
                    "track_id": event.track_id,
                    "vehicle_det_score": event.det_score,
                    "helmet_no_helmet_score": event.score,
                    "rider_predictions": event.predictions,
                    "plate_raw_ocr": plate.raw_text if plate else "",
                    "plate_normalized": plate.normalized_plate if plate else "",
                    "plate_det_score": plate.det_score if plate else 0.0,
                    "plate_ocr_score": plate.ocr_score if plate else 0.0,
                    "model_metadata": {
                        **self.pipeline.model_versions,
                        **event.metadata,
                        "infraction": event.category,
                        "source_mode": "live_stream",
                    },
                    "evidence_files": uploaded,
                },
                headers=self.headers,
                timeout=20,
            )
            resp.raise_for_status()
            logger.info(
                f"Live dossier emitted for {self.cam_code} [{event.category}]: {resp.json().get('reference')}",
                extra={"event": "live_dossier_created", "camera": self.cam_code},
            )
        except Exception as exc:
            logger.error(f"Live dossier emit failed ({self.cam_code}, {event.category}): {exc}")

    # ----- Stream -----

    def _wait_for_ai(self, frame: np.ndarray, live_fps: float) -> bool:
        """Take the inference lock. False when this frame goes by without being analysed."""
        while not self.inference_lock.acquire(timeout=3.0 if self.is_loop else 0.5):
            # Batch job currently running; still update preview smoothly
            annotated = _draw_live_banner(frame.copy(), self.cam_code, live_fps, "PAUSE IA")
            _write_live_jpeg(self.live_dir, self.cam_code, annotated)
            self._report_status("ONLINE", live_fps, True, "")
            if not self.is_loop:
                self._stop_event.wait(0.35)
                return False
            if self._stop_event.is_set():
                return False
        return True

    def _run(self) -> None:
        fps_ema = 0.0
        backoff = 1.5

        self._report_status("CONNECTING", 0.0, False, "", force=True)

        while not self._stop_event.is_set():
            cap, is_http_jpg, open_err = open_stream(self.stream_url, self.data_dir)
            if open_err:
                self._report_status("ERROR", 0.0, False, open_err, force=True)
                self._stop_event.wait(min(8.0, backoff))
                backoff = min(8.0, backoff * 1.5)
                continue

            backoff = 1.5
            self._reset_stream()
            previous_frame = 0.0
            try:
                while not self._stop_event.is_set():
                    t0 = time.perf_counter()
                    if previous_frame:
                        self.cadence = 0.8 * self.cadence + 0.2 / max(0.05, t0 - previous_frame)
                    previous_frame = t0
                    self._apply_settings()

                    if is_http_jpg:
                        frame = read_snapshot(self.stream_url)
                        if frame is None:
                            raise RuntimeError("Image JPEG vide reçue depuis le téléphone.")
                    else:
                        assert cap is not None
                        ok, frame = cap.read()
                        if not ok or frame is None:
                            if not self.is_loop:
                                raise RuntimeError("Flux interrompu (caméra déconnectée).")
                            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                            self._next_pass()
                            ok, frame = cap.read()
                            if not ok or frame is None:
                                raise RuntimeError("Fin de lecture vidéo en boucle.")

                    # Cap width to 1280 for responsive CPU inference
                    h, w = frame.shape[:2]
                    if w > 1280:
                        scale = 1280.0 / w
                        frame = cv2.resize(frame, (1280, int(h * scale)))

                    self.frame_idx += 1
                    self._feed_clips(self.ring.push(frame))

                    if not self._wait_for_ai(frame, fps_ema):
                        continue
                    try:
                        tracks = self._analyse(frame)
                    finally:
                        self.inference_lock.release()

                    inst_fps = 1.0 / max(0.01, time.perf_counter() - t0)
                    fps_ema = inst_fps if fps_ema == 0.0 else (0.7 * fps_ema + 0.3 * inst_fps)

                    ann = _draw_annotations(
                        frame, tracks, self.moto_records, self.cam_code, self.frame_idx, max(1.0, fps_ema)
                    )
                    for analyzer in (self.red_light_analyzer, self.wrong_way_analyzer):
                        if analyzer is not None:
                            analyzer.draw_overlay(ann)
                    ann = _draw_live_banner(ann, self.cam_code, fps_ema, "IA ACTIVE")
                    _write_live_jpeg(self.live_dir, self.cam_code, ann)
                    self._report_status("ONLINE", fps_ema, True, "")

                    wait = self.target_interval - (time.perf_counter() - t0)
                    if wait > 0:
                        self._stop_event.wait(wait)
            except Exception as exc:
                err_msg = str(exc)
                logger.warning(f"Live stream error ({self.cam_code}): {err_msg}")
                self._report_status("ERROR", 0.0, False, err_msg, force=True)
                self._stop_event.wait(min(8.0, backoff))
                backoff = min(8.0, backoff * 1.5)
            finally:
                self._flush_events()
                if cap is not None:
                    cap.release()


class LiveStreamManager:
    """Polls Django API for live-enabled cameras and manages their runner threads."""

    def __init__(
        self,
        pipeline: VisionPipeline,
        uploader: EvidenceUploader,
        api_base: str,
        worker_token: str,
        inference_lock: threading.Lock,
        poll_interval: float = 3.0,
    ):
        self.pipeline = pipeline
        self.uploader = uploader
        self.api_base = api_base.rstrip("/")
        self.worker_token = worker_token
        self.headers = {"X-Worker-Token": worker_token}
        self.inference_lock = inference_lock
        self.poll_interval = poll_interval
        self.data_dir = Path(os.environ.get("DATA_DIR", "/data"))
        self._runners: Dict[int, CameraStreamRunner] = {}
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._loop, name="live-stream-manager", daemon=True)
        self._thread.start()
        logger.info("LiveStreamManager started", extra={"event": "live_manager_started"})

    def stop(self) -> None:
        self._stop.set()
        for runner in list(self._runners.values()):
            runner.stop()
        self._runners.clear()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                resp = requests.get(
                    f"{self.api_base}/internal/cameras/live/",
                    headers=self.headers,
                    timeout=10,
                )
                if resp.status_code == 200:
                    cameras: List[Dict[str, Any]] = resp.json().get("cameras", [])
                    wanted_by_id = {int(c["id"]): c for c in cameras}

                    # Stop disabled or reconfigured runners
                    for cid in list(self._runners.keys()):
                        runner = self._runners[cid]
                        if cid not in wanted_by_id or runner.stream_url != wanted_by_id[cid]["stream_url"]:
                            logger.info(f"Stopping live stream for camera {runner.cam_code}")
                            runner.stop()
                            self._runners.pop(cid, None)
                        else:
                            runner.update_config(wanted_by_id[cid])

                    # Start newly enabled runners
                    for cid, cfg in wanted_by_id.items():
                        if cid not in self._runners:
                            logger.info(f"Starting live stream for camera {cfg['code']} ({cfg['stream_url']})")
                            runner = CameraStreamRunner(
                                cam_config=cfg,
                                pipeline=self.pipeline,
                                uploader=self.uploader,
                                api_base=self.api_base,
                                worker_token=self.worker_token,
                                inference_lock=self.inference_lock,
                                data_dir=self.data_dir,
                            )
                            self._runners[cid] = runner
                            runner.start()
            except Exception as exc:
                logger.warning(f"LiveStreamManager poll error: {exc}")
            self._stop.wait(self.poll_interval)
