from __future__ import annotations

import logging
import os
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .cabin import CabinInfractionClassifier, CabinResult
from .detector import Detection, YoloxDetector
from .helmet import HelmetClassifier, HelmetResult
from .plate import PlateReader, PlateResult
from .red_light import RedLightAnalyzer
from .ring_buffer import CircularFrameBuffer, encode_jpegs_to_mp4
from .storage import EvidenceUploader
from .tracker import ByteTracker, Track
from .wrong_way import WrongWayAnalyzer

logger = logging.getLogger("worker.processor")


@dataclass
class MotorcycleTrackRecord:
    track_id: int
    first_frame: int
    last_frame: int
    max_det_score: float = 0.0
    helmet_samples: List[Dict[str, Any]] = field(default_factory=list)
    best_frame_bgr: Optional[np.ndarray] = None
    best_union_bbox: Optional[Tuple[int, int, int, int]] = None
    best_moto_bbox: Optional[Tuple[float, float, float, float]] = None
    best_quality: float = -1.0
    best_frame_index: int = 0
    best_helmet_result: Optional[HelmetResult] = None
    plate_result: Optional[PlateResult] = None
    clip_started: bool = False
    clip_frames: List[bytes] = field(default_factory=list)
    post_frames_remaining: int = 0
    clip_event_offset_s: float = 0.0
    emitted: bool = False

    def aggregate_helmet(self) -> tuple[float, float, Dict[str, Dict[str, float]]]:
        if not self.helmet_samples:
            return 0.0, 0.0, {}
        # Average top-3 sharpest/highest-score samples for temporal robustness
        ordered = sorted(self.helmet_samples, key=lambda s: s["quality"], reverse=True)[:4]
        avg_no = float(np.mean([s["no_helmet_score"] for s in ordered]))
        avg_yes = float(np.mean([s["helmet_score"] for s in ordered]))
        best_breakdown = ordered[0]["rider_breakdown"]
        return round(avg_no, 4), round(avg_yes, 4), best_breakdown


