"""Teach the seat belt and phone detection from annotated roadside photos, then examine it.

    docker compose exec worker python -m eval.train_cabin /data/datasets/ceinture

Each folder is a "YOLO" export (data.yaml, images/, labels/) whose classes include the windshield or
the person, and the seat belt and/or the phone. An infraction is switched on only if it passes its
exam on cameras kept out of the learning: see `train_task`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, NamedTuple, Optional, Tuple

import cv2
import numpy as np
import yaml

from pipeline.cabin import CabinInfractionClassifier, driver_side, extract_cabin_crop, phone_detection_score
from pipeline.detector import YoloxDetector

CLASS_NAMES = {
    "windshield": {"windshield", "windscreen", "wind shield"},
    "belt": {"seatbelt", "seat belt", "belt", "with seatbelt"},
    "phone": {"mobile", "phone", "cell phone", "cellphone", "mobile phone"},
    "person": {"person", "driver", "occupant"},
}
VEHICLES = ("car", "truck", "bus")
SAME_SCENE = 0.95
MIN_EXAM_ALERTS = 20
MIN_EXAMPLES = 60  # of each kind (with / without the infraction), to learn anything at all
MIN_CAMERAS = 3  # that show both kinds: fewer say nothing about a camera never seen
MIN_PER_CAMERA = 10  # of each kind, for a camera to count
MIN_CONFUSING = 20  # people who only commit the other infraction
MAX_CONFUSED = 0.05
COPIES = 2  # altered copies of one photo teach nothing more
STRENGTHS = (0.3, 3.0, 30.0)
# Assumed share of drivers who commit it on the road: the rarer, the more false alerts weigh.
ROAD_SHARE = {"NO_SEATBELT": 0.30, "PHONE_DRIVING": 0.03}

Box = Tuple[float, float, float, float]


class Sample(NamedTuple):
    crop: np.ndarray  # the half of the cabin where the person sits, as if driving
    belt: bool
    phone: bool
    photo: str


def read_labels(path: Path, width: int, height: int) -> List[Tuple[int, Box]]:
    """Boxes of a YOLO label file; polygons are reduced to the box around them."""
    boxes = []
    for line in path.read_text(encoding="utf-8").splitlines() if path.exists() else []:
        values = [float(v) for v in line.split()]
        if len(values) == 5:
            _, x, y, w, h = values
            box = (x - w / 2, y - h / 2, x + w / 2, y + h / 2)
        elif len(values) >= 7:
            xs, ys = values[1::2], values[2::2]
            box = (min(xs), min(ys), max(xs), max(ys))
        else:
            continue
        boxes.append((int(values[0]), (box[0] * width, box[1] * height, box[2] * width, box[3] * height)))
    return boxes


def _holds(outer: Box, inner: Box) -> bool:
    x, y = (inner[0] + inner[2]) / 2, (inner[1] + inner[3]) / 2
    return outer[0] <= x <= outer[2] and outer[1] <= y <= outer[3]


def vehicle_around(windshield: Box, vehicles: List[Box]) -> Box:
    """The detected vehicle that holds this windshield, or the one its size suggests."""
    holding = [v for v in vehicles if _holds(v, windshield) and v[2] - v[0] >= (windshield[2] - windshield[0]) * 0.9]
    if holding:
        return min(holding, key=lambda v: (v[2] - v[0]) * (v[3] - v[1]))
    x1, y1, x2, y2 = windshield
    width, height = (x2 - x1) / 0.8, (y2 - y1) / 0.45
    centre, top = (x1 + x2) / 2, y1 - height * 0.12
    return (centre - width / 2, top, centre + width / 2, top + height)


def read_dataset(folder: Path, detector: YoloxDetector) -> Tuple[Dict[str, bool], Iterator[Sample]]:
    config = yaml.safe_load((folder / "data.yaml").read_text(encoding="utf-8"))
    names = config["names"]
    names = list(names.values()) if isinstance(names, dict) else list(names)
    kinds = {}
    for index, name in enumerate(names):
        plain = str(name).lower().replace("_", " ").replace("-", " ").strip()
        kinds.update({index: kind for kind, known in CLASS_NAMES.items() if plain in known})
    present = {kind: kind in kinds.values() for kind in CLASS_NAMES}
    if not (present["windshield"] or present["person"]) or not (present["belt"] or present["phone"]):
        raise SystemExit(
            f"Il faut une classe « windshield » ou « person », et une classe ceinture ou téléphone. Trouvé : {names}"
        )

    def samples() -> Iterator[Sample]:
        copies: Dict[str, int] = {}
        photos = sorted(p for p in folder.rglob("*") if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
        for number, path in enumerate(photos, start=1):
            if number % 100 == 0:
                print(f"  {number}/{len(photos)} photos lues", flush=True)
            # Roboflow names the altered copies of one photo "<photo>.rf.<code>.jpg".
            photo = path.name.split(".rf.")[0]
            copies[photo] = copies.get(photo, 0) + 1
            image = cv2.imread(str(path)) if copies[photo] <= COPIES else None
            if image is None:
                continue
            labels = path.parent.parent / "labels" / f"{path.stem}.txt"
            boxes = [(kinds.get(c), b) for c, b in read_labels(labels, image.shape[1], image.shape[0])]
            places = [b for kind, b in boxes if kind == ("windshield" if present["windshield"] else "person")]
            vehicles = [d.bbox for d in detector.detect(image) if d.class_name in VEHICLES] if places else []
            for place in places:
                half = _half_around(image, place, vehicles, present["windshield"])
                if half is None or half.shape[1] < 50 or half.shape[0] < 55:
                    continue  # Too small for the worker as well.
                inside = {kind for kind, b in boxes if _holds(place, b)}
                yield Sample(half, "belt" in inside, "phone" in inside, photo)

    return present, samples()


def _half_around(image: np.ndarray, place: Box, vehicles: List[Box], windshield: bool) -> Optional[np.ndarray]:
    """The driver's half of this windshield, or the half where this person sits, turned as a driver."""
    if windshield:
        return driver_side(extract_cabin_crop(image, vehicle_around(place, vehicles))[0])
    width = (place[2] - place[0]) * 1.8
    holding = [v for v in vehicles if _holds(v, place) and v[2] - v[0] > max(width, 130)]
    if not holding:
        return None
    crop, (left, _, _, _) = extract_cabin_crop(image, min(holding, key=lambda v: (v[2] - v[0]) * (v[3] - v[1])))
    middle = crop.shape[1] // 2
    return driver_side(crop if (place[0] + place[2]) / 2 - left >= middle else cv2.flip(crop, 1))


