from __future__ import annotations

import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

from pipeline import calibration
from pipeline.detector import Detection
from pipeline.red_light import RedLightAnalyzer, classify_traffic_light_crop

WIDTH, HEIGHT = 640, 480


def light(state: str) -> np.ndarray:
    image = np.full((90, 36, 3), 20, dtype=np.uint8)
    lamps = {"RED": (15, (0, 0, 255)), "AMBER": (45, (0, 190, 255)), "GREEN": (75, (60, 230, 90))}
    if state in lamps:
        y, colour = lamps[state]
        cv2.circle(image, (18, y), 12, colour, -1)
    return image


def paths(*tracks):
    """Tracks as (x0, y0, dx, dy, frames, first frame)."""
    return {
        i: [(first + n, x + dx * n, y + dy * n, 60.0) for n in range(count)]
        for i, (x, y, dx, dy, count, first) in enumerate(tracks)
    }


class CrossingTest(unittest.TestCase):
    ZONES = {"traffic_light_box": [0, 0, 0.1, 0.3], "stop_line": [[0.1, 0.5], [0.9, 0.5]]}

    def cross(self, direction: str, bottoms: list[float], state: str = "RED"):
        analyzer = RedLightAnalyzer({**self.ZONES, "crossing_direction": direction})
        analyzer.current_state, analyzer.current_red_score = state, 0.9 if state == "RED" else 0.0
        events = [analyzer.check_track_crossing(1, (300, y - 60, 380, y), (HEIGHT, WIDTH)) for y in bottoms]
        return sum(event is not None for event in events), analyzer

    def test_a_vehicle_waiting_on_the_line_is_not_reported(self):
        trembling = [239, 242, 238, 243, 239, 244, 240, 243] * 3
        found, analyzer = self.cross("ANY", trembling)
        self.assertEqual((found, analyzer.crossed_count), (0, 0))

    def test_a_waiting_vehicle_hidden_by_another_one_is_not_reported(self):
        # Measured on a motorcycle stopped at the line while another one passes in front of it.
        boxes = [(282, 387)] * 5 + [(277, 371), (281, 363), (267, 344), (268, 330), (275, 318), (282, 387), (282, 387)]
        analyzer = RedLightAnalyzer({"stop_line": [[0.08, 0.49], [0.6, 0.49]]})
        analyzer.current_state, analyzer.current_red_score = "RED", 0.9
        events = [analyzer.check_track_crossing(7, (355, top, 448, bottom), (720, 1280)) for top, bottom in boxes]
        self.assertEqual((events, analyzer.crossed_count), ([None] * len(boxes), 0))

    def test_a_vehicle_driving_away_is_reported_although_it_gets_smaller(self):
        # Measured on a motorcycle that runs the light, seen from behind.
        boxes = [
            (234, 311, 354, 458), (221, 297, 333, 432), (212, 288, 315, 412), (203, 278, 301, 396),
            (196, 272, 284, 378), (191, 267, 273, 366), (182, 262, 262, 353), (179, 256, 252, 341),
            (176, 259, 245, 332), (172, 246, 235, 322), (168, 237, 230, 315), (163, 239, 223, 309),
        ]
        analyzer = RedLightAnalyzer({"stop_line": [[0.08, 0.485], [0.53, 0.5]], "crossing_direction": "BACKWARD"})
        analyzer.current_state, analyzer.current_red_score = "RED", 0.9
        events = [analyzer.check_track_crossing(9, box, (720, 1280)) for box in boxes]
        self.assertEqual(sum(event is not None for event in events), 1)

    def test_a_vehicle_that_goes_through_is_reported_once(self):
        self.assertEqual(self.cross("ANY", [220, 236, 242, 246, 252, 270, 300])[0], 1)

    def test_the_light_when_the_line_is_reached_decides(self):
        analyzer = RedLightAnalyzer(self.ZONES)
        analyzer.current_state, analyzer.current_red_score = "GREEN", 0.0
        for y in (236, 242):
            self.assertIsNone(analyzer.check_track_crossing(1, (300, y - 60, 380, y), (HEIGHT, WIDTH)))
        analyzer.current_state, analyzer.current_red_score = "RED", 0.9
        self.assertIsNone(analyzer.check_track_crossing(1, (300, 210, 380, 270), (HEIGHT, WIDTH)))
        self.assertEqual(analyzer.crossed_count, 1)

    def test_direction_follows_the_side_of_the_line(self):
        down, up = [200, 230, 260, 290], [290, 260, 230, 200]
        # The line goes left to right: its FORWARD side is the bottom of the picture.
        self.assertEqual([self.cross("FORWARD", way)[0] for way in (down, up)], [1, 0])
        self.assertEqual([self.cross("BACKWARD", way)[0] for way in (down, up)], [0, 1])

    def test_a_vehicle_seen_exactly_on_the_line_is_reported(self):
        for direction, way in (("BACKWARD", [280, 260, 240, 220, 200]), ("FORWARD", [200, 220, 240, 260, 280])):
            for chosen in (direction, "ANY"):
                self.assertEqual(self.cross(chosen, way)[0], 1, (chosen, way))

    def test_direction_works_on_a_vertical_line(self):
        for direction, expected in (("FORWARD", 0), ("BACKWARD", 1)):
            analyzer = RedLightAnalyzer({"stop_line": [[0.5, 0.1], [0.5, 0.9]], "crossing_direction": direction})
            analyzer.current_state, analyzer.current_red_score = "RED", 0.9
            events = [
                analyzer.check_track_crossing(1, (x - 40, 200, x + 40, 260), (HEIGHT, WIDTH)) for x in (280, 310, 340, 370)
            ]
            self.assertEqual(sum(e is not None for e in events), expected)

    def test_horizontal_light(self):
        for state in ("RED", "AMBER", "GREEN"):
            turned = cv2.rotate(light(state), cv2.ROTATE_90_COUNTERCLOCKWISE)
            self.assertEqual(classify_traffic_light_crop(turned)[0], state)


