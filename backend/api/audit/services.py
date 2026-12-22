from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Optional

from django.db import connection, transaction

from .models import AuditLog

GENESIS_HASH = "0" * 64


def get_client_ip(request) -> Optional[str]:
    if request is None:
        return None
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


def compute_entry_hash(
    *,
    sequence_number: int,
    timestamp_iso: str,
    actor_username: str,
    actor_role: str,
    action: str,
    target_type: str,
    target_id: str,
    reason: str,
    metadata: dict[str, Any],
    prev_hash: str,
) -> str:
    canonical_payload = json.dumps(
        {
            "seq": sequence_number,
            "ts": timestamp_iso,
            "actor_username": actor_username,
            "actor_role": actor_role,
            "action": action,
            "target_type": target_type,
            "target_id": target_id,
            "reason": reason,
            "metadata": metadata or {},
            "prev_hash": prev_hash,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical_payload.encode("utf-8")).hexdigest()


def record_audit(
    *,
    action: str,
    actor=None,
    actor_username_override: str = "",
    actor_role_override: str = "",
    target_type: str = "",
    target_id: str = "",
    reason: str = "",
    metadata: Optional[dict[str, Any]] = None,
    ip_address: Optional[str] = None,
) -> AuditLog:
    """
    Append one entry to AuditLog with atomic sequence lock and SHA-256 hash chaining.
    """
    meta = metadata or {}
    actor_username = (
        actor.username
        if actor is not None
        else (actor_username_override or "SYSTEM")
    )
    actor_role = (
        getattr(actor, "role", "USER")
        if actor is not None
        else (actor_role_override or "SYSTEM")
    )
    ts = datetime.now(timezone.utc).replace(microsecond=0)
    ts_iso = ts.isoformat()

    with transaction.atomic():
        if connection.vendor == "postgresql":
            with connection.cursor() as cur:
                cur.execute("SELECT pg_advisory_xact_lock(738291045)")
        latest = AuditLog.objects.select_for_update().order_by("-sequence_number").first()
        if latest is None:
            seq = 1
            prev_hash = GENESIS_HASH
        else:
            seq = latest.sequence_number + 1
            prev_hash = latest.entry_hash

        entry_hash = compute_entry_hash(
            sequence_number=seq,
            timestamp_iso=ts_iso,
            actor_username=actor_username,
            actor_role=actor_role,
            action=action,
            target_type=target_type,
            target_id=str(target_id),
            reason=reason,
            metadata=meta,
            prev_hash=prev_hash,
        )
        return AuditLog.objects.create(
            sequence_number=seq,
            timestamp=ts,
            actor=actor if (actor is not None and getattr(actor, "pk", None)) else None,
            actor_username=actor_username,
            actor_role=actor_role,
            action=action,
            target_type=target_type,
            target_id=str(target_id),
            reason=reason,
            metadata=meta,
            ip_address=ip_address,
            prev_hash=prev_hash,
            entry_hash=entry_hash,
        )


def diff_changes(before: dict[str, Any], after: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Return {field: {"avant": x, "apres": y}} for every value that changed."""
    return {
        key: {"avant": before.get(key), "apres": after.get(key)}
        for key in after
        if before.get(key) != after.get(key)
    }


def verify_audit_chain() -> dict[str, Any]:
    """Verify full SHA-256 hash chain continuity across all AuditLog rows."""
    expected_prev = GENESIS_HASH
    expected_seq = 1
    head_hash = GENESIS_HASH
    total = 0

    for entry in AuditLog.objects.order_by("sequence_number").iterator():
        total += 1
        ts_iso = entry.timestamp.astimezone(timezone.utc).replace(microsecond=0).isoformat()
        recomputed = compute_entry_hash(
            sequence_number=entry.sequence_number,
            timestamp_iso=ts_iso,
            actor_username=entry.actor_username,
            actor_role=entry.actor_role,
            action=entry.action,
            target_type=entry.target_type,
            target_id=entry.target_id,
            reason=entry.reason,
            metadata=entry.metadata or {},
            prev_hash=entry.prev_hash,
        )
        if (
            entry.sequence_number != expected_seq
            or entry.prev_hash != expected_prev
            or entry.entry_hash != recomputed
        ):
            return {
                "valid": False,
                "total_entries": total,
                "head_hash": head_hash,
                "broken_at_sequence": entry.sequence_number,
                "reason": (
                    "Discontinuité de séquence"
                    if entry.sequence_number != expected_seq
                    else (
                        "prev_hash non concordant"
                        if entry.prev_hash != expected_prev
                        else "entry_hash invalide (altération détectée)"
                    )
                ),
            }
        expected_prev = entry.entry_hash
        head_hash = entry.entry_hash
        expected_seq += 1

    return {
        "valid": True,
        "total_entries": total,
        "head_hash": head_hash,
        "broken_at_sequence": None,
        "reason": "Chaîne SHA-256 intègre sur toutes les entrées.",
    }
