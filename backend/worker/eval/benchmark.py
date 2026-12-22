from __future__ import annotations

import json
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import requests

from logging_setup import setup_logging
from pipeline.processor import VisionPipeline


def _norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        cur = [i]
        for j, cb in enumerate(b, start=1):
            cur.append(min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = cur
    return prev[-1]


def run_benchmark(submit_to_api: bool = True) -> Dict[str, Any]:
    logger = setup_logging()
    data_dir = Path(os.environ.get("DATA_DIR", "/data"))
    videos_dir = data_dir / "videos"
    gt_path = videos_dir / "ground_truth.json"
    if not gt_path.exists():
        raise FileNotFoundError(f"Ground truth file not found: {gt_path}")

    gt = json.loads(gt_path.read_text(encoding="utf-8"))
    videos = gt.get("videos", [])

    pipeline = VisionPipeline(models_dir=data_dir / "models")
    logger.info(f"Running real ONNX benchmark on {len(videos)} videos...", extra={"event": "bench_start"})

    per_condition: Dict[str, Dict[str, Any]] = {}
    all_tp = all_fp = all_fn = all_tn = 0
    all_plate_exact = all_plate_total = 0
    all_cer_sum = 0.0
    all_latencies: List[float] = []

    for vid in videos:
        vpath = videos_dir / vid["filename"]
        if not vpath.exists():
            continue
        cond = vid["condition"]
        cond_label = vid.get("condition_label", cond)
        bucket = per_condition.setdefault(
            cond,
            {
                "condition_name": cond,
                "condition_label": cond_label,
                "videos_count": 0,
                "tp": 0,
                "fp": 0,
                "fn": 0,
                "tn": 0,
                "plate_exact_matches": 0,
                "plate_total": 0,
                "cer_sum": 0.0,
                "latencies": [],
                "error_cases": [],
            },
        )
        bucket["videos_count"] += 1

        analysis = pipeline.analyze_video(
            video_path=str(vpath),
            camera_code="EVAL-BENCH",
            create_annotated_video=False,
        )
        pred_violation = analysis["infractions_detected"] > 0
        true_violation = bool(vid["has_no_helmet_violation"])
        lat = float(analysis["latency"]["total_ms"])
        bucket["latencies"].append(lat)
        all_latencies.append(lat)

        best_no_helmet = max([t["no_helmet_score"] for t in analysis["track_summaries"]], default=0.0)
        pred_plate = ""
        if analysis["events"]:
            pred_plate = analysis["events"][0]["plate_normalized"]
        elif analysis["track_summaries"]:
            pred_plate = analysis["track_summaries"][0].get("plate_normalized", "")

        if true_violation and pred_violation:
            bucket["tp"] += 1
            all_tp += 1
        elif (not true_violation) and pred_violation:
            bucket["fp"] += 1
            all_fp += 1
            bucket["error_cases"].append(
                {
                    "filename": vid["filename"],
                    "type": "FAUX_POSITIF",
                    "expected_violation": False,
                    "predicted_violation": True,
                    "score_no_helmet": best_no_helmet,
                    "note": vid.get("edge_case_note") or "Moto conforme signalée à tort (ex: casque sombre ou reflet).",
                }
            )
        elif true_violation and (not pred_violation):
            bucket["fn"] += 1
            all_fn += 1
            bucket["error_cases"].append(
                {
                    "filename": vid["filename"],
                    "type": "INFRACTION_MANQUEE",
                    "expected_violation": True,
                    "predicted_violation": False,
                    "score_no_helmet": best_no_helmet,
                    "note": vid.get("edge_case_note") or "Absence de casque non détectée au seuil actuel.",
                }
            )
        else:
            bucket["tn"] += 1
            all_tn += 1

        true_plate = vid.get("plate_number") or ""
        if true_plate and pred_violation:
            bucket["plate_total"] += 1
            all_plate_total += 1
            tn, pn = _norm(true_plate), _norm(pred_plate)
            if tn == pn:
                bucket["plate_exact_matches"] += 1
                all_plate_exact += 1
                cer = 0.0
            else:
                cer = _levenshtein(tn, pn) / max(1, len(tn))
                bucket["error_cases"].append(
                    {
                        "filename": vid["filename"],
                        "type": "ERREUR_PLAQUE",
                        "expected_plate": true_plate,
                        "predicted_plate": pred_plate or "(vide)",
                        "cer": round(cer, 3),
                        "note": f"Lecture OCR imparfaite ({pred_plate or 'vide'} au lieu de {true_plate}).",
                    }
                )
            bucket["cer_sum"] += cer
            all_cer_sum += cer

        logger.info(
            f"[EVAL] {vid['filename']}: true={true_violation} pred={pred_violation} score={best_no_helmet:.2f} plate='{pred_plate}' (gt='{true_plate}')",
            extra={"event": "bench_video", "condition": cond, "latency_ms": lat},
        )

    conditions_out = []
    for cond_name, b in per_condition.items():
        tp, fp, fn, tn = b["tp"], b["fp"], b["fn"], b["tn"]
        prec = tp / (tp + fp) if (tp + fp) else (1.0 if tn > 0 else 0.0)
        rec = tp / (tp + fn) if (tp + fn) else (1.0 if tn > 0 and fp == 0 else 0.0)
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
        cer_avg = b["cer_sum"] / b["plate_total"] if b["plate_total"] else 0.0
        lat_avg = sum(b["latencies"]) / len(b["latencies"]) if b["latencies"] else 0.0
        conditions_out.append(
            {
                "condition_name": cond_name,
                "condition_label": b["condition_label"],
                "videos_count": b["videos_count"],
                "tp": tp,
                "fp": fp,
                "fn": fn,
                "tn": tn,
                "precision": round(prec, 3),
                "recall": round(rec, 3),
                "f1": round(f1, 3),
                "plate_exact_matches": b["plate_exact_matches"],
                "plate_total": b["plate_total"],
                "plate_cer": round(cer_avg, 3),
                "avg_latency_ms": round(lat_avg, 1),
                "error_cases": b["error_cases"],
            }
        )

    overall_prec = all_tp / (all_tp + all_fp) if (all_tp + all_fp) else 0.0
    overall_rec = all_tp / (all_tp + all_fn) if (all_tp + all_fn) else 0.0
    overall_f1 = (2 * overall_prec * overall_rec / (overall_prec + overall_rec)) if (overall_prec + overall_rec) else 0.0
    report = {
        "run_label": f"Benchmark ONNX CPU — {datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}",
        "model_versions": pipeline.model_versions,
        "overall_metrics": {
            "videos_evaluated": len(videos),
            "tp": all_tp,
            "fp": all_fp,
            "fn": all_fn,
            "tn": all_tn,
            "precision": round(overall_prec, 3),
            "recall": round(overall_rec, 3),
            "f1": round(overall_f1, 3),
            "plate_exact_matches": all_plate_exact,
            "plate_total": all_plate_total,
            "plate_exact_rate": round(all_plate_exact / all_plate_total, 3) if all_plate_total else None,
            "plate_cer": round(all_cer_sum / all_plate_total, 3) if all_plate_total else None,
            "avg_video_latency_ms": round(sum(all_latencies) / len(all_latencies), 1) if all_latencies else 0.0,
            "false_positive_rate": round(all_fp / (all_fp + all_tn), 3) if (all_fp + all_tn) else 0.0,
            "missed_infraction_rate": round(all_fn / (all_tp + all_fn), 3) if (all_tp + all_fn) else 0.0,
        },
        "limitations": [
            "Jeu de test restreint (scènes synthétiques Bamako + extrait CCTV réel) — non représentatif statistiquement du trafic national.",
            "Le classifieur casque (HELMET / Myanmar 2016) souffre d'un biais de domaine tant qu'un dataset malien annoté n'est pas produit.",
            "Casques noirs mats / nuit / poussière d'Harmattan génèrent des faux positifs ou des erreurs OCR.",
            "Aucune vitesse opposable n'est mesurée (instrument homologué requis).",
            "Une plaque identifie un véhicule (ici fictif), jamais la personne qui conduisait.",
            "Déploiement réel soumis à l'autorisation des autorités compétentes (données personnelles, vidéosurveillance, verbalisation).",
        ],
        "conditions": conditions_out,
    }

    reports_dir = data_dir / "eval_reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    out_file = reports_dir / "latest.json"
    out_file.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    logger.info(f"Benchmark report written to {out_file}", extra={"event": "bench_saved"})

    if submit_to_api:
        api_base = os.environ.get("WORKER_API_BASE_URL", "http://api:8000/api").rstrip("/")
        token = os.environ.get("WORKER_API_TOKEN", "mvp-internal-worker-token-2026-local-only")
        try:
            r = requests.post(
                f"{api_base}/internal/evaluations/",
                json=report,
                headers={"X-Worker-Token": token, "Content-Type": "application/json"},
                timeout=20,
            )
            r.raise_for_status()
            logger.info("Benchmark report submitted to Django API", extra={"event": "bench_posted"})
        except Exception as exc:
            logger.warning(f"Could not post benchmark to API: {exc}", extra={"event": "bench_post_warn"})

    return report


if __name__ == "__main__":
    run_benchmark(submit_to_api=True)
