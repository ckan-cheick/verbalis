"""Keeps the S3 lock of the evidence and the end date of its dossier in step."""

from __future__ import annotations

import logging
from datetime import timedelta

from botocore.exceptions import BotoCoreError, ClientError

from .minio_client import set_object_retention
from .models import Dossier

logger = logging.getLogger(__name__)

# The worker locks a file a few seconds before its dossier exists.
TOLERANCE = timedelta(hours=1)


def align_evidence_lock(dossier: Dossier) -> bool:
    """
    Lock every evidence file until the dossier expires, extending or shortening it.
    Returns False when a file could not be updated: the retention job tries again.
    """
    if dossier.evidence_purged_at:
        return True
    done = True
    for evidence in dossier.evidence_files.all():
        until = evidence.retain_until
        if until is not None and abs(until - dossier.expires_at) <= TOLERANCE:
            continue
        try:
            set_object_retention(evidence.bucket, evidence.object_key, dossier.expires_at)
        except (BotoCoreError, ClientError) as exc:
            logger.warning("Verrou non aligné pour %s : %s", evidence.object_key, exc)
            done = False
            continue
        evidence.retain_until = dossier.expires_at
        evidence.save(update_fields=["retain_until"])
    return done