class ProposalTest(unittest.TestCase):
    def test_line_goes_in_front_of_the_vehicles_stopped_at_red(self):
        moving = [(x, 460, 0, -10, 30, 0) for x in (200, 300, 400)]
        tracks = paths(*moving)
        for x, y in ((200, 300), (300, 304), (400, 370)):  # They arrive, then wait.
            arriving = [(n, x, y + 10 * (10 - n), 60.0) for n in range(10)]
            tracks[len(tracks)] = arriving + [(n, x, y, 60.0) for n in range(10, 30)]
        tracks[len(tracks)] = [(n, 300, 120, 60.0) for n in range(30)]  # Parked further away.
        found = calibration.propose_line(tracks, set(range(10, 30)), WIDTH, HEIGHT)
        (ax, ay), (bx, by) = found["stop_line"]
        self.assertEqual(found["basis"], "stopped")
        self.assertTrue(ax * WIDTH < 200 and bx * WIDTH > 400)
        for y in (ay, by):  # Just past the first vehicles, which drive up the picture.
            self.assertTrue(270 < y * HEIGHT < 298, y * HEIGHT)
        self.assertEqual(found["crossing_direction"], "BACKWARD")

        analyzer = RedLightAnalyzer(found)
        analyzer.current_state, analyzer.current_red_score = "RED", 0.9
        crossed = [
            analyzer.check_track_crossing(1, (270, y - 60, 330, y), (HEIGHT, WIDTH)) for y in range(340, 200, -10)
        ]
        self.assertEqual(sum(event is not None for event in crossed), 1)

    def test_vehicles_driving_away_win_over_the_opposite_lane(self):
        tracks = [(150, 100, 0, 12, 25, 0)] * 4 + [(400, 440, 0, -12, 25, 0), (460, 440, 0, -12, 25, 0)]
        found = calibration.propose_line(paths(*tracks), set(), WIDTH, HEIGHT)
        self.assertEqual((found["basis"], found["crossing_direction"]), ("traffic", "BACKWARD"))
        self.assertGreater(found["stop_line"][0][0] * WIDTH, 300)

    def test_no_line_without_traffic(self):
        self.assertIsNone(calibration.propose_line({}, set(), WIDTH, HEIGHT))
        self.assertIsNone(calibration.propose_line(paths((300, 300, 0, 0, 30, 0)), set(), WIDTH, HEIGHT))

    def test_only_lights_that_stay_in_place_are_kept(self):
        fixed = [Detection((100 + i % 2, 50, 120, 90), 0.6, 9, "traffic_light") for i in range(10)]
        passing = [Detection((30 * i, 200, 30 * i + 20, 240), 0.9, 9, "traffic_light") for i in range(10)]
        found = calibration.find_lights([[a, b] for a, b in zip(fixed, passing)])
        self.assertEqual(len(found), 1)
        self.assertAlmostEqual(found[0]["box"][1], 50)