def camera_of(photo: str) -> str:
    """Photos of one source are named alike: "<folder>/<name without its numbers>"."""
    return re.sub(r"\d+", "#", photo)


def thumbnail(crop: np.ndarray) -> np.ndarray:
    """A tiny version of the picture, whatever its light, to recognise the same scene."""
    small = cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), (16, 12), interpolation=cv2.INTER_AREA)
    values = small.astype(np.float64).reshape(-1) - small.mean()
    return values / max(float(np.linalg.norm(values)), 1e-9)


def group_photos(names: List[str], thumbnails: np.ndarray) -> np.ndarray:
    """One number per scene: copies and near-identical photos must not be on both sides of the exam."""
    parent = list(range(len(names)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    first: Dict[str, int] = {}
    for i, name in enumerate(names):
        parent[root(i)] = root(first.setdefault(name, i))
    for i, row in enumerate(thumbnails):
        for j in np.flatnonzero(thumbnails[:i] @ row > SAME_SCENE):
            parent[root(i)] = root(int(j))
    return np.array([root(i) for i in range(len(names))])


def fit(x: np.ndarray, y: np.ndarray, strength: float) -> Tuple[np.ndarray, float]:
    """Logistic regression, both answers weighing the same."""
    mean = x.mean(axis=0)
    z = np.hstack([x - mean, np.ones((len(x), 1))])
    balance = np.where(y, 0.5 / max(1, y.sum()), 0.5 / max(1, (~y).sum())) * len(y)
    penalty = np.full(z.shape[1], 1.0 / strength)
    penalty[-1] = 1e-6
    w = np.zeros(z.shape[1])
    for _ in range(30):
        p = 1 / (1 + np.exp(-np.clip(z @ w, -30, 30)))
        gradient = z.T @ (balance * (p - y)) + penalty * w
        hessian = (z * (balance * np.maximum(p * (1 - p), 1e-6))[:, None]).T @ z + np.diag(penalty)
        step = np.linalg.solve(hessian, gradient)
        w -= step
        if np.abs(step).max() < 1e-5:
            break
    return w[:-1], float(w[-1] - mean @ w[:-1])


def scores(x: np.ndarray, model: Tuple[np.ndarray, float]) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(x @ model[0] + model[1], -30, 30)))


def telling_cameras(y: np.ndarray, cameras: np.ndarray) -> List[Any]:
    """The cameras that show enough of both kinds to be examined; the others only serve to learn."""
    return [
        camera
        for camera in np.unique(cameras)
        if min((y & (cameras == camera)).sum(), (~y & (cameras == camera)).sum()) >= MIN_PER_CAMERA
    ]


