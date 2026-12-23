from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import cv2
import numpy as np

from eval import train_cabin
from pipeline.cabin import CabinInfractionClassifier
from pipeline.processor import cabin_infractions

rng = np.random.default_rng(3)


def scene() -> np.ndarray:
    """A picture unlike the others."""
    patches = rng.integers(20, 150, (5, 7, 3), dtype=np.uint8)
    return cv2.resize(patches, (300, 200), interpolation=cv2.INTER_CUBIC)


def record(no_belt: list[float], readable: list[float] | None = None):
    samples = [
        {"quality": 1.0, "cabin_visible_score": r, "no_seatbelt_score": s, "phone_driving_score": 0.0, "cell_phone_det_score": 0.0}
        for s, r in zip(no_belt, readable or [1.0] * len(no_belt))
    ]
    return {"samples": samples, "best_frame_bgr": np.zeros((4, 4, 3)), "best_bbox": (0, 0, 1, 1), "class_name": "car"}


class DecisionTest(unittest.TestCase):
    def decide(self, *args):
        limits = SimpleNamespace(seatbelt_threshold=0.8, phone_threshold=2.0)
        return [code for code, *_ in cabin_infractions(record(*args), limits, True, True)[0]]

    def test_several_sharp_pictures_must_agree(self):
        self.assertEqual(self.decide([0.9, 0.9, 0.9]), ["NO_SEATBELT"])
        self.assertEqual(self.decide([0.99, 0.99]), [])
        self.assertEqual(self.decide([0.99, 0.99, 0.79, 0.79]), [])
        self.assertEqual(self.decide([0.9, 0.9, 0.9], [1.0, 1.0, 0.0]), [])

    def test_nothing_is_checked_without_a_proven_model(self):
        with tempfile.TemporaryDirectory() as folder:
            classifier = CabinInfractionClassifier("/none.onnx", str(Path(folder) / "cabin_head.npz"))
        self.assertFalse(classifier.available)
        self.assertGreater(min(classifier.seatbelt_threshold, classifier.phone_threshold), 1.0)


def embeddings(y: np.ndarray, signal: float) -> np.ndarray:
    """Vectors shaped like the model's: a large common part, noise, and a small part that answers."""
    x = rng.normal(0, 0.03, (len(y), 60))
    x[:, 0] += 1.0
    x[:, 1] += np.where(y, signal, -signal)
    return x / np.linalg.norm(x, axis=1, keepdims=True)


def examine(x, y, cameras=None, other=None, share=0.3):
    n = len(y)
    cameras = np.arange(n) % 5 if cameras is None else cameras
    other = np.arange(n) % 4 == 0 if other is None else other
    return train_cabin.train_task(x, y, other, np.arange(n), cameras, share, 0.95)


class LearningTest(unittest.TestCase):
    def test_a_visible_difference_is_learnt_and_passes(self):
        y = rng.random(700) < 0.4
        result, model = examine(embeddings(y, 0.2), y)
        self.assertTrue(result["enabled"], result)
        self.assertGreater(result["recall"], 0.8)
        fresh = rng.random(500) < 0.4
        self.assertGreater(((train_cabin.scores(embeddings(fresh, 0.2), model) >= 0.5) == fresh).mean(), 0.9)

    def test_pictures_that_show_nothing_never_pass(self):
        for _ in range(3):
            y = rng.random(500) < 0.5
            result, _ = examine(embeddings(y, 0.0), y)
            self.assertFalse(result["enabled"], result)

    def test_recognising_the_camera_is_not_recognising_the_belt(self):
        """Belts are worn in front of some cameras and not others: the camera alone gives good answers."""
        cameras = np.arange(900) % 6
        y = rng.random(900) < np.where(cameras % 2 == 0, 0.92, 0.08)
        x = embeddings(y, 0.0)
        x[np.arange(900), 10 + cameras] += 0.5
        x[:, 20] += np.where(cameras % 2 == 0, 0.5, 0.0)  # what cameras of one kind have in common
        result, model = examine(x, y, cameras)
        self.assertFalse(result["enabled"], result)
        self.assertIsNone(model)

    def test_the_other_infraction_must_not_be_taken_for_this_one(self):
        """Learnt from "no belt" pictures that nearly all show a phone."""
        phone = rng.random(900) < 0.4
        y = np.where(rng.random(900) < 0.93, phone, ~phone)
        result, _ = examine(embeddings(phone, 0.2), y, other=phone)
        self.assertFalse(result["enabled"], result)
        y = rng.random(700) < 0.4
        result, _ = examine(embeddings(y, 0.2), y, other=np.zeros(700, bool))
        self.assertIn("pas assez de photos", result["reason"])

    def test_a_rare_infraction_needs_far_fewer_false_alerts(self):
        y = np.arange(1000) % 2 == 0
        s = np.where(y | (np.arange(1000) % 50 == 1), 0.9, 0.1)  # 4 % of the others are accused
        cameras = np.arange(1000) // 200
        common, rare = (train_cabin.measure(y, s, 0.5, cameras, share)["precision"] for share in (0.5, 0.03))
        self.assertGreater(common, 0.95)
        self.assertLess(rare, 0.5)

    def test_one_camera_or_too_few_examples_prove_nothing(self):
        y = np.arange(400) % 2 == 0
        self.assertIn("caméras", examine(embeddings(y, 0.2), y, np.zeros(400))[0]["reason"])
        y = np.arange(200) < 10
        self.assertIn("pas assez d'exemples", examine(embeddings(y, 0.2), y)[0]["reason"])

    def test_copies_of_a_photo_stay_together(self):
        photos = [scene() for _ in range(6)]
        photos[4] = cv2.convertScaleAbs(photos[1], alpha=1.3, beta=10)  # the same one, brighter
        x = np.array([train_cabin.thumbnail(photo) for photo in photos])
        groups = train_cabin.group_photos(["a", "b", "a", "c", "d", "e"], x)
        self.assertEqual(groups[0], groups[2])
        self.assertEqual(groups[1], groups[4])
        self.assertEqual(len(set(groups)), 4)


