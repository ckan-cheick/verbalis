from __future__ import annotations

from typing import Optional, Tuple

from .models import SyntheticVehicle, normalize_plate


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
            cost = 0 if ca == cb else 1
            cur.append(min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = cur
    return prev[-1]


def lookup_plate(plate_text: str) -> Tuple[str, Optional[SyntheticVehicle], Optional[int]]:
    """
    Lookup a plate in the synthetic Mali vehicle registry.
    Returns (match_status: 'EXACT'|'FUZZY'|'NOT_FOUND', vehicle, edit_distance).
    """
    norm = normalize_plate(plate_text)
    if not norm or len(norm) < 4:
        return "NOT_FOUND", None, None

    exact = (
        SyntheticVehicle.objects.select_related("owner")
        .prefetch_related("documents")
        .filter(plate_normalized=norm)
        .first()
    )
    if exact:
        return "EXACT", exact, 0

    # Fuzzy match for minor OCR confusions (O/0, I/1, B/8, S/5, etc.)
    best_vehicle = None
    best_dist = 999
    for candidate in SyntheticVehicle.objects.select_related("owner").prefetch_related("documents").all():
        dist = _levenshtein(norm, candidate.plate_normalized)
        if dist < best_dist:
            best_dist = dist
            best_vehicle = candidate

    if best_vehicle is not None and best_dist <= 2:
        return "FUZZY", best_vehicle, best_dist
    return "NOT_FOUND", None, None