def measure(y: np.ndarray, s: np.ndarray, threshold: float, cameras: np.ndarray, share: float) -> Dict[str, Any]:
    """
    Results camera by camera, then averaged: otherwise recognising a camera where everybody wears a
    belt would pass for recognising belts.
    """
    alerts = s >= threshold
    rates = []
    for camera in telling_cameras(y, cameras):
        here = cameras == camera
        rates.append((alerts[y & here].mean(), alerts[~y & here].mean()))
    recall, false_alarms = np.mean(rates, axis=0) if rates else (0.0, 0.0)
    right, wrong = share * recall, (1 - share) * false_alarms
    return {
        "photos": len(y),
        "infractions": int(y.sum()),
        "cameras": len(rates),
        "alerts": int(alerts.sum()),
        "right_alerts": int((alerts & y).sum()),
        "recall": round(float(recall), 4),
        "false_alarm_rate": round(float(false_alarms), 4),
        "precision": round(float(right / (right + wrong)), 4) if right else 0.0,
    }


def unseen_scores(x: np.ndarray, y: np.ndarray, groups: np.ndarray, cameras: np.ndarray, strength: float) -> np.ndarray:
    """Each photo judged by a model that never saw its camera (0 where the camera is not examined)."""
    s = np.zeros(len(y))
    for camera in telling_cameras(y, cameras):
        here = cameras == camera
        known = ~here & ~np.isin(groups, groups[here])
        if min(y[known].sum(), (~y[known]).sum()) > 0:
            s[here] = scores(x[here], fit(x[known], y[known], strength))
    return s


def choose(
    x: np.ndarray, y: np.ndarray, groups: np.ndarray, cameras: np.ndarray, share: float, precision: float
) -> Tuple[float, Optional[float]]:
    """The strength and threshold that find the most infractions on unseen cameras while alerts stay right."""
    best: Tuple[float, float, Optional[float]] = (0.0, STRENGTHS[0], None)
    for strength in STRENGTHS:
        s = unseen_scores(x, y, groups, cameras, strength)
        for threshold in np.arange(0.5, 0.996, 0.005):
            found = measure(y, s, float(threshold), cameras, share)
            if found["precision"] >= precision and found["alerts"] >= MIN_EXAM_ALERTS:
                if found["recall"] > best[0]:
                    best = (found["recall"], strength, round(float(threshold), 3))
                break
    return best[1], best[2]


def train_task(
    x: np.ndarray,
    y: np.ndarray,
    other: np.ndarray,
    groups: np.ndarray,
    cameras: np.ndarray,
    share: float,
    precision: float,
) -> Tuple[Dict[str, Any], Any]:
    """`other`: who commits the other infraction, often seen together and easily taken for this one."""
    if min(y.sum(), (~y).sum()) < MIN_EXAMPLES:
        return {"enabled": False, "reason": f"pas assez d'exemples ({int(y.sum())} avec, {int((~y).sum())} sans)"}, None
    usable = len(telling_cameras(y, cameras))
    if usable < MIN_CAMERAS:
        reason = f"pas assez de caméras différentes ({usable}, il en faut {MIN_CAMERAS})"
        return {"enabled": False, "reason": reason}, None

    # The exam: every camera in turn is kept out of the learning and of the choice of the settings.
    alerts = np.zeros(len(y))
    for camera in telling_cameras(y, cameras):
        here = cameras == camera
        known = ~here & ~np.isin(groups, groups[here])
        strength, threshold = choose(x[known], y[known], groups[known], cameras[known], share, precision)
        if threshold is not None:
            alerts[here] = scores(x[here], fit(x[known], y[known], strength)) >= threshold
    result = measure(y, alerts, 1.0, cameras, share)
    confusing = ~y & other & np.isin(cameras, telling_cameras(y, cameras))
    result["confusing_photos"] = int(confusing.sum())
    result["confused"] = round(float(alerts[confusing].mean()), 4) if confusing.any() else None
    strength, threshold = choose(x, y, groups, cameras, share, precision)

    reason = None
    if threshold is None:
        reason = "aucun réglage n'est assez sûr sur une caméra jamais vue"
    elif result["alerts"] < MIN_EXAM_ALERTS:
        reason = "trop peu d'alertes au contrôle pour en être sûr"
    elif result["precision"] < precision:
        reason = "trop de fausses alertes sur une caméra jamais vue"
    elif confusing.sum() < MIN_CONFUSING:
        reason = "pas assez de photos pour vérifier que ceinture et téléphone ne sont pas confondus"
    elif result["confused"] > MAX_CONFUSED:
        reason = "ceinture et téléphone sont confondus"
    if reason:
        return {**result, "enabled": False, "reason": reason}, None
    return {**result, "enabled": True, "threshold": threshold}, fit(x, y, strength)