class FakeDetector:
    def __init__(self, *_args, **_kwargs): ...

    def detect(self, image):
        return []

    def detect_classes(self, *_args, **_kwargs):
        return []


class DatasetTest(unittest.TestCase):
    """From annotated photos on disk to the model the worker loads (the image model is faked)."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.data = self.root / "photos"
        for part in ("train", "valid"):
            for kind in ("images", "labels"):
                (self.data / part / kind).mkdir(parents=True)
        (self.data / "data.yaml").write_text("names: [mobile, seatbelt, windshield]\nnc: 3\n")
        for i in range(400):
            belt, phone = i % 2 == 0, i % 3 == 0
            image = scene()
            rows = ["2 0.5 0.4 0.7 0.4"]
            if belt:
                cv2.line(image, (165, 50), (190, 110), (255, 255, 255), 12)
                rows.append("1 0.48 0.4 0.2 0.3")
            if phone:
                cv2.rectangle(image, (205, 60), (230, 95), (0, 0, 255), -1)
                rows.append("0 0.68 0.32 0.68 0.45 0.72 0.45 0.72 0.32")  # as a polygon
            rows.append("1 0.05 0.95 0.05 0.05")  # a belt outside the windshield does not count
            name = f"{'abcde'[i % 5]}{i}_jpg.rf.{i}abc"  # five cameras
            part = "train" if i % 4 else "valid"
            cv2.imwrite(str(self.data / part / "images" / f"{name}.jpg"), image)
            (self.data / part / "labels" / f"{name}.txt").write_text("\n".join(rows))

    @staticmethod
    def fake_encode(crop):
        small = cv2.resize(crop, (16, 16), interpolation=cv2.INTER_AREA).astype(np.float32).reshape(-1) / 255
        return small / np.linalg.norm(small)

    def test_labels_are_read(self):
        present, samples = train_cabin.read_dataset(self.data, FakeDetector())
        found = list(samples)
        self.assertEqual(present, {"windshield": True, "belt": True, "phone": True, "person": False})
        self.assertEqual((len(found), sum(s.belt for s in found), sum(s.phone for s in found)), (400, 200, 134))

    def test_people_can_be_marked_instead_of_windshields(self):
        folder = self.root / "people"
        for kind in ("images", "labels"):
            (folder / kind).mkdir(parents=True)
        (folder / "data.yaml").write_text("names: [person, seatbelt]\nnc: 2\n")
        image = scene()
        for copy in range(4):
            cv2.imwrite(str(folder / "images" / f"a.rf.{copy}.jpg"), image)
            # On the left without a belt, on the right with one.
            rows = "0 0.35 0.3 0.1 0.2\n0 0.65 0.3 0.1 0.2\n1 0.65 0.3 0.05 0.1"
            (folder / "labels" / f"a.rf.{copy}.txt").write_text(rows)
        detector = SimpleNamespace(detect=lambda _: [SimpleNamespace(class_name="car", bbox=(0, 0, 300, 200))])
        present, samples = train_cabin.read_dataset(folder, detector)
        found = list(samples)
        self.assertFalse(present["phone"])
        self.assertEqual([s.belt for s in found], [False, True] * train_cabin.COPIES)
        whole = image[10:130, 24:276]
        np.testing.assert_allclose(found[1].crop[:, -5:], whole[:, -5:], atol=12)  # JPEG alters them a little
        np.testing.assert_allclose(found[0].crop[:, -5:], whole[:, :5][:, ::-1], atol=12)  # mirrored, as if driving

    def test_from_photos_to_a_working_model(self):
        models = self.root / "models"
        models.mkdir()
        encoder = SimpleNamespace(available=True, encode_image=self.fake_encode)
        with (
            mock.patch.object(train_cabin, "YoloxDetector", FakeDetector),
            mock.patch.object(train_cabin, "CabinInfractionClassifier", return_value=encoder),
        ):
            train_cabin.train([self.data], models, self.root / "eval_reports" / "cabin.json", 0.95)
        report = json.loads((self.root / "eval_reports" / "cabin.json").read_text(encoding="utf-8"))
        self.assertTrue(report["tasks"]["NO_SEATBELT"]["enabled"], report)
        self.assertTrue(report["tasks"]["PHONE_DRIVING"]["enabled"], report)

        classifier = CabinInfractionClassifier("/none.onnx", str(models / "cabin_head.npz"))
        classifier.available = True  # Only the image model is missing here.
        classifier.encode_image = self.fake_encode

        def look(belt: bool):
            image = scene()
            if belt:
                cv2.line(image, (165, 50), (190, 110), (255, 255, 255), 12)
            box = train_cabin.vehicle_around((45, 40, 255, 120), [])
            return classifier.analyze_cabin(image, box)

        without = [look(False).no_seatbelt_score >= classifier.seatbelt_threshold for _ in range(40)]
        wearing = [look(True).no_seatbelt_score >= classifier.seatbelt_threshold for _ in range(40)]
        self.assertGreater(sum(without), 25)
        self.assertLessEqual(sum(wearing), 3)
        # Something that does not look like the photos learnt from is not judged.
        strange = classifier.analyze_cabin(np.eye(200, 300, dtype=np.uint8)[..., None].repeat(3, 2) * 255, (0, 0, 300, 200))
        self.assertEqual((strange.cabin_visible_score, strange.no_seatbelt_score), (0.0, 0.0))


if __name__ == "__main__":
    unittest.main()
