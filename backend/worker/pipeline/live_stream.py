from __future__ import annotations

import logging
import os
import shutil
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import cv2
import numpy as np
import requests

from .processor import MotorcycleTrackRecord, VisionPipeline, _draw_annotations, _sharpness
from .red_light import RedLightAnalyzer
from .ring_buffer import CircularFrameBuffer, encode_jpegs_to_mp4
from .storage import EvidenceUploader
from .tracker import ByteTracker, Track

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


class CameraStreamRunner:
    """
    Continuously reads a single camera stream (RTSP, HTTP MJPEG, HTTP JPEG snapshot,
    or loop://<filename.mp4>), runs throttled ONNX detection/helmet/plate inference,
    writes atomic annotated preview frames to /data/live/<code>.jpg, and emits
    WORM dossiers on confirmed no-helmet tracks (with anti-spam cooldown).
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
        self.infraction_types: set[str] = set(cam_config.get("infraction_types") or ["NO_HELMET_MOTO"])
        self.roi_config: Dict[str, Any] = cam_config.get("roi_config") or {}
        self.red_light_analyzer = (
            RedLightAnalyzer(self.roi_config) if "RED_LIGHT" in self.infraction_types else None
        )
        self.pipeline = pipeline
        self.uploader = uploader
        self.api_base = api_base.rstrip("/")
        self.headers = {"X-Worker-Token": worker_token, "Content-Type": "application/json"}
        self.inference_lock = inference_lock
        self.data_dir = data_dir
        self.live_dir = data_dir / "live"
        self.target_interval = 1.0 / max(1.0, target_fps)
        self.emit_cooldown_s = emit_cooldown_s

        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._last_heartbeat = 0.0
        self._last_emit_ts = 0.0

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

    def _open_capture(self) -> tuple[Optional[cv2.VideoCapture], bool, Optional[str]]:
        """Returns (cap_or_none, is_http_jpg_snapshot, error_msg)."""
        url = self.stream_url.strip()
        lower = url.lower()
        if lower.startswith(("http://", "https://")) and lower.split("?")[0].endswith((".jpg", ".jpeg")):
            return None, True, None

        if lower.startswith("loop://"):
            path = _resolve_loop_path(url, self.data_dir)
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

    def _read_snapshot_jpeg(self) -> Optional[np.ndarray]:
        resp = requests.get(self.stream_url, timeout=4)
        resp.raise_for_status()
        arr = np.frombuffer(resp.content, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        return frame

    def _emit_live_dossier(self, rec: MotorcycleTrackRecord, ring: CircularFrameBuffer, fps_est: float) -> None:
        tmp_dir = Path(tempfile.mkdtemp(prefix=f"live_{self.cam_code}_"))
        try:
            self.uploader.ensure_bucket()
            if rec.plate_result is None or not rec.plate_result.normalized_plate:
                if rec.best_frame_bgr is not None and rec.best_union_bbox is not None:
                    with self.inference_lock:
                        rec.plate_result = self.pipeline.plate_reader.read_plate(
                            rec.best_frame_bgr, rec.best_union_bbox
                        )

            clip_path = tmp_dir / "clip.mp4"
            frames = rec.clip_frames if len(rec.clip_frames) >= 4 else ring.snapshot()
            encode_jpegs_to_mp4(frames, clip_path, fps=max(3.0, min(15.0, fps_est * 2.0)))

            raw_path = tmp_dir / "raw.jpg"
            cv2.imwrite(str(raw_path), rec.best_frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

            dummy_track = Track(
                track_id=rec.track_id,
                class_id=3,
                class_name="motorcycle",
                bbox=rec.best_moto_bbox or tuple(float(v) for v in rec.best_union_bbox),
                score=rec.max_det_score,
                kf=None,  # type: ignore
            )
            ann_snap = _draw_annotations(
                rec.best_frame_bgr,
                [dummy_track],
                {rec.track_id: rec},
                self.cam_code,
                rec.best_frame_index,
                max(1.0, fps_est),
                plate_bbox=rec.plate_result.plate_bbox if rec.plate_result else None,
                highlight_track_id=rec.track_id,
            )
            ann_path = tmp_dir / "annotated.jpg"
            cv2.imwrite(str(ann_path), ann_snap, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

            ux1, uy1, ux2, uy2 = rec.best_union_bbox
            rider_path = tmp_dir / "rider.jpg"
            cv2.imwrite(str(rider_path), rec.best_frame_bgr[uy1:uy2, ux1:ux2], [int(cv2.IMWRITE_JPEG_QUALITY), 94])

            plate_path = None
            if rec.plate_result and rec.plate_result.plate_crop_bgr is not None:
                pc = rec.plate_result.plate_crop_bgr
                if pc.shape[0] < 120:
                    sc = 120.0 / max(1, pc.shape[0])
                    pc = cv2.resize(pc, (int(pc.shape[1] * sc), int(pc.shape[0] * sc)), interpolation=cv2.INTER_CUBIC)
                plate_path = tmp_dir / "plate.jpg"
                cv2.imwrite(str(plate_path), pc, [int(cv2.IMWRITE_JPEG_QUALITY), 95])

            ev_uuid = uuid.uuid4().hex[:10]
            uploaded_files = []
            specs = [
                ("CLIP_MP4", clip_path, "video/mp4", "clip.mp4"),
                ("SNAPSHOT_RAW", raw_path, "image/jpeg", "snapshot_raw.jpg"),
                ("SNAPSHOT_ANNOTATED", ann_path, "image/jpeg", "snapshot_annotated.jpg"),
                ("RIDER_CROP", rider_path, "image/jpeg", "rider_crop.jpg"),
                ("PLATE_CROP", plate_path, "image/jpeg", "plate_crop.jpg"),
            ]
            for kind, p, ct, fname in specs:
                if p is None or not p.is_file():
                    continue
                key = f"dossiers/live_{self.cam_code}/{ev_uuid}/{fname}"
                uploaded_files.append(self.uploader.upload_file(p, key, ct, kind))

            no_s, _, breakdown = rec.aggregate_helmet()
            payload = {
                "camera_id": self.cam_id,
                "camera_code": self.cam_code,
                "event_timestamp": datetime.now(timezone.utc).isoformat(),
                "video_offset_seconds": 0.0,
                "video_fps": round(max(1.0, fps_est), 2),
                "event_frame_index": rec.best_frame_index,
                "clip_pre_seconds": 2.5,
                "clip_post_seconds": 2.5,
                "track_id": rec.track_id,
                "vehicle_det_score": round(rec.max_det_score, 4),
                "helmet_no_helmet_score": no_s,
                "rider_predictions": breakdown,
                "plate_raw_ocr": rec.plate_result.raw_text if rec.plate_result else "",
                "plate_normalized": rec.plate_result.normalized_plate if rec.plate_result else "",
                "plate_det_score": rec.plate_result.det_score if rec.plate_result else 0.0,
                "plate_ocr_score": rec.plate_result.ocr_score if rec.plate_result else 0.0,
                "model_metadata": {
                    **self.pipeline.model_versions,
                    "source_mode": "live_stream",
                    "samples_evaluated": len(rec.helmet_samples),
                },
                "evidence_files": uploaded_files,
            }
            resp = requests.post(
                f"{self.api_base}/internal/dossiers/",
                json=payload,
                headers=self.headers,
                timeout=20,
            )
            resp.raise_for_status()
            logger.info(
                f"Live dossier emitted for {self.cam_code}: {resp.json().get('reference')}",
                extra={"event": "live_dossier_created", "camera": self.cam_code},
            )
        except Exception as exc:
            logger.error(f"Live dossier emit failed ({self.cam_code}): {exc}")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _run(self) -> None:
        is_loop = self.stream_url.lower().startswith("loop://")
        tracker = ByteTracker(high_thresh=self.pipeline.det_conf, low_thresh=0.18)
        ring = CircularFrameBuffer(fps=4.0, pre_seconds=2.5, post_seconds=2.5, jpeg_quality=80)
        moto_records: Dict[int, MotorcycleTrackRecord] = {}
        frame_idx = 0
        fps_ema = 0.0
        backoff = 1.5

        self._report_status("CONNECTING", 0.0, False, "", force=True)

        while not self._stop_event.is_set():
            cap, is_http_jpg, open_err = self._open_capture()
            if open_err:
                self._report_status("ERROR", 0.0, False, open_err, force=True)
                self._stop_event.wait(min(8.0, backoff))
                backoff = min(8.0, backoff * 1.5)
                continue

            backoff = 1.5
            try:
                while not self._stop_event.is_set():
                    t0 = time.perf_counter()
                    if is_http_jpg:
                        frame = self._read_snapshot_jpeg()
                        if frame is None:
                            raise RuntimeError("Image JPEG vide reçue depuis le téléphone.")
                    else:
                        assert cap is not None
                        ok, frame = cap.read()
                        if not ok or frame is None:
                            if is_loop:
                                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                                tracker = ByteTracker(high_thresh=self.pipeline.det_conf, low_thresh=0.18)
                                moto_records.clear()
                                ok, frame = cap.read()
                                if not ok or frame is None:
                                    raise RuntimeError("Fin de lecture vidéo en boucle.")
                            else:
                                raise RuntimeError("Flux interrompu (caméra déconnectée).")

                    # Cap width to 1280 for responsive CPU inference
                    h, w = frame.shape[:2]
                    if w > 1280:
                        scale = 1280.0 / w
                        frame = cv2.resize(frame, (1280, int(h * scale)))

                    frame_idx += 1
                    raw_jpeg = ring.push(frame)

                    if not self.inference_lock.acquire(timeout=0.5):
                        # Batch job currently running; still update preview smoothly
                        annotated = _draw_live_banner(frame.copy(), self.cam_code, fps_ema, "PAUSE IA")
                        _write_live_jpeg(self.live_dir, self.cam_code, annotated)
                        self._report_status("ONLINE", fps_ema, True, "")
                        self._stop_event.wait(0.35)
                        continue

                    try:
                        dets = self.pipeline.detector.detect(frame)
                        person_dets = [d for d in dets if d.class_name == "person"]
                        traffic_light_dets = [d for d in dets if d.class_name == "traffic_light"]
                        vehicle_dets = [
                            d for d in dets if d.class_name in ("motorcycle", "car", "bus", "truck", "bicycle")
                        ]
                        if self.red_light_analyzer is not None:
                            self.red_light_analyzer.update_light_state(frame, traffic_light_dets)
                        tracks = tracker.update(vehicle_dets, frame_idx)

                        active_moto_ids = set()
                        for tr in tracks:
                            if (
                                "NO_HELMET_MOTO" not in self.infraction_types
                                or tr.class_name != "motorcycle"
                            ):
                                continue
                            active_moto_ids.add(tr.track_id)
                            rec = moto_records.get(tr.track_id)
                            if rec is None:
                                rec = MotorcycleTrackRecord(
                                    track_id=tr.track_id,
                                    first_frame=frame_idx,
                                    last_frame=frame_idx,
                                    max_det_score=tr.score,
                                )
                                moto_records[tr.track_id] = rec
                            rec.last_frame = frame_idx
                            rec.max_det_score = max(rec.max_det_score, tr.score)

                            if (tr.bbox[3] - tr.bbox[1]) >= 60:
                                h_res = self.pipeline.helmet_clf.classify_motorcycle(frame, tr.bbox, person_dets)
                                sharp = _sharpness(h_res.crop_bgr)
                                area = float(h_res.crop_bgr.shape[0] * h_res.crop_bgr.shape[1])
                                quality = sharp * np.sqrt(max(1.0, area))
                                rec.helmet_samples.append(
                                    {
                                        "frame_idx": frame_idx,
                                        "no_helmet_score": h_res.no_helmet_score,
                                        "helmet_score": h_res.helmet_score,
                                        "rider_breakdown": h_res.rider_breakdown,
                                        "quality": quality,
                                    }
                                )
                                if quality > rec.best_quality:
                                    rec.best_quality = quality
                                    rec.best_frame_bgr = frame.copy()
                                    rec.best_union_bbox = h_res.union_bbox
                                    rec.best_moto_bbox = tr.bbox
                                    rec.best_frame_index = frame_idx
                                    rec.best_helmet_result = h_res

                                no_s, _, _ = rec.aggregate_helmet()
                                if no_s >= self.pipeline.helmet_thr:
                                    if not rec.clip_started:
                                        rec.clip_started = True
                                        rec.clip_frames = ring.snapshot()
                                    if rec.plate_result is None:
                                        rec.plate_result = self.pipeline.plate_reader.read_plate(
                                            frame, h_res.union_bbox
                                        )
                    finally:
                        self.inference_lock.release()

                    # Feed active clips & check dossier emit trigger (respect cooldown)
                    for tid, rec in list(moto_records.items()):
                        if rec.clip_started and raw_jpeg:
                            rec.clip_frames.append(raw_jpeg)
                        no_s, _, _ = rec.aggregate_helmet()
                        if (
                            not rec.emitted
                            and len(rec.helmet_samples) >= 2
                            and no_s >= self.pipeline.helmet_thr
                            and (time.monotonic() - self._last_emit_ts) >= self.emit_cooldown_s
                        ):
                            rec.emitted = True
                            self._last_emit_ts = time.monotonic()
                            threading.Thread(
                                target=self._emit_live_dossier,
                                args=(rec, ring, max(1.0, fps_ema)),
                                daemon=True,
                            ).start()
                        # Evict stale tracks
                        if frame_idx - rec.last_frame > 40:
                            moto_records.pop(tid, None)

                    dt = max(0.01, time.perf_counter() - t0)
                    inst_fps = 1.0 / dt
                    fps_ema = inst_fps if fps_ema == 0.0 else (0.7 * fps_ema + 0.3 * inst_fps)

                    ann = _draw_annotations(frame, tracks, moto_records, self.cam_code, frame_idx, max(1.0, fps_ema))
                    if self.red_light_analyzer is not None:
                        self.red_light_analyzer.draw_overlay(ann)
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