class FakeDetector:
    """Finds the drawn light and the white rectangles that stand for cars."""

    def detect(self, frame):
        found = [Detection((560, 20, 596, 110), 0.7, 9, "traffic_light")]
        mask = cv2.inRange(frame, (245, 245, 245), (255, 255, 255))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            x, y, w, h = cv2.boundingRect(contour)
            if w > 30:
                found.append(Detection((x, y, x + w, y + h), 0.9, 2, "car"))
        return found

    def detect_classes(self, _frame, _ids, score_thr=0.2):
        return []


def write_video(path: Path) -> None:
    """Green, then red: two cars stop at y=300, a third one drives through."""
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10, (WIDTH, HEIGHT))
    rng = np.random.default_rng(1)
    road = cv2.GaussianBlur(rng.integers(40, 140, (HEIGHT, WIDTH, 3), dtype=np.uint8), (9, 9), 0)
    for i in range(160):
        frame = road.copy()
        frame[20:110, 560:596] = light("GREEN" if i < 50 else "RED")
        for bottom, x in (
            (470 - 7 * i, 180),
            (max(300, 470 - 4 * (i - 20)) if i >= 20 else None, 100),
            (max(304, 470 - 4 * (i - 25)) if i >= 25 else None, 300),
            (470 - 6 * (i - 100) if i >= 100 else None, 200),
        ):
            if bottom is not None and bottom > 80:
                cv2.rectangle(frame, (x, bottom - 60), (x + 70, bottom), (255, 255, 255), -1)
        out.write(frame)
    out.release()


class RunnerTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data_dir = Path(folder.name)
        self.video = self.data_dir / "a.mp4"
        write_video(self.video)
        self.runner = calibration.CalibrationRunner(FakeDetector(), threading.Lock(), "http://api", "t")
        self.runner.data_dir = self.data_dir

    def ask(self, **request):
        request = {"id": "c", "mode": "SUGGEST", "source": str(self.video), "camera_code": "CAM", **request}
        answer = mock.Mock(json=lambda: {"calibration": request})
        with mock.patch("requests.post", return_value=answer), mock.patch("requests.patch") as patch:
            self.assertTrue(self.runner.run_once())
        return patch.call_args.kwargs["json"]

    def test_proposed_zones_pass_the_test(self):
        found = self.ask()["result"]
        self.assertFalse(found["camera_moves"])
        self.assertEqual(found["line"]["basis"], "stopped")
        self.assertEqual(len(found["lights"]), 1)
        self.assertGreater(found["lights"][0]["states"]["RED"], 20)
        self.assertTrue((self.data_dir / "live" / "CAM.calibration.jpg").stat().st_size > 1000)

        zones = {"traffic_light_box": found["lights"][0]["box"], **found["line"]}
        tried = self.ask(mode="TEST", roi_config=zones)["result"]
        self.assertEqual((tried["crossed"], tried["crossed_on_red"]), (2, 1))
        self.assertRegex(tried["timeline"], "^G+R+$")

    def test_a_wrong_way_line_counts_both_directions(self):
        line = self.ask()["result"]["line"]
        opposite = {"FORWARD": "BACKWARD", "BACKWARD": "FORWARD"}[line["crossing_direction"]]
        counts = []
        for allowed in (line["crossing_direction"], opposite):
            zones = {"wrong_way_line": line["stop_line"], "allowed_direction": allowed}
            tried = self.ask(mode="TEST", roi_config=zones)["result"]
            counts.append((tried["right_way"], tried["wrong_way"]))
        self.assertEqual(counts, [(2, 0), (0, 2)])

    def test_unreadable_source_gives_a_clear_message(self):
        self.assertEqual(self.ask(source="/none.mp4"), {"error": "Vidéo illisible."})
        self.assertIn("introuvable", self.ask(source="loop://none.mp4")["error"])

    def test_request_waits_while_a_video_uses_the_models(self):
        with self.runner.lock, mock.patch.object(self.runner, "lock") as lock, mock.patch("requests.post") as post:
            lock.acquire.return_value = False
            self.assertFalse(self.runner.run_once())
        post.assert_not_called()

    def test_moving_camera(self):
        rng = np.random.default_rng(2)
        wide = cv2.GaussianBlur(rng.integers(0, 255, (HEIGHT, WIDTH + 100, 3), dtype=np.uint8), (31, 31), 0)
        still, turned = (calibration._encode_jpeg(wide[:, x : x + WIDTH], 90) for x in (0, 40))
        self.assertTrue(calibration.camera_moves([still, turned]))
        self.assertFalse(calibration.camera_moves([still, still]))


if __name__ == "__main__":
    unittest.main()
