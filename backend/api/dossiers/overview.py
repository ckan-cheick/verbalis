"""Figures behind the administration dashboard."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from statistics import median

from django.db.models import Avg, Count, F, Min, Q
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission

from .models import Decision, Dossier, VideoJob

PERIODS = (7, 30, 90)
DAILY_UP_TO = 30


def _by_status(rows) -> dict:
    counts = {value: 0 for value in Dossier.Status.values}
    for row in rows:
        counts[row["status"]] += row["count"]
    return counts


def _timeline(dossiers, first_day, days: int) -> list[dict]:
    """One bucket a day, or a week for long periods. Weeks end today, so only the first can be short."""
    step = 1 if days <= DAILY_UP_TO else 7
    last_day = first_day + timedelta(days=days - 1)
    buckets = []
    end = last_day
    while end >= first_day:
        start = max(first_day, end - timedelta(days=step - 1))
        buckets.append({"start": start, "end": end, "counts": {value: 0 for value in Dossier.Status.values}})
        end = start - timedelta(days=1)
    for created_at, status in dossiers.values_list("created_at", "status"):
        index = (last_day - timezone.localtime(created_at).date()).days // step
        buckets[index]["counts"][status] += 1
    return buckets[::-1]


def _by_hour(dossiers) -> list[dict]:
    counts = [0] * 24
    for created_at in dossiers.values_list("created_at", flat=True):
        counts[timezone.localtime(created_at).hour] += 1
    return [{"hour": h, "label": f"{h:02d}h", "count": counts[h]} for h in range(24)]


def _geo_analytics(dossiers) -> tuple[list[dict], list[dict], list[dict]]:
    """Aggregate reports by site (for heatmap + ranking) and by region."""
    site_buckets: dict[str, dict] = {}
    region_buckets: dict[str, dict] = {}

    qs = dossiers.select_related("camera", "camera__site", "camera__site__region").only(
        "id",
        "status",
        "camera__id",
        "camera__code",
        "camera__name",
        "camera__location",
        "camera__site__id",
        "camera__site__code",
        "camera__site__name",
        "camera__site__location",
        "camera__site__region__pcode",
        "camera__site__region__name",
    )
    for dossier in qs:
        cam = dossier.camera
        site = cam.site if cam else None
        region = site.region if site and site.region_id else None
        point = site.location if site and site.location is not None else (cam.location if cam else None)

        site_key = site.code if site else f"CAM:{cam.code}"
        entry = site_buckets.get(site_key)
        if entry is None:
            entry = {
                "site_code": site.code if site else cam.code,
                "site_name": site.name if site else cam.name,
                "region_pcode": region.pcode if region else "",
                "region_name": region.name if region else "Non rattachée",
                "lat": float(point.y) if point is not None else None,
                "lon": float(point.x) if point is not None else None,
                "count": 0,
                "validated": 0,
                "rejected": 0,
                "to_review": 0,
                "pending_supervision": 0,
            }
            site_buckets[site_key] = entry
        entry["count"] += 1
        if dossier.status == Dossier.Status.VALIDATED:
            entry["validated"] += 1
        elif dossier.status == Dossier.Status.REJECTED:
            entry["rejected"] += 1
        elif dossier.status == Dossier.Status.PENDING_SUPERVISION:
            entry["pending_supervision"] += 1
        else:
            entry["to_review"] += 1

        if region is not None:
            reg_entry = region_buckets.get(region.pcode)
            if reg_entry is None:
                reg_entry = {"pcode": region.pcode, "name": region.name, "count": 0}
                region_buckets[region.pcode] = reg_entry
            reg_entry["count"] += 1

    sorted_sites = sorted(site_buckets.values(), key=lambda x: (-x["count"], x["site_name"]))
    max_count = max((s["count"] for s in sorted_sites if s["lat"] is not None), default=1)
    heatmap_points = [
        {
            **s,
            "weight": round(max(0.18, s["count"] / max_count), 3),
        }
        for s in sorted_sites
        if s["lat"] is not None and s["lon"] is not None
    ]
    by_site = [
        {
            "code": s["site_code"],
            "name": s["site_name"],
            "region": s["region_name"],
            "count": s["count"],
            "validated": s["validated"],
            "rejected": s["rejected"],
        }
        for s in sorted_sites
    ]
    by_region = sorted(region_buckets.values(), key=lambda r: (-r["count"], r["name"]))
    return heatmap_points, by_site, by_region


class StatsOverviewView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("stats:overview")]

    def get(self, request):
        try:
            days = int(request.query_params.get("days", 30))
        except ValueError:
            days = 0
        if days not in PERIODS:
            return Response({"detail": "Période inconnue : choisissez 7, 30 ou 90 jours."}, status=400)

        # Whole days in Bamako, today included.
        first_day = timezone.localdate() - timedelta(days=days - 1)
        start = timezone.make_aware(datetime.combine(first_day, time.min))
        now = timezone.now()

        dossiers = Dossier.objects.filter(created_at__gte=start, created_at__lte=now)
        decisions = Decision.objects.filter(created_at__gte=start, created_at__lte=now)

        # Time from the report to the first human decision, for decisions made in the period.
        first_decisions = (
            Dossier.objects.annotate(first_decision=Min("decisions__created_at"))
            .filter(first_decision__gte=start, first_decision__lte=now)
            .values_list("created_at", "first_decision")
        )
        delays = [(decided - created).total_seconds() for created, decided in first_decisions]

        people: dict[str, dict] = {}
        for row in decisions.values("outcome", username=F("decided_by__username")).annotate(count=Count("id")):
            person = people.setdefault(
                row["username"],
                {"username": row["username"], "counts": {value: 0 for value in Decision.Outcome.values}},
            )
            person["counts"][row["outcome"]] = row["count"]

        reason_labels = dict(Decision.ReasonCode.choices)
        category_labels = dict(Dossier.Category.choices)
        jobs = VideoJob.objects.filter(created_at__gte=start, created_at__lte=now)

        by_status = _by_status(dossiers.values("status").annotate(count=Count("id")).order_by())
        validated_count = by_status[Dossier.Status.VALIDATED]
        rejected_count = by_status[Dossier.Status.REJECTED]
        closed_count = validated_count + rejected_count
        pending_count = (
            by_status[Dossier.Status.TO_REVIEW] + by_status[Dossier.Status.PENDING_SUPERVISION]
        )
        avg_score = dossiers.aggregate(avg=Avg("helmet_no_helmet_score")).get("avg")
        heatmap_points, by_site, by_region = _geo_analytics(dossiers)

        return Response(
            {
                "days": days,
                "dossiers_total": dossiers.count(),
                "dossiers_previous": Dossier.objects.filter(
                    created_at__gte=start - timedelta(days=days), created_at__lt=start
                ).count(),
                "by_status": by_status,
                "timeline": _timeline(dossiers, first_day, days),
                "by_hour": _by_hour(dossiers),
                "by_camera": list(
                    dossiers.values(code=F("camera__code"), name=F("camera__name"))
                    .annotate(count=Count("id"))
                    .order_by("-count", "code")
                ),
                "by_site": by_site,
                "by_region": by_region,
                "heatmap_points": heatmap_points,
                "by_category": [
                    {"label": category_labels.get(row["category"], row["category"]), "count": row["count"]}
                    for row in dossiers.values("category").annotate(count=Count("id")).order_by("-count", "category")
                ],
                "decisions_total": decisions.count(),
                "decisions_by_person": sorted(
                    people.values(), key=lambda p: (-sum(p["counts"].values()), p["username"])
                ),
                "first_decision_median_seconds": median(delays) if delays else None,
                "rejections_by_reason": [
                    {"label": reason_labels.get(row["reason_code"], row["reason_code"]), "count": row["count"]}
                    for row in decisions.filter(outcome=Decision.Outcome.REJECTED)
                    .values("reason_code")
                    .annotate(count=Count("id"))
                    .order_by("-count", "reason_code")
                ],
                "ai_precision": {
                    "validated": validated_count,
                    "rejected": rejected_count,
                    "pending": pending_count,
                    "closed": closed_count,
                    "confirmation_rate": round(validated_count / closed_count, 4) if closed_count else None,
                    "avg_ai_confidence": round(float(avg_score), 4) if avg_score is not None else None,
                },
                "videos": {
                    "total": jobs.count(),
                    "failed": jobs.filter(status=VideoJob.Status.FAILED).count(),
                },
            }
        )
