"""Live analysis without models or network: python -m unittest discover -s tests -t ."""

from __future__ import annotations

import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import cv2
import numpy as np

from pipeline.cabin import CabinResult
from pipeline.detector import Detection
from pipeline.helmet import HelmetResult
from pipeline.live_stream import CameraStreamRunner, LiveStreamManager
from pipeline.plate import PlateResult

HEIGHT, WIDTH = 480, 640
ROI = {
    "traffic_light_box": [0.90, 0.05, 0.97, 0.30],
    "stop_line": [[0.0, 0.5], [1.0, 0.5]],
    "crossing_direction": "ANY",
}


def make_frame(light: str) -> np.ndarray:
    frame = np.full((HEIGHT, WIDTH, 3), 90, dtype=np.uint8)
    x1, y1, x2, y2 = 576, 24, 620, 144
    cv2.rectangle(frame, (x1, y1), (x2, y2), (20, 20, 20), -1)
    center = {"RED": (598, 44), "GREEN": (598, 124)}[light]
    cv2.circle(frame, center, 16, {"RED": (0, 0, 255), "GREEN": (0, 255, 0)}[light], -1)
    return frame


def vehicle(x: float, bottom: float, name: str = "car") -> Detection:
    class_id = {"car": 2, "motorcycle": 3}[name]
    return Detection(bbox=(x, bottom - 100, x + 140, bottom), score=0.9, class_id=class_id, class_name=name)


class FakeCabin:
    available = True
    seatbelt_threshold = 0.62
    phone_threshold = 0.62

    def __init__(self) -> None:
        self.calls: list[float] = []

    def analyze_cabin(self, frame, bbox, **_kwargs):
        self.calls.append(bbox[0])
        x1, y1, x2, y2 = [int(v) for v in bbox]
        return CabinResult(1.0, 0.8, 0.1, 0.0, (x1, y1, x2, y2), frame[y1:y2, x1:x2])


class FakeHelmet:
    def classify_motorcycle(self, frame, bbox, _persons):
        x1, y1, x2, y2 = [int(v) for v in bbox]
        breakdown = {"D": {"no_helmet": 0.9, "helmet": 0.1, "absent": 0.0, "predicted": "no_helmet"}}
        return HelmetResult(0.9, 0.1, True, breakdown, (x1, y1, x2, y2), frame[y1:y2, x1:x2])


class FakeUploader:
    def __init__(self) -> None:
        self.kinds: list[str] = []

    def ensure_bucket(self) -> None: ...

    def upload_bytes(self, data, object_key, content_type, kind):
        assert data
        self.kinds.append(kind)
        return {"kind": kind, "object_key": object_key}

    def upload_file(self, path, object_key, content_type, kind):
        return self.upload_bytes(Path(path).read_bytes(), object_key, content_type, kind)


class LiveStreamTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dets: list[Detection] = []
        self.cabin = FakeCabin()
        self.uploader = FakeUploader()
        self.pipeline = SimpleNamespace(
            det_conf=0.35,
            helmet_thr=0.55,
            detector=SimpleNamespace(detect=lambda _frame: list(self.dets)),
            helmet_clf=FakeHelmet(),
            cabin_clf=self.cabin,
            plate_reader=SimpleNamespace(
                read_plate=lambda _frame, _bbox: PlateResult("AB 412 CD", "AB412CD", "MALI_NEW", 0.8, 0.9, None, None)
            ),
            model_versions={},
        )

    def runner(self, infractions: list[str], roi: dict | None = None) -> CameraStreamRunner:
        runner = CameraStreamRunner(
            cam_config={
                "id": 1,
                "code": "CAM-T",
                "stream_url": "loop://test.mp4",
                "infraction_types": infractions,
                "roi_config": ROI if roi is None else roi,
            },
            pipeline=self.pipeline,
            uploader=self.uploader,
            api_base="http://api/api",
            worker_token="t",
            inference_lock=threading.Lock(),
            data_dir=Path(tempfile.gettempdir()),
        )
        self.sent = []
        runner._send_event = self.sent.append
        return runner

    def step(self, runner: CameraStreamRunner, light: str, dets: list[Detection]) -> None:
        self.dets = dets
        frame = make_frame(light)
        runner._apply_settings()
        runner.frame_idx += 1
        runner._feed_clips(runner.ring.push(frame))
        runner._analyse(frame)

    def drive_through(self, runner, light: str, x: float = 100) -> None:
        for bottom in range(180, 320, 20):
            self.step(runner, light, [vehicle(x, bottom)])

    def test_each_vehicle_crossing_on_red_gives_one_event_with_a_full_clip(self):
        runner = self.runner(["RED_LIGHT"])
        self.drive_through(runner, "RED", x=60)
        self.drive_through(runner, "RED", x=320)
        for _ in range(runner.ring.max_post_frames):
            self.step(runner, "RED", [])
        self.assertEqual([e.category for e in self.sent], ["RED_LIGHT", "RED_LIGHT"])
        self.assertEqual(len({e.track_id for e in self.sent}), 2)
        for event in self.sent:
            self.assertEqual(len(event.clip_frames) - event.pre_frames, runner.ring.max_post_frames)
            self.assertTrue(event.predictions["stop_line_crossed"])
            self.assertGreaterEqual(event.score, 0.55)

    def test_motorcycles_are_checked_at_the_red_light_too(self):
        for name in ("motorcycle", "car"):
            runner = self.runner(["RED_LIGHT"])
            for bottom in range(180, 320, 20):
                self.step(runner, "RED", [vehicle(100, bottom, name)])
            self.assertEqual([e.predictions["vehicle_class"] for e in runner._events], [name])

    def test_wrong_way_is_reported_whatever_the_light(self):
        roi = {"wrong_way_line": ROI["stop_line"], "allowed_direction": "BACKWARD"}
        runner = self.runner(["WRONG_WAY"], roi)
        self.drive_through(runner, "GREEN")
        self.assertEqual([e.category for e in runner._events], ["WRONG_WAY"])
        self.assertEqual(runner._events[0].score, 0.9)
        runner = self.runner(["WRONG_WAY"], {**roi, "allowed_direction": "FORWARD"})
        self.drive_through(runner, "GREEN")
        self.assertEqual(runner._events, [])

    def test_a_slow_computer_does_not_lose_the_vehicles_of_a_looped_video(self):
        runner = self.runner(["RED_LIGHT", "NO_HELMET_MOTO"])
        for bottom in range(180, 320, 20):
            runner._last_analysis -= 60
            self.step(runner, "RED", [vehicle(100, bottom, "motorcycle")])
        self.assertEqual(sorted(e.category for e in runner._events), ["NO_HELMET_MOTO", "RED_LIGHT"])

    def test_a_looped_video_waits_for_the_ai_and_a_camera_does_not(self):
        with tempfile.TemporaryDirectory() as folder:
            for is_loop in (True, False):
                runner = self.runner(["RED_LIGHT"])
                runner.is_loop, runner.live_dir = is_loop, Path(folder)
                runner._report_status = lambda *_args, **_kwargs: None
                runner.inference_lock.acquire()
                threading.Timer(1.2, runner.inference_lock.release).start()
                self.assertEqual(runner._wait_for_ai(make_frame("RED"), 1.0), is_loop)

    def test_a_looped_video_gives_its_dossiers_only_once(self):
        runner = self.runner(["RED_LIGHT", "NO_HELMET_MOTO"])
        self.drive_through(runner, "RED", x=60)
        self.drive_through(runner, "RED", x=320)
        for _ in range(3):
            runner._next_pass()
            self.drive_through(runner, "RED", x=60)
        self.assertEqual([e.category for e in self.sent], ["RED_LIGHT", "RED_LIGHT"])

        # Something missed during the first pass is still reported, once.
        for _ in range(3):
            runner._next_pass()
            for _ in range(4):
                self.step(runner, "GREEN", [vehicle(100, 300, "motorcycle")])
        runner._next_pass()
        self.assertEqual([e.category for e in self.sent], ["RED_LIGHT", "RED_LIGHT", "NO_HELMET_MOTO"])

        # New settings are tried from the start.
        runner.update_config({"infraction_types": ["RED_LIGHT"], "roi_config": ROI})
        self.drive_through(runner, "RED")
        self.assertEqual(len(runner._events), 1)

    def test_green_light_or_missing_line_gives_nothing(self):
        for light, roi in (("GREEN", ROI), ("RED", {"traffic_light_box": ROI["traffic_light_box"]})):
            runner = self.runner(["RED_LIGHT"], roi)
            self.drive_through(runner, light)
            runner._flush_events()
            self.assertEqual(self.sent, [])

    def test_a_camera_whose_infractions_are_all_turned_off_reports_nothing(self):
        self.assertEqual(self.runner([], ROI).infraction_types, frozenset())

    def test_positions_are_forgotten_after_a_pause(self):
        runner = self.runner(["RED_LIGHT"])
        runner.is_loop = False  # a real camera: the street went on without the AI
        for _ in range(3):
            self.step(runner, "RED", [vehicle(100, 220)])
        runner._last_analysis -= 60  # a batch video took the models for a minute
        for bottom in (260, 262, 264):  # another vehicle, already past the line
            self.step(runner, "RED", [vehicle(100, bottom)])
        runner._flush_events()
        self.assertEqual(self.sent, [])

    def test_new_zones_and_infractions_apply_without_a_restart(self):
        runner = self.runner(["NO_HELMET_MOTO"], {})
        self.drive_through(runner, "RED")
        self.assertEqual(runner._events, [])
        runner.update_config({"infraction_types": ["RED_LIGHT"], "roi_config": ROI})
        self.drive_through(runner, "RED")
        self.assertEqual([e.category for e in runner._events], ["RED_LIGHT"])

    def test_manager_updates_the_running_stream(self):
        manager = LiveStreamManager(self.pipeline, self.uploader, "http://api/api", "t", threading.Lock(), 0.01)
        camera = {"id": 1, "code": "CAM-T", "stream_url": "loop://a.mp4", "infraction_types": ["RED_LIGHT"], "roi_config": {}}
        answers = [camera, {**camera, "roi_config": ROI}]

        def get(*_args, **_kwargs):
            current = answers.pop(0) if len(answers) > 1 else answers[0]
            return SimpleNamespace(status_code=200, json=lambda: {"cameras": [current]})

        with (
            mock.patch("pipeline.live_stream.requests.get", get),
            mock.patch.object(CameraStreamRunner, "start") as start,
        ):
            manager.start()
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                runner = manager._runners.get(1)
                if runner and runner._settings[1] == ROI:
                    break
                time.sleep(0.01)
            manager.stop()
        self.assertEqual(runner._settings[1], ROI)
        start.assert_called_once()

    def test_seat_belt_is_reported_once_and_vehicles_take_turns(self):
        runner = self.runner(["NO_SEATBELT", "PHONE_DRIVING"])
        for _ in range(6):
            self.step(runner, "GREEN", [vehicle(40, 300), vehicle(340, 300)])
        self.assertEqual(len(self.cabin.calls), 6)  # one vehicle per frame
        self.assertEqual({round(x) for x in self.cabin.calls}, {40, 340})
        self.assertEqual([e.category for e in runner._events], ["NO_SEATBELT"])  # the other waits for the cooldown
        runner._last_emit.clear()
        self.step(runner, "GREEN", [vehicle(40, 300), vehicle(340, 300)])
        self.step(runner, "GREEN", [vehicle(40, 300), vehicle(340, 300)])
        self.assertEqual(len({e.track_id for e in runner._events}), 2)

    def test_the_times_of_a_clip_filmed_very_slowly_match_the_clip(self):
        runner = self.runner(["RED_LIGHT"])
        for filmed, encoded in ((0.4, 1.0), (4.0, 4.0)):
            runner.cadence = filmed
            with mock.patch("pipeline.live_stream.threading.Thread") as thread:
                CameraStreamRunner._send_event(runner, SimpleNamespace())
            self.assertEqual(thread.call_args.kwargs["args"][1], encoded)

    def test_helmet_dossier_payload(self):
        runner = self.runner(["NO_HELMET_MOTO"])
        for _ in range(3):
            self.step(runner, "GREEN", [vehicle(100, 300, "motorcycle")])
        self.assertEqual(len(runner._events), 1)
        for _ in range(runner.ring.max_post_frames):
            self.step(runner, "GREEN", [vehicle(100, 300, "motorcycle")])
        self.assertEqual(len(self.sent), 1)
        with mock.patch("pipeline.live_stream.requests.post") as post:
            runner._emit_live_dossier(self.sent[0], cadence=4.0)
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["category"], "NO_HELMET_MOTO")
        self.assertEqual(payload["plate_normalized"], "AB412CD")
        self.assertEqual(payload["clip_post_seconds"], 2.5)
        self.assertEqual(
            sorted(self.uploader.kinds), ["CLIP_MP4", "RIDER_CROP", "SNAPSHOT_ANNOTATED", "SNAPSHOT_RAW"]
        )


if __name__ == "__main__":
    unittest.main()