def train(folders: List[Path], models_dir: Path, report_path: Path, precision: float) -> Dict[str, Any]:
    threads = int(os.environ.get("ONNX_INTRA_OP_THREADS", "2"))
    detector = YoloxDetector(str(models_dir / "yolox_s.onnx"), score_thr=0.2, intra_op_threads=threads)
    head_path = models_dir / "cabin_head.npz"
    cabin = CabinInfractionClassifier(
        str(models_dir / "siglip2_vision_fp16.onnx"), str(head_path), intra_op_threads=threads, for_training=True
    )
    if not cabin.available:
        raise SystemExit("Modèle siglip2_vision_fp16.onnx introuvable.")

    embeddings, thumbnails, phone_scores, names, labels = [], [], [], [], {"NO_SEATBELT": [], "PHONE_DRIVING": []}
    for folder in folders:
        print(f"Lecture de {folder}", flush=True)
        present, samples = read_dataset(folder, detector)
        for sample in samples:
            embeddings.append(cabin.encode_image(sample.crop))
            thumbnails.append(thumbnail(sample.crop))
            phone_scores.append(phone_detection_score(detector, sample.crop) if present["phone"] else 0.0)
            names.append(f"{folder.name}/{sample.photo}")
            # None: this set says nothing about it.
            labels["NO_SEATBELT"].append(not sample.belt if present["belt"] else None)
            labels["PHONE_DRIVING"].append(sample.phone if present["phone"] else None)
    if not embeddings:
        raise SystemExit("Aucune personne annotée n'a été trouvée.")
    head, report = learn(np.array(embeddings), np.array(thumbnails), np.array(phone_scores), names, labels, precision)
    report["datasets"] = [folder.name for folder in folders]
    # The report switches the infractions on in the application: write it once the model is there.
    np.savez(head_path, **head)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def learn(
    x: np.ndarray,
    thumbnails: np.ndarray,
    phone_scores: np.ndarray,
    names: List[str],
    labels: Dict[str, List[Optional[bool]]],
    precision: float,
) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    x = x.astype(np.float64)
    groups = group_photos(names, thumbnails)
    cameras = np.array([camera_of(name) for name in names])
    centroid = x.mean(axis=0) / np.linalg.norm(x.mean(axis=0))
    head = {"centroid": centroid.astype(np.float32), "min_similarity": np.float32(np.percentile(x @ centroid, 3))}
    tasks = {}
    for code, answers in labels.items():
        known = np.array([a is not None for a in answers])
        y = np.array([bool(a) for a in answers])[known]
        others = next(values for name, values in labels.items() if name != code)
        other = np.array([bool(a) for a in others])[known]
        features = x if code == "NO_SEATBELT" else np.hstack([x, phone_scores[:, None]])
        tasks[code], model = train_task(
            features[known], y, other, groups[known], cameras[known], ROAD_SHARE[code], precision
        )
        if tasks[code]["enabled"]:
            head[f"{code}_weights"] = model[0].astype(np.float32)
            head[f"{code}_bias"] = np.float32(model[1])
            head[f"{code}_threshold"] = np.float32(tasks[code]["threshold"])
    return head, {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "people": len(x),
        "scenes": len(np.unique(groups)),
        "cameras": len(np.unique(cameras)),
        "required_precision": precision,
        "tasks": tasks,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Entraîne et contrôle la détection ceinture et téléphone.")
    parser.add_argument("folders", nargs="+", type=Path, help="dossiers au format YOLO (data.yaml)")
    parser.add_argument("--precision", type=float, default=0.95, help="part d'alertes justes exigée (0,95 par défaut)")
    args = parser.parse_args()
    data_dir = Path(os.environ.get("DATA_DIR", "/data"))
    missing = [str(f) for f in args.folders if not (f / "data.yaml").exists()]
    if missing:
        sys.exit(f"data.yaml introuvable dans : {', '.join(missing)}")
    report = train(args.folders, data_dir / "models", data_dir / "eval_reports" / "cabin.json", args.precision)
    print(f"\n{report['people']} personnes, {report['scenes']} scènes, {report['cameras']} sources de photos")
    for code, label in (("NO_SEATBELT", "Ceinture"), ("PHONE_DRIVING", "Téléphone")):
        task = report["tasks"][code]
        print(f"{label} : {'EN SERVICE' if task['enabled'] else 'NON ACTIVÉ - ' + task['reason']}")
        if "precision" in task:
            print(
                f"  sur {task['cameras']} caméras jamais vues : {task['recall']:.0%} des infractions trouvées, "
                f"{task['false_alarm_rate']:.1%} des conducteurs en règle accusés, soit environ "
                f"{task['precision']:.0%} d'alertes justes sur la route"
            )
    print("Relancez le worker pour utiliser ce modèle : docker compose restart worker")


if __name__ == "__main__":
    main()
