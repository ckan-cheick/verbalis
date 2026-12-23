from __future__ import annotations

import time
import unittest
from unittest import mock

from main import job_heartbeat
from pipeline.processor import upload_and_submit_job_results


def event(track_id: int, category: str) -> dict:
    keys = (
        "video_offset_seconds video_fps event_frame_index clip_pre_seconds clip_post_seconds vehicle_det_score "
        "helmet_no_helmet_score rider_predictions plate_raw_ocr plate_normalized plate_det_score plate_ocr_score "
        "model_metadata"
    )
    return {**dict.fromkeys(keys.split(), 0), "track_id": track_id, "category": category, "paths": {}}


class JobSubmissionTest(unittest.TestCase):
    def test_a_resumed_job_only_submits_what_is_missing(self):
        analysis = {
            "events": [event(1, "NO_HELMET_MOTO"), event(1, "RED_LIGHT"), event(2, "NO_HELMET_MOTO")],
            **dict.fromkeys(["fps", "total_frames", "vehicles_detected", "motorcycles_tracked"], 1),
        }
        job = {"id": "j", "attempt": 2, "existing_dossiers": [{"track_id": 1, "category": "NO_HELMET_MOTO"}]}
        with mock.patch("requests.post") as post, mock.patch("requests.patch") as patch:
            upload_and_submit_job_results(
                job=job, analysis=analysis, uploader=mock.Mock(), api_base_url="http://api", worker_token="t"
            )
        sent = [(c.kwargs["json"]["track_id"], c.kwargs["json"]["category"]) for c in post.call_args_list]
        self.assertEqual(sent, [(1, "RED_LIGHT"), (2, "NO_HELMET_MOTO")])
        final = patch.call_args.kwargs["json"]
        self.assertEqual((final["infractions_detected"], final["attempt"]), (3, 2))

    def test_heartbeat_survives_errors_and_stops_with_the_job(self):
        send = mock.Mock(side_effect=RuntimeError("API down"))
        with job_heartbeat(send, interval=0.01):
            time.sleep(0.2)
        beats = send.call_count
        self.assertGreater(beats, 1)
        time.sleep(0.05)
        self.assertEqual(send.call_count, beats)


if __name__ == "__main__":
    unittest.main()