def _sharpness(crop: np.ndarray) -> float:
    if crop.size == 0:
        return 0.0
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def _draw_annotations(
    frame: np.ndarray,
    tracks: List[Track],
    moto_records: Dict[int, MotorcycleTrackRecord],
    camera_code: str,
    frame_idx: int,
    fps: float,
    plate_bbox: Optional[Tuple[int, int, int, int]] = None,
    highlight_track_id: Optional[int] = None,
) -> np.ndarray:
    canvas = frame.copy()
    h, w = canvas.shape[:2]

    # Top subtle status bar
    overlay = canvas.copy()
    cv2.rectangle(overlay, (0, 0), (w, 34), (15, 23, 42), -1)
    cv2.addWeighted(overlay, 0.72, canvas, 0.28, 0, canvas)
    t_sec = frame_idx / max(1.0, fps)
    banner = f"{camera_code}  |  t={t_sec:05.2f}s (frame {frame_idx})  |  IA: INDICATIF (validation humaine requise)  |  DONNEES FICTIVES"
    cv2.putText(canvas, banner, (12, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.50, (241, 245, 249), 1, cv2.LINE_AA)

    for tr in tracks:
        x1, y1, x2, y2 = [int(v) for v in tr.bbox]
        color = (148, 163, 184)  # slate for other vehicles
        label = f"#{tr.track_id} {tr.class_name} {tr.score:.2f}"
        thickness = 2

        if tr.class_name == "motorcycle":
            rec = moto_records.get(tr.track_id)
            if rec and rec.helmet_samples:
                no_s, yes_s, _ = rec.aggregate_helmet()
                if no_s >= 0.55:
                    color = (48, 59, 255)  # vivid red alert (BGR)
                    plate_txt = f" | {rec.plate_result.normalized_plate}" if (rec.plate_result and rec.plate_result.normalized_plate) else ""
                    label = f"#{tr.track_id} MOTO SANS CASQUE {no_s:.2f}{plate_txt}"
                    thickness = 3
                else:
                    color = (94, 197, 34)  # emerald compliant (BGR)
                    label = f"#{tr.track_id} MOTO CASQUE {yes_s:.2f}"
            else:
                color = (245, 158, 11)  # amber tracked moto
                label = f"#{tr.track_id} moto {tr.score:.2f}"

            if highlight_track_id == tr.track_id and rec and rec.best_union_bbox:
                ux1, uy1, ux2, uy2 = rec.best_union_bbox
                cv2.rectangle(canvas, (ux1, uy1), (ux2, uy2), color, 3)

        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, thickness)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.52, 1)
        ty = max(th + 8, y1)
        cv2.rectangle(canvas, (x1, ty - th - 8), (x1 + tw + 10, ty), color, -1)
        cv2.putText(canvas, label, (x1 + 5, ty - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (255, 255, 255), 1, cv2.LINE_AA)

        # Draw subtle trajectory trail
        if len(tr.history) > 1:
            pts = np.array(tr.history[-20:], dtype=np.int32)
            cv2.polylines(canvas, [pts], False, color, 2, cv2.LINE_AA)

    if plate_bbox is not None:
        px1, py1, px2, py2 = plate_bbox
        cv2.rectangle(canvas, (px1, py1), (px2, py2), (0, 215, 255), 2)
        cv2.putText(
            canvas,
            "PLAQUE",
            (px1, max(18, py1 - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.48,
            (0, 215, 255),
            1,
            cv2.LINE_AA,
        )
    return canvas


ALERT_BGR = (48, 59, 255)


def _clamp_bbox(bbox: Tuple[float, float, float, float], shape: Tuple[int, ...]) -> Tuple[int, int, int, int]:
    x1, y1, x2, y2 = [int(v) for v in bbox]
    x1, y1 = max(0, x1), max(0, y1)
    return x1, y1, min(shape[1], max(x1 + 1, x2)), min(shape[0], max(y1 + 1, y2))


def _label_vehicle(canvas: np.ndarray, bbox: Tuple[int, int, int, int], text: str) -> None:
    x1, y1, x2, y2 = bbox
    cv2.rectangle(canvas, (x1, y1), (x2, y2), ALERT_BGR, 3)
    cv2.putText(
        canvas, text, (x1, max(20, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, ALERT_BGR, 2, cv2.LINE_AA
    )


def draw_line_snapshot(
    frame: np.ndarray,
    bbox: Tuple[int, int, int, int],
    label: str,
    analyzer: RedLightAnalyzer | WrongWayAnalyzer,
) -> np.ndarray:
    canvas = frame.copy()
    analyzer.draw_overlay(canvas)
    _label_vehicle(canvas, bbox, label)
    return canvas


def line_infractions(
    track: Track,
    frame: np.ndarray,
    red_light: Optional[RedLightAnalyzer],
    wrong_way: Optional[WrongWayAnalyzer],
) -> List[Dict[str, Any]]:
    """What this vehicle, of any kind, just did at the lines drawn for its camera."""
    found = []
    bbox = _clamp_bbox(track.bbox, frame.shape)
    if red_light is not None and red_light.is_stop_line_configured:
        crossing = red_light.check_track_crossing(track.track_id, track.bbox, frame.shape)
        if crossing is not None:
            score = round(crossing.red_confidence, 4)
            found.append(
                {
                    "category": "RED_LIGHT",
                    "score": score,
                    "predictions": {
                        "traffic_light_state": crossing.traffic_light_state,
                        "red_confidence": crossing.red_confidence,
                        "stop_line_crossed": True,
                        "vehicle_class": track.class_name,
                    },
                    "annotated": draw_line_snapshot(
                        frame, bbox, f"#{track.track_id} FEU ROUGE {score:.2f}", red_light
                    ),
                }
            )
    if wrong_way is not None and wrong_way.check(track.track_id, track.bbox, frame.shape):
        # The direction is measured, not guessed: what can be wrong is the vehicle itself.
        score = round(float(track.score), 4)
        found.append(
            {
                "category": "WRONG_WAY",
                "score": score,
                "predictions": {"wrong_way": True, "vehicle_class": track.class_name},
                "annotated": draw_line_snapshot(
                    frame, bbox, f"#{track.track_id} SENS INTERDIT {score:.2f}", wrong_way
                ),
            }
        )
    return found


def draw_cabin_snapshot(
    frame: np.ndarray,
    bbox: Tuple[int, int, int, int],
    cabin_bbox: Tuple[int, int, int, int],
    track_id: int,
    label: str,
    score: float,
) -> np.ndarray:
    canvas = frame.copy()
    cv2.rectangle(canvas, cabin_bbox[:2], cabin_bbox[2:], (0, 215, 255), 2)
    _label_vehicle(canvas, bbox, f"#{track_id} {label} {score:.2f}")
    return canvas


# One blurred picture must not accuse anyone: this many sharp ones have to agree.
CABIN_MIN_SAMPLES = 3


def new_cabin_record(track: Track, frame_idx: int) -> Dict[str, Any]:
    return {
        "track_id": track.track_id,
        "class_name": track.class_name,
        "samples": [],
        "best_frame_bgr": None,
        "best_bbox": None,
        "best_cabin_bbox": None,
        "best_quality": -1.0,
        "best_frame_idx": frame_idx,
        "det_score": track.score,
    }


def add_cabin_sample(
    record: Dict[str, Any],
    cabin: CabinResult,
    frame: np.ndarray,
    bbox: Tuple[float, float, float, float],
    frame_idx: int,
) -> None:
    area = float(cabin.crop_bgr.shape[0] * cabin.crop_bgr.shape[1])
    quality = _sharpness(cabin.crop_bgr) * np.sqrt(max(1.0, area))
    record["samples"].append(
        {
            "quality": quality,
            "cabin_visible_score": cabin.cabin_visible_score,
            "no_seatbelt_score": cabin.no_seatbelt_score,
            "phone_driving_score": cabin.phone_driving_score,
            "cell_phone_det_score": cabin.cell_phone_det_score,
        }
    )
    if quality > record["best_quality"]:
        record["best_quality"] = quality
        record["best_frame_bgr"] = frame.copy()
        record["best_bbox"] = _clamp_bbox(bbox, frame.shape)
        record["best_cabin_bbox"] = cabin.cabin_bbox
        record["best_frame_idx"] = frame_idx


def cabin_infractions(
    record: Dict[str, Any], classifier: CabinInfractionClassifier, check_seatbelt: bool, check_phone: bool
) -> Tuple[List[Tuple[str, float, str]], Dict[str, Any]]:
    """The infractions (code, score, label) the sharpest samples agree on, with the scores to show."""
    if not record["samples"] or record["best_frame_bgr"] is None or record["best_bbox"] is None:
        return [], {}
    readable = [s for s in record["samples"] if s["cabin_visible_score"] > 0]
    if len(readable) < CABIN_MIN_SAMPLES:
        return [], {}
    top = sorted(readable, key=lambda s: s["quality"], reverse=True)[:4]

    def mean(key: str) -> float:
        return round(float(np.mean([s[key] for s in top])), 4)

    predictions = {
        "cabin_visible_score": mean("cabin_visible_score"),
        "no_seatbelt_score": mean("no_seatbelt_score"),
        "phone_driving_score": mean("phone_driving_score"),
        "cell_phone_det_score": round(float(max(s["cell_phone_det_score"] for s in top)), 4),
        "vehicle_class": record["class_name"],
    }

    def agreed(key: str, threshold: float) -> bool:
        above = sum(s[key] >= threshold for s in top)
        return predictions[key] >= threshold and above >= CABIN_MIN_SAMPLES

    found = []
    if check_seatbelt and agreed("no_seatbelt_score", classifier.seatbelt_threshold):
        found.append(("NO_SEATBELT", predictions["no_seatbelt_score"], "SANS CEINTURE"))
    if check_phone and agreed("phone_driving_score", classifier.phone_threshold):
        found.append(("PHONE_DRIVING", predictions["phone_driving_score"], "TELEPHONE AU VOLANT"))
    return found, predictions


class VisionPipeline:
    def __init__(self, models_dir: Optional[Path] = None):
        data_dir = Path(os.environ.get("DATA_DIR", "/data"))
        self.models_dir = Path(models_dir) if models_dir else (data_dir / "models")
        intra = int(os.environ.get("ONNX_INTRA_OP_THREADS", "2"))
        self.det_conf = float(os.environ.get("DETECTION_CONF_THRESHOLD", "0.35"))
        self.helmet_thr = float(os.environ.get("HELMET_NO_HELMET_THRESHOLD", "0.55"))
        self.helmet_every_n = int(os.environ.get("HELMET_EVAL_EVERY_N_FRAMES", "4"))

        self.detector = YoloxDetector(
            str(self.models_dir / "yolox_s.onnx"),
            score_thr=0.20,
            intra_op_threads=intra,
        )
        self.helmet_clf = HelmetClassifier(
            str(self.models_dir / "helmet_classifier.onnx"),
            no_helmet_threshold=self.helmet_thr,
            intra_op_threads=intra,
        )
        self.plate_reader = PlateReader(
            str(self.models_dir / "yolo-v9-t-384-license-plates-end2end.onnx"),
            det_conf_threshold=0.20,
            intra_op_threads=intra,
        )
        self.cabin_clf = CabinInfractionClassifier(
            str(self.models_dir / "siglip2_vision_fp16.onnx"),
            str(self.models_dir / "cabin_head.npz"),
            intra_op_threads=intra,
        )
        self.model_versions = {
            "vehicle_detector": "YOLOX-S (ONNX, Apache 2.0)",
            "tracker": "ByteTrack (Kalman + Hungarian, MIT)",
            "helmet_classifier": "ConvNeXt-Tiny HELMET (ONNX, CC-BY-4.0 / Apache 2.0)",
            "cabin_classifier": "SigLIP 2 Base FP16 (ONNX, Apache 2.0) + modèle entraîné (cabin_head)",
            "plate_detector": "YOLOv9-T 384 end2end (ONNX, MIT)",
            "plate_ocr": "RapidOCR / PP-OCRv4 (ONNX, Apache 2.0)",
        }

    def analyze_video(
        self,
        video_path: str,
        camera_code: str = "CAM-BKO-01",
        pre_event_seconds: float = 2.5,
        post_event_seconds: float = 2.5,
        progress_cb=None,
        create_annotated_video: bool = True,
        work_dir: Optional[Path] = None,
        enabled_infractions: Optional[List[str]] = None,
        roi_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        t_start = time.perf_counter()
        active_set = set(["NO_HELMET_MOTO"] if enabled_infractions is None else enabled_infractions)
        check_helmet = "NO_HELMET_MOTO" in active_set
        check_red_light = "RED_LIGHT" in active_set
        check_seatbelt = "NO_SEATBELT" in active_set
        check_phone = "PHONE_DRIVING" in active_set
        red_light_analyzer = RedLightAnalyzer(roi_config) if check_red_light else None
        wrong_way_analyzer = WrongWayAnalyzer(roi_config) if "WRONG_WAY" in active_set else None
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise RuntimeError(f"Impossible d'ouvrir la vidéo: {video_path}")

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 15.0)
        if fps <= 1.0 or fps > 60.0:
            fps = 15.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        tracker = ByteTracker(high_thresh=self.det_conf, low_thresh=0.18)
        ring = CircularFrameBuffer(fps=fps, pre_seconds=pre_event_seconds, post_seconds=post_event_seconds)
        moto_records: Dict[int, MotorcycleTrackRecord] = {}
        vehicle_records: Dict[int, Dict[str, Any]] = {}
        line_events: List[Dict[str, Any]] = []
        seen_vehicle_ids: set[int] = set()
        annotated_jpegs: List[bytes] = []

        det_latencies: List[float] = []
        helmet_latencies: List[float] = []
        plate_latencies: List[float] = []

        frame_idx = 0
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            frame_idx += 1

            raw_jpeg = ring.push(frame)

            # 1. Vehicle & person detection (YOLOX ONNX)
            td0 = time.perf_counter()
            dets = self.detector.detect(frame)
            det_latencies.append((time.perf_counter() - td0) * 1000.0)

            person_dets = [d for d in dets if d.class_name == "person"]
            traffic_light_dets = [d for d in dets if d.class_name == "traffic_light"]
            vehicle_dets = [d for d in dets if d.class_name in ("motorcycle", "car", "bus", "truck", "bicycle")]

            if red_light_analyzer is not None:
                red_light_analyzer.update_light_state(frame, traffic_light_dets)

            # 2. Multi-object tracking (ByteTrack)
            tracks = tracker.update(vehicle_dets, frame_idx)
            for tr in tracks:
                seen_vehicle_ids.add(tr.track_id)

            active_moto_ids = set()
            for tr in tracks:
                # 2b. Red light and wrong way, on ALL vehicle classes
                for found in line_infractions(tr, frame, red_light_analyzer, wrong_way_analyzer):
                    line_events.append(
                        {
                            **found,
                            "track_id": tr.track_id,
                            "bbox": _clamp_bbox(tr.bbox, frame.shape),
                            "det_score": float(tr.score),
                            "frame_idx": frame_idx,
                            "frame_bgr": frame.copy(),
                            "clip_frames": ring.snapshot(),
                        }
                    )

                # 2c. Cabin infractions (NO_SEATBELT / PHONE_DRIVING) on cars/trucks/buses
                if (
                    (check_seatbelt or check_phone)
                    and self.cabin_clf.available
                    and tr.class_name in ("car", "truck", "bus")
                ):
                    vrec = vehicle_records.get(tr.track_id)
                    if vrec is None:
                        vrec = {
                            **new_cabin_record(tr, frame_idx),
                            "clip_frames": ring.snapshot(),
                            "clip_started": False,
                            "post_remaining": 0,
                        }
                        vehicle_records[tr.track_id] = vrec
                    vrec["det_score"] = max(vrec["det_score"], tr.score)
                    if frame_idx % 5 == 0 or not vrec["samples"]:
                        cab = self.cabin_clf.analyze_cabin(
                            frame,
                            tr.bbox,
                            detector=self.detector if check_phone else None,
                            check_seatbelt=check_seatbelt,
                            check_phone=check_phone,
                        )
                        if cab is not None:
                            add_cabin_sample(vrec, cab, frame, tr.bbox, frame_idx)
                            if (
                                (check_seatbelt and cab.no_seatbelt_score >= self.cabin_clf.seatbelt_threshold)
                                or (check_phone and cab.phone_driving_score >= self.cabin_clf.phone_threshold)
                            ):
                                if not vrec["clip_started"]:
                                    vrec["clip_started"] = True
                                    vrec["clip_frames"] = ring.snapshot()
                                    vrec["post_remaining"] = ring.max_post_frames

                if not check_helmet or tr.class_name != "motorcycle":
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

                bbox_h = tr.bbox[3] - tr.bbox[1]
                # 3. Event-driven Helmet classification (ONLY on motorcycles!)
                if bbox_h >= 60 and (frame_idx % self.helmet_every_n == 0 or not rec.helmet_samples):
                    th0 = time.perf_counter()
                    h_res = self.helmet_clf.classify_motorcycle(frame, tr.bbox, person_dets)
                    helmet_latencies.append((time.perf_counter() - th0) * 1000.0)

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
                    if no_s >= self.helmet_thr and not rec.clip_started:
                        rec.clip_started = True
                        rec.clip_frames = ring.snapshot()
                        rec.post_frames_remaining = ring.max_post_frames
                        rec.clip_event_offset_s = frame_idx / fps

                # 4. Event-driven Plate Detection + OCR (ONLY on suspect no-helmet tracks!)
                no_s, _, _ = rec.aggregate_helmet()
                if no_s >= self.helmet_thr and rec.best_frame_bgr is not None and rec.best_union_bbox is not None:
                    need_plate = rec.plate_result is None or (
                        rec.plate_result.format_detected == "UNKNOWN" and frame_idx % 10 == 0
                    )
                    if need_plate:
                        tp0 = time.perf_counter()
                        p_res = self.plate_reader.read_plate(frame, rec.best_union_bbox)
                        plate_latencies.append((time.perf_counter() - tp0) * 1000.0)
                        if rec.plate_result is None:
                            rec.plate_result = p_res
                        else:
                            cur_bonus = 0.25 if rec.plate_result.format_detected in ("MALI_NEW", "MALI_CLASSIC") else 0.0
                            new_bonus = 0.25 if p_res.format_detected in ("MALI_NEW", "MALI_CLASSIC") else 0.0
                            if (p_res.ocr_score + new_bonus) > (rec.plate_result.ocr_score + cur_bonus):
                                rec.plate_result = p_res

            # Feed active clip recorders from circular buffer stream
            for tid, rec in moto_records.items():
                if rec.clip_started and raw_jpeg:
                    if tid in active_moto_ids:
                        rec.clip_frames.append(raw_jpeg)
                        rec.post_frames_remaining = ring.max_post_frames
                    elif rec.post_frames_remaining > 0:
                        rec.clip_frames.append(raw_jpeg)
                        rec.post_frames_remaining -= 1

            # Feed active cabin clip recorders & red-light / wrong-way post-event frames
            if raw_jpeg:
                for vrec in vehicle_records.values():
                    if vrec["clip_started"] and vrec["post_remaining"] > 0:
                        vrec["clip_frames"].append(raw_jpeg)
                        vrec["post_remaining"] -= 1
                for item in line_events:
                    if len(item["clip_frames"]) < (ring.max_pre_frames + ring.max_post_frames):
                        item["clip_frames"].append(raw_jpeg)

            # Build annotated overview frame
            if create_annotated_video:
                ann_frame = _draw_annotations(frame, tracks, moto_records, camera_code, frame_idx, fps)
                for analyzer in (red_light_analyzer, wrong_way_analyzer):
                    if analyzer is not None:
                        analyzer.draw_overlay(ann_frame)
                ok_a, enc_a = cv2.imencode(".jpg", ann_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
                if ok_a:
                    annotated_jpegs.append(enc_a.tobytes())

            if progress_cb and frame_idx % 10 == 0 and total_frames > 0:
                pct = min(90.0, (frame_idx / total_frames) * 88.0)
                progress_cb(
                    progress_pct=round(pct, 1),
                    frames_processed=frame_idx,
                    total_frames=total_frames,
                    fps=fps,
                    vehicles_detected=len(seen_vehicle_ids),
                    motorcycles_tracked=len(moto_records),
                )

        cap.release()

        # Finalize suspect events (filter short noise tracks < 3 hits)
        events: List[Dict[str, Any]] = []
        tmp_dir = work_dir or Path(tempfile.mkdtemp(prefix="surv_job_"))
        tmp_dir.mkdir(parents=True, exist_ok=True)

        for rec in moto_records.values():
            if len(rec.helmet_samples) < 1:
                continue
            no_s, yes_s, breakdown = rec.aggregate_helmet()
            if no_s < self.helmet_thr:
                continue
            if rec.best_frame_bgr is None or rec.best_union_bbox is None:
                continue

            # Final OCR pass on sharpest frame if still empty
            if (
                rec.plate_result is None
                or not rec.plate_result.normalized_plate
            ):
                tp0 = time.perf_counter()
                rec.plate_result = self.plate_reader.read_plate(rec.best_frame_bgr, rec.best_union_bbox)
                plate_latencies.append((time.perf_counter() - tp0) * 1000.0)

            clip_path = tmp_dir / f"track_{rec.track_id}_clip.mp4"
            clip_frames = rec.clip_frames if rec.clip_frames else ring.snapshot()
            encode_jpegs_to_mp4(clip_frames, clip_path, fps=fps)

            # Save snapshot_raw, snapshot_annotated, rider_crop, plate_crop
            raw_path = tmp_dir / f"track_{rec.track_id}_raw.jpg"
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
                moto_records,
                camera_code,
                rec.best_frame_index,
                fps,
                plate_bbox=rec.plate_result.plate_bbox if rec.plate_result else None,
                highlight_track_id=rec.track_id,
            )
            ann_path = tmp_dir / f"track_{rec.track_id}_annotated.jpg"
            cv2.imwrite(str(ann_path), ann_snap, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

            ux1, uy1, ux2, uy2 = rec.best_union_bbox
            rider_crop = rec.best_frame_bgr[uy1:uy2, ux1:ux2]
            rider_path = tmp_dir / f"track_{rec.track_id}_rider.jpg"
            cv2.imwrite(str(rider_path), rider_crop, [int(cv2.IMWRITE_JPEG_QUALITY), 94])

            plate_path = None
            if rec.plate_result and rec.plate_result.plate_crop_bgr is not None:
                plate_path = tmp_dir / f"track_{rec.track_id}_plate.jpg"
                # Save upscaled crisp copy for agent zoom inspection
                pc = rec.plate_result.plate_crop_bgr
                if pc.shape[0] < 120:
                    sc = 120.0 / max(1, pc.shape[0])
                    pc = cv2.resize(pc, (int(pc.shape[1] * sc), int(pc.shape[0] * sc)), interpolation=cv2.INTER_CUBIC)
                cv2.imwrite(str(plate_path), pc, [int(cv2.IMWRITE_JPEG_QUALITY), 95])

            events.append(
                {
                    "category": "NO_HELMET_MOTO",
                    "track_id": rec.track_id,
                    "event_frame_index": rec.best_frame_index,
                    "video_offset_seconds": round(rec.best_frame_index / fps, 2),
                    "video_fps": round(fps, 2),
                    "clip_pre_seconds": pre_event_seconds,
                    "clip_post_seconds": post_event_seconds,
                    "vehicle_det_score": round(rec.max_det_score, 4),
                    "helmet_no_helmet_score": no_s,
                    "helmet_score": yes_s,
                    "rider_predictions": breakdown,
                    "plate_raw_ocr": rec.plate_result.raw_text if rec.plate_result else "",
                    "plate_normalized": rec.plate_result.normalized_plate if rec.plate_result else "",
                    "plate_format": rec.plate_result.format_detected if rec.plate_result else "UNKNOWN",
                    "plate_det_score": rec.plate_result.det_score if rec.plate_result else 0.0,
                    "plate_ocr_score": rec.plate_result.ocr_score if rec.plate_result else 0.0,
                    "paths": {
                        "CLIP_MP4": clip_path,
                        "SNAPSHOT_RAW": raw_path,
                        "SNAPSHOT_ANNOTATED": ann_path,
                        "RIDER_CROP": rider_path,
                        "PLATE_CROP": plate_path,
                    },
                    "model_metadata": {
                        **self.model_versions,
                        "samples_evaluated": len(rec.helmet_samples),
                        "avg_det_ms": round(float(np.mean(det_latencies)), 1) if det_latencies else 0.0,
                        "avg_helmet_ms": round(float(np.mean(helmet_latencies)), 1) if helmet_latencies else 0.0,
                        "avg_plate_ms": round(float(np.mean(plate_latencies)), 1) if plate_latencies else 0.0,
                    },
                }
            )

        # Finalize RED_LIGHT and WRONG_WAY events
        for rl in line_events:
            tid = rl["track_id"]
            stem = f"{rl['category'].lower()}_{tid}_{rl['frame_idx']}"
            f_bgr = rl["frame_bgr"]
            bbox = rl["bbox"]
            p_res = self.plate_reader.read_plate(f_bgr, bbox)
            clip_path = tmp_dir / f"{stem}_clip.mp4"
            encode_jpegs_to_mp4(rl["clip_frames"] or ring.snapshot(), clip_path, fps=fps)
            raw_path = tmp_dir / f"{stem}_raw.jpg"
            cv2.imwrite(str(raw_path), f_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            x1, y1, x2, y2 = bbox
            ann_path = tmp_dir / f"{stem}_ann.jpg"
            cv2.imwrite(str(ann_path), rl["annotated"], [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            crop_path = tmp_dir / f"{stem}_crop.jpg"
            cv2.imwrite(str(crop_path), f_bgr[y1:y2, x1:x2], [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            plate_path = None
            if p_res and p_res.plate_crop_bgr is not None:
                pc = p_res.plate_crop_bgr
                if pc.shape[0] < 120:
                    sc = 120.0 / max(1, pc.shape[0])
                    pc = cv2.resize(pc, (int(pc.shape[1] * sc), int(pc.shape[0] * sc)), interpolation=cv2.INTER_CUBIC)
                plate_path = tmp_dir / f"{stem}_plate.jpg"
                cv2.imwrite(str(plate_path), pc, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
            events.append(
                {
                    "category": rl["category"],
                    "track_id": tid,
                    "event_frame_index": rl["frame_idx"],
                    "video_offset_seconds": round(rl["frame_idx"] / fps, 2),
                    "video_fps": round(fps, 2),
                    "clip_pre_seconds": pre_event_seconds,
                    "clip_post_seconds": post_event_seconds,
                    "vehicle_det_score": round(rl["det_score"], 4),
                    "helmet_no_helmet_score": rl["score"],
                    "helmet_score": 0.0,
                    "rider_predictions": rl["predictions"],
                    "plate_raw_ocr": p_res.raw_text if p_res else "",
                    "plate_normalized": p_res.normalized_plate if p_res else "",
                    "plate_format": p_res.format_detected if p_res else "UNKNOWN",
                    "plate_det_score": p_res.det_score if p_res else 0.0,
                    "plate_ocr_score": p_res.ocr_score if p_res else 0.0,
                    "paths": {
                        "CLIP_MP4": clip_path,
                        "SNAPSHOT_RAW": raw_path,
                        "SNAPSHOT_ANNOTATED": ann_path,
                        "RIDER_CROP": crop_path,
                        "PLATE_CROP": plate_path,
                    },
                    "model_metadata": {
                        **self.model_versions,
                        "infraction": rl["category"],
                    },
                }
            )

        # Finalize cabin infraction events (NO_SEATBELT, PHONE_DRIVING)
        for vrec in vehicle_records.values():
            triggers, predictions = cabin_infractions(vrec, self.cabin_clf, check_seatbelt, check_phone)
            if not triggers:
                continue

            f_bgr = vrec["best_frame_bgr"]
            bbox = vrec["best_bbox"]
            cbbox = vrec["best_cabin_bbox"] or bbox
            p_res = self.plate_reader.read_plate(f_bgr, bbox)
            clip_path = tmp_dir / f"cabin_{vrec['track_id']}_clip.mp4"
            encode_jpegs_to_mp4(vrec["clip_frames"] or ring.snapshot(), clip_path, fps=fps)
            raw_path = tmp_dir / f"cabin_{vrec['track_id']}_raw.jpg"
            cv2.imwrite(str(raw_path), f_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            crop_path = tmp_dir / f"cabin_{vrec['track_id']}_cabin.jpg"
            cv2.imwrite(str(crop_path), f_bgr[cbbox[1] : cbbox[3], cbbox[0] : cbbox[2]], [int(cv2.IMWRITE_JPEG_QUALITY), 94])
            plate_path = None
            if p_res and p_res.plate_crop_bgr is not None:
                pc = p_res.plate_crop_bgr
                if pc.shape[0] < 120:
                    sc = 120.0 / max(1, pc.shape[0])
                    pc = cv2.resize(pc, (int(pc.shape[1] * sc), int(pc.shape[0] * sc)), interpolation=cv2.INTER_CUBIC)
                plate_path = tmp_dir / f"cabin_{vrec['track_id']}_plate.jpg"
                cv2.imwrite(str(plate_path), pc, [int(cv2.IMWRITE_JPEG_QUALITY), 95])

            for cat_code, cat_score, cat_label in triggers:
                ann_snap = draw_cabin_snapshot(f_bgr, bbox, cbbox, vrec["track_id"], cat_label, cat_score)
                ann_path = tmp_dir / f"cabin_{vrec['track_id']}_{cat_code}_ann.jpg"
                cv2.imwrite(str(ann_path), ann_snap, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
                events.append(
                    {
                        "category": cat_code,
                        "track_id": vrec["track_id"],
                        "event_frame_index": vrec["best_frame_idx"],
                        "video_offset_seconds": round(vrec["best_frame_idx"] / fps, 2),
                        "video_fps": round(fps, 2),
                        "clip_pre_seconds": pre_event_seconds,
                        "clip_post_seconds": post_event_seconds,
                        "vehicle_det_score": round(vrec["det_score"], 4),
                        "helmet_no_helmet_score": cat_score,
                        "helmet_score": 0.0,
                        "rider_predictions": predictions,
                        "plate_raw_ocr": p_res.raw_text if p_res else "",
                        "plate_normalized": p_res.normalized_plate if p_res else "",
                        "plate_format": p_res.format_detected if p_res else "UNKNOWN",
                        "plate_det_score": p_res.det_score if p_res else 0.0,
                        "plate_ocr_score": p_res.ocr_score if p_res else 0.0,
                        "paths": {
                            "CLIP_MP4": clip_path,
                            "SNAPSHOT_RAW": raw_path,
                            "SNAPSHOT_ANNOTATED": ann_path,
                            "RIDER_CROP": crop_path,
                            "PLATE_CROP": plate_path,
                        },
                        "model_metadata": {
                            **self.model_versions,
                            "infraction": cat_code,
                            "samples_evaluated": len(vrec["samples"]),
                        },
                    }
                )

        annotated_video_path = None
        if create_annotated_video and annotated_jpegs:
            annotated_video_path = tmp_dir / "annotated_overview.mp4"
            encode_jpegs_to_mp4(annotated_jpegs, annotated_video_path, fps=fps)

        # Also summarize all motorcycle tracks (including compliant ones) for evaluation
        track_summaries = []
        for rec in moto_records.values():
            no_s, yes_s, _ = rec.aggregate_helmet()
            track_summaries.append(
                {
                    "track_id": rec.track_id,
                    "samples": len(rec.helmet_samples),
                    "no_helmet_score": no_s,
                    "helmet_score": yes_s,
                    "flagged": no_s >= self.helmet_thr,
                    "plate_normalized": rec.plate_result.normalized_plate if rec.plate_result else "",
                    "plate_raw_ocr": rec.plate_result.raw_text if rec.plate_result else "",
                    "plate_ocr_score": rec.plate_result.ocr_score if rec.plate_result else 0.0,
                }
            )

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        return {
            "video_path": video_path,
            "fps": round(fps, 2),
            "total_frames": frame_idx,
            "vehicles_detected": len(seen_vehicle_ids),
            "motorcycles_tracked": len(moto_records),
            "infractions_detected": len(events),
            "events": events,
            "track_summaries": track_summaries,
            "annotated_video_path": annotated_video_path,
            "latency": {
                "total_ms": round(elapsed_ms, 1),
                "avg_det_ms": round(float(np.mean(det_latencies)), 1) if det_latencies else 0.0,
                "avg_helmet_ms": round(float(np.mean(helmet_latencies)), 1) if helmet_latencies else 0.0,
                "avg_plate_ms": round(float(np.mean(plate_latencies)), 1) if plate_latencies else 0.0,
            },
            "model_versions": self.model_versions,
        }


def upload_and_submit_job_results(
    *,
    job: Dict[str, Any],
    analysis: Dict[str, Any],
    uploader: EvidenceUploader,
    api_base_url: str,
    worker_token: str,
) -> List[Dict[str, Any]]:
    import requests

    headers = {"X-Worker-Token": worker_token, "Content-Type": "application/json"}
    uploader.ensure_bucket()

    # Upload annotated overview video
    ann_key = ""
    ann_sha = ""
    ann_size = 0
    ann_path = analysis.get("annotated_video_path")
    if ann_path and Path(ann_path).exists():
        meta = uploader.upload_file(
            Path(ann_path),
            object_key=f"jobs/{job['id']}/annotated_overview.mp4",
            content_type="video/mp4",
            kind="ANNOTATED_OVERVIEW",
        )
        ann_key = str(meta["object_key"])
        ann_sha = str(meta["sha256"])
        ann_size = int(meta["size_bytes"])

    # An interrupted attempt may have submitted some of these already.
    known = {(d["track_id"], d["category"]) for d in job.get("existing_dossiers") or []}
    created_dossiers = []
    for ev in analysis["events"]:
        if (ev["track_id"], ev.get("category", "NO_HELMET_MOTO")) in known:
            continue
        ev_uuid = uuid.uuid4().hex[:10]
        uploaded_files = []
        mime_map = {
            "CLIP_MP4": ("video/mp4", "clip.mp4"),
            "SNAPSHOT_RAW": ("image/jpeg", "snapshot_raw.jpg"),
            "SNAPSHOT_ANNOTATED": ("image/jpeg", "snapshot_annotated.jpg"),
            "RIDER_CROP": ("image/jpeg", "rider_crop.jpg"),
            "PLATE_CROP": ("image/jpeg", "plate_crop.jpg"),
        }
        for kind, path in ev["paths"].items():
            if path is None or not Path(path).exists():
                continue
            ct, fname = mime_map[kind]
            key = f"dossiers/{job['id']}/t{ev['track_id']}_{ev_uuid}/{fname}"
            uploaded_files.append(uploader.upload_file(Path(path), key, ct, kind))

        payload = {
            "video_job_id": job["id"],
            "attempt": job.get("attempt"),
            "category": ev.get("category", "NO_HELMET_MOTO"),
            "event_timestamp": datetime.now(timezone.utc).isoformat(),
            "video_offset_seconds": ev["video_offset_seconds"],
            "video_fps": ev["video_fps"],
            "event_frame_index": ev["event_frame_index"],
            "clip_pre_seconds": ev["clip_pre_seconds"],
            "clip_post_seconds": ev["clip_post_seconds"],
            "track_id": ev["track_id"],
            "vehicle_det_score": ev["vehicle_det_score"],
            "helmet_no_helmet_score": ev["helmet_no_helmet_score"],
            "rider_predictions": ev["rider_predictions"],
            "plate_raw_ocr": ev["plate_raw_ocr"],
            "plate_normalized": ev["plate_normalized"],
            "plate_det_score": ev["plate_det_score"],
            "plate_ocr_score": ev["plate_ocr_score"],
            "model_metadata": ev["model_metadata"],
            "evidence_files": uploaded_files,
        }
        resp = requests.post(f"{api_base_url}/internal/dossiers/", json=payload, headers=headers, timeout=30)
        resp.raise_for_status()
        created_dossiers.append(resp.json())

    patch_payload = {
        "status": "COMPLETED",
        "progress_pct": 100.0,
        "fps": analysis["fps"],
        "total_frames": analysis["total_frames"],
        "frames_processed": analysis["total_frames"],
        "vehicles_detected": analysis["vehicles_detected"],
        "motorcycles_tracked": analysis["motorcycles_tracked"],
        "infractions_detected": len(known) + len(created_dossiers),
        "attempt": job.get("attempt"),
        "annotated_video_key": ann_key,
        "annotated_video_sha256": ann_sha,
        "annotated_video_size": ann_size,
    }
    requests.patch(
        f"{api_base_url}/internal/jobs/{job['id']}/progress/",
        json=patch_payload,
        headers=headers,
        timeout=30,
    ).raise_for_status()
    return created_dossiers
