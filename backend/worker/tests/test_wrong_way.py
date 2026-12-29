"""Wrong-way detection: python -m unittest discover -s tests -t ."""

from __future__ import annotations

import unittest

import numpy as np

from pipeline.wrong_way import WrongWayAnalyzer

WIDTH, HEIGHT = 640, 480
LINE = [[0.1, 0.5], [0.9, 0.5]]
# The line goes left to right: its FORWARD side is the bottom of the picture.
DOWN, UP = list(range(180, 320, 20)), list(range(300, 160, -20))


def drive(analyzer: WrongWayAnalyzer, bottoms: list[float], track_id: int = 1, x: float = 300) -> int:
    return sum(analyzer.check(track_id, (x, y - 60, x + 80, y), (HEIGHT, WIDTH)) for y in bottoms)


class WrongWayTest(unittest.TestCase):
    def analyzer(self, allowed: str | None = "FORWARD", line=LINE) -> WrongWayAnalyzer:
        return WrongWayAnalyzer({"wrong_way_line": line, "allowed_direction": allowed})

    def test_only_the_forbidden_direction_is_reported_once(self):
        self.assertEqual(drive(self.analyzer("FORWARD"), UP), 1)
        self.assertEqual(drive(self.analyzer("FORWARD"), DOWN), 0)
        self.assertEqual(drive(self.analyzer("BACKWARD"), DOWN), 1)
        self.assertEqual(drive(self.analyzer("BACKWARD"), UP), 0)

    def test_works_on_a_vertical_line(self):
        for allowed, expected in (("FORWARD", 1), ("BACKWARD", 0)):
            analyzer = self.analyzer(allowed, [[0.5, 0.1], [0.5, 0.9]])
            found = sum(analyzer.check(1, (x - 40, 200, x + 40, 260), (HEIGHT, WIDTH)) for x in range(260, 420, 20))
            self.assertEqual(found, expected)

    def test_a_vehicle_that_does_not_reach_the_line_is_ignored(self):
        self.assertEqual(drive(self.analyzer(), [400, 380, 360, 340, 320, 300, 280]), 0)
        # Beside the line: another road of the same picture.
        self.assertEqual(drive(self.analyzer(line=[[0.6, 0.5], [0.9, 0.5]]), UP, x=100), 0)

    def test_a_waiting_vehicle_is_not_reported(self):
        self.assertEqual(drive(self.analyzer(), [241, 238, 242, 237, 243, 236, 240] * 5), 0)

    def test_a_track_that_jumps_to_the_vehicle_behind_is_not_reported(self):
        # Everybody drives down the picture; the number of the first vehicle goes to the second.
        self.assertEqual(drive(self.analyzer(), [230, 250, 270, 290, 310, 170, 185, 200, 215, 230, 250, 270]), 0)

    def test_a_short_manoeuvre_in_reverse_is_not_reported(self):
        self.assertEqual(drive(self.analyzer(), [230, 240, 250, 246, 240, 234, 230, 236, 246, 260, 280]), 0)

    def test_nothing_is_reported_without_the_line_or_the_allowed_direction(self):
        for config in (None, {}, {"wrong_way_line": LINE}, {"allowed_direction": "FORWARD"},
                       {"wrong_way_line": LINE, "allowed_direction": "ANY"}, {"stop_line": LINE}):
            analyzer = WrongWayAnalyzer(config)
            self.assertFalse(analyzer.is_configured)
            self.assertEqual(drive(analyzer, UP) + drive(analyzer, DOWN, 2), 0)

    def test_the_drawn_arrow_shows_the_allowed_direction(self):
        for allowed, below in (("FORWARD", True), ("BACKWARD", False)):
            canvas = np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)
            self.analyzer(allowed).draw_overlay(canvas)
            side = canvas[250:300, 300:340] if below else canvas[180:228, 300:340]
            other = canvas[180:220, 300:320] if below else canvas[250:300, 300:340]
            self.assertTrue(side.any())
            self.assertFalse(other.any())


if __name__ == "__main__":
    unittest.main()
