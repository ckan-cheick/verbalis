"""Administration dashboard figures."""

from datetime import timedelta

import pytest
from django.utils import timezone

from dossiers.models import Decision, Dossier, VideoJob

from test_admin import _client, admin, geo  # noqa: F401

pytestmark = pytest.mark.django_db
URL = "/api/stats/overview/"


def _dossier(camera, ref, status, days_ago):
    job = VideoJob.objects.create(camera=camera, source_filename="a.mp4", video_path="/a.mp4")
    dossier = Dossier.objects.create(
        reference=ref, video_job=job, camera=camera, event_timestamp=timezone.now(), status=status
    )
    created = timezone.now() - timedelta(days=days_ago)
    Dossier.objects.filter(pk=dossier.pk).update(created_at=created)
    return dossier, created


def _decide(dossier, user, outcome, reason, at):
    decision = Decision.objects.create(
        dossier=dossier, stage="AGENT_REVIEW", outcome=outcome, reason_code=reason, decided_by=user
    )
    Decision.objects.filter(pk=decision.pk).update(created_at=at)


@pytest.mark.parametrize("role", ["AGENT", "SUPERVISOR"])
def test_overview_is_for_admins(role):
    client, _ = _client("other", role)
    assert client.get(URL).status_code == 403


def test_overview_empty_and_bad_period(admin):  # noqa: F811
    client, _ = admin
    data = client.get(URL).data
    assert data["dossiers_total"] == 0
    assert data["first_decision_median_seconds"] is None
    assert len(data["timeline"]) == 30
    assert client.get(URL, {"days": "12"}).status_code == 400
    assert client.get(URL, {"days": "x"}).status_code == 400


def test_overview_counts_only_the_period(admin, geo):  # noqa: F811
    client, user = admin
    camera = geo["camera"]
    _dossier(camera, "A", "TO_REVIEW", 0)
    rejected, created = _dossier(camera, "B", "REJECTED", 6)
    _decide(rejected, user, "REJECTED", "PLATE_UNREADABLE", created + timedelta(hours=2))
    validated, created = _dossier(camera, "C", "VALIDATED", 10)
    _decide(validated, user, "VALIDATED", "NO_HELMET_CONFIRMED", created + timedelta(hours=4))

    week = client.get(URL, {"days": 7}).data
    assert (week["dossiers_total"], week["dossiers_previous"], week["decisions_total"]) == (2, 1, 1)
    assert week["by_status"] == {"TO_REVIEW": 1, "PENDING_SUPERVISION": 0, "VALIDATED": 0, "REJECTED": 1}
    assert week["timeline"][0]["counts"]["REJECTED"] == 1
    assert week["timeline"][-1]["counts"]["TO_REVIEW"] == 1
    assert week["first_decision_median_seconds"] == pytest.approx(7200, abs=5)
    assert week["rejections_by_reason"] == [{"label": "Plaque illisible ou masquée", "count": 1}]

    month = client.get(URL, {"days": 30}).data
    assert month["first_decision_median_seconds"] == pytest.approx(10800, abs=5)
    assert month["decisions_by_person"][0]["counts"] == {"VALIDATED": 1, "REJECTED": 1, "ESCALATED": 0}

    # Buckets cover the whole period without gap or overlap, and lose no dossier.
    quarter = client.get(URL, {"days": 90}).data["timeline"]
    assert sum(sum(b["counts"].values()) for b in quarter) == 3
    assert (quarter[-1]["end"] - quarter[0]["start"]).days == 89
    assert all((b["start"] - a["end"]).days == 1 for a, b in zip(quarter, quarter[1:]))
