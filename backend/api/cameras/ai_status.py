"""Which infractions the AI really checks today."""

from __future__ import annotations

import json
from pathlib import Path

from django.conf import settings

from .models import Camera, InfractionType

# These need a model trained and measured by `eval.train_cabin`, which writes this report.
TRAINED_CODES = ("NO_SEATBELT", "PHONE_DRIVING")
TO_TRAIN = "TO_TRAIN"


def codes_to_train() -> set[str]:
    try:
        report = json.loads((Path(settings.DATA_DIR) / "eval_reports" / "cabin.json").read_text(encoding="utf-8"))
        tasks = report["tasks"]
        return {code for code in TRAINED_CODES if not tasks.get(code, {}).get("enabled")}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return set(TRAINED_CODES)


def active_infractions():
    return InfractionType.objects.filter(
        is_active=True, pipeline_status=InfractionType.PipelineStatus.ACTIVE_MVP
    ).exclude(code__in=codes_to_train())


def watched_codes(camera: Camera) -> list[str]:
    """What the AI must look for on this camera: its infractions, minus those an administrator turned off.

    A camera without any choice looks for missing helmets.
    """
    chosen = list(camera.infraction_types.all())
    if not chosen:
        chosen = InfractionType.objects.filter(code="NO_HELMET_MOTO")
    return [infraction.code for infraction in chosen if infraction.is_active]
