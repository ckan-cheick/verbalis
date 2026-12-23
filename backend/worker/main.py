from __future__ import annotations

import argparse
import os
import shutil
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import requests

from logging_setup import setup_logging
from pipeline.calibration import CalibrationRunner
from pipeline.live_stream import LiveStreamManager
from pipeline.processor import VisionPipeline, upload_and_submit_job_results
from pipeline.storage import EvidenceUploader


HEARTBEAT_SECONDS = 15.0


@contextmanager
def job_heartbeat(send, interval: float = HEARTBEAT_SECONDS):
    """
    Tell the API the job is alive, from its own thread: opening, encoding and uploading a
    video report no progress, and a silent job is handed to another worker.
    """
    done = threading.Event()

    def beat() -> None:
        while not done.wait(interval):
            try:
                send()
            except Exception:
                pass

    thread = threading.Thread(target=beat, name="job-heartbeat", daemon=True)
    thread.start()
    try:
        yield
    finally:
        done.set()
        thread.join(timeout=12)


def run_daemon() -> None:
    logger = setup_logging()
    api_base = os.environ.get("WORKER_API_BASE_URL", "http://api:8000/api").rstrip("/")
    worker_token = os.environ.get("WORKER_API_TOKEN", "mvp-internal-worker-token-2026-local-only")
    poll_interval = float(os.environ.get("WORKER_POLL_INTERVAL", "3"))
    headers = {"X-Worker-Token": worker_token, "Content-Type": "application/json"}

    logger.info("Starting vision worker daemon (loading ONNX models)...", extra={"event": "worker_startup"})
    pipeline = VisionPipeline()
    uploader = EvidenceUploader()
    logger.info(
        "ONNX models loaded successfully on CPUExecutionProvider",
        extra={"event": "models_ready"},
    )
    inference_lock = threading.Lock()
    live_manager = LiveStreamManager(
        pipeline=pipeline,
        uploader=uploader,
        api_base=api_base,
        worker_token=worker_token,
        inference_lock=inference_lock,
    )
    live_manager.start()
    CalibrationRunner(pipeline.detector, inference_lock, api_base, worker_token).start()

    while True:
        try:
            resp = requests.post(f"{api_base}/internal/jobs/claim/", headers=headers, timeout=15)
            if resp.status_code != 200:
                logger.warning(f"Claim endpoint returned {resp.status_code}", extra={"event": "claim_warn"})
                time.sleep(poll_interval)
                continue
            job = resp.json().get("job")
            if not job:
                time.sleep(poll_interval)
                continue

            job_id = job["id"]
            video_path = job["video_path"]
            logger.info(
                f"Processing job {job_id} ({job['source_filename']})",
                extra={"event": "job_started", "job_id": job_id},
            )
            tmp_dir = Path(tempfile.mkdtemp(prefix=f"job_{job_id[:8]}_"))
            try:
                def progress_cb(**kw):
                    try:
                        resp = requests.patch(
                            f"{api_base}/internal/jobs/{job_id}/progress/",
                            json={**kw, "attempt": job.get("attempt")},
                            headers=headers,
                            timeout=10,
                        )
                    except Exception:
                        return
                    if resp.status_code == 409:
                        raise RuntimeError("Analyse reprise par une autre tentative.")

                with job_heartbeat(progress_cb):
                    with inference_lock:
                        analysis = pipeline.analyze_video(
                            video_path=video_path,
                            camera_code=job.get("camera_code", "CAM-BKO-01"),
                            pre_event_seconds=float(job.get("pre_event_seconds", 2.5)),
                            post_event_seconds=float(job.get("post_event_seconds", 2.5)),
                            progress_cb=progress_cb,
                            create_annotated_video=True,
                            work_dir=tmp_dir,
                            enabled_infractions=job.get("infraction_types") or ["NO_HELMET_MOTO"],
                            roi_config=job.get("roi_config") or {},
                        )
                    created = upload_and_submit_job_results(
                        job=job,
                        analysis=analysis,
                        uploader=uploader,
                        api_base_url=api_base,
                        worker_token=worker_token,
                    )
                logger.info(
                    f"Completed job {job_id}: motos={analysis['motorcycles_tracked']}, dossiers={len(created)}",
                    extra={
                        "event": "job_completed",
                        "job_id": job_id,
                        "latency_ms": analysis["latency"]["total_ms"],
                    },
                )
            except Exception as exc:
                logger.exception(f"Job {job_id} failed: {exc}", extra={"event": "job_failed", "job_id": job_id})
                try:
                    requests.patch(
                        f"{api_base}/internal/jobs/{job_id}/progress/",
                        json={
                            "status": "FAILED",
                            "error_message": str(exc),
                            "attempt": job.get("attempt"),
                        },
                        headers=headers,
                        timeout=10,
                    )
                except Exception:
                    pass
            finally:
                shutil.rmtree(tmp_dir, ignore_errors=True)
        except Exception as exc:
            logger.error(f"Worker loop error: {exc}", extra={"event": "loop_error"})
            time.sleep(poll_interval)


def run_single_video(video_path: str, models_dir: str | None = None) -> None:
    import json

    logger = setup_logging()
    pipeline = VisionPipeline(models_dir=Path(models_dir) if models_dir else None)
    analysis = pipeline.analyze_video(video_path=video_path, create_annotated_video=False)
    summary = {
        "video_path": analysis["video_path"],
        "fps": analysis["fps"],
        "total_frames": analysis["total_frames"],
        "vehicles_detected": analysis["vehicles_detected"],
        "motorcycles_tracked": analysis["motorcycles_tracked"],
        "infractions_detected": analysis["infractions_detected"],
        "latency": analysis["latency"],
        "tracks": analysis["track_summaries"],
        "events": [
            {
                "track_id": e["track_id"],
                "vehicle_det_score": e["vehicle_det_score"],
                "helmet_no_helmet_score": e["helmet_no_helmet_score"],
                "plate_raw_ocr": e["plate_raw_ocr"],
                "plate_normalized": e["plate_normalized"],
                "plate_format": e["plate_format"],
                "plate_det_score": e["plate_det_score"],
                "plate_ocr_score": e["plate_ocr_score"],
                "rider_predictions": e["rider_predictions"],
            }
            for e in analysis["events"]
        ],
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    logger.info("Single video analysis complete", extra={"event": "cli_done"})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Surveillance Routière Mali — Worker Vision ONNX")
    parser.add_argument("--video", type=str, help="Run standalone analysis on one video file")
    parser.add_argument("--models-dir", type=str, default=None, help="Override ONNX models directory")
    parser.add_argument("--run-benchmark", action="store_true", help="Run evaluation benchmark")
    args = parser.parse_args()

    if args.run_benchmark:
        from eval.benchmark import run_benchmark

        run_benchmark()
    elif args.video:
        run_single_video(args.video, args.models_dir)
    else:
        run_daemon()
