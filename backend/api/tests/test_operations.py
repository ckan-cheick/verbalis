"""Interrupted jobs, uploads, passwords, retention and paging of the dossiers."""

from __future__ import annotations

import io
import os
from datetime import timedelta

import pyotp
import pytest
from botocore.exceptions import ClientError
from django.conf import settings as django_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import UserSession
from audit.models import AuditLog
from cameras.models import Camera, InfractionType
from dossiers.minio_client import ensure_worm_bucket, get_s3_client
from dossiers.models import Dossier, EvidenceFile, VideoJob
from registry.models import SyntheticOwner, SyntheticVehicle

from test_admin import _client, admin, geo  # noqa: F401
from test_mvp import _create_user, _login_with_2fa

pytestmark = pytest.mark.django_db
WORKER = {"HTTP_X_WORKER_TOKEN": django_settings.WORKER_API_TOKEN}
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64


# --- Interrupted jobs ---


def _claim():
    return APIClient().post("/api/internal/jobs/claim/", **WORKER).data["job"]


def _progress(job_id, **data):
    return APIClient().patch(f"/api/internal/jobs/{job_id}/progress/", data, format="json", **WORKER)


def _submit(job_id, **data):
    return APIClient().post(
        "/api/internal/dossiers/", {"video_job_id": str(job_id), **data}, format="json", **WORKER
    )


def _silence(job_id, seconds=600):
    VideoJob.objects.filter(pk=job_id).update(heartbeat_at=timezone.now() - timedelta(seconds=seconds))


def test_interrupted_job_is_resumed_without_duplicates(geo):  # noqa: F811
    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    first = _claim()
    assert (first["id"], first["attempt"], first["existing_dossiers"]) == (str(job.id), 1, [])
    assert _submit(job.id, track_id=1, category="NO_HELMET_MOTO", attempt=1).status_code == 201
    assert _claim() is None  # still alive

    _silence(job.id)
    second = _claim()
    assert second["attempt"] == 2
    assert list(second["existing_dossiers"]) == [{"track_id": 1, "category": "NO_HELMET_MOTO"}]
    assert AuditLog.objects.filter(action="VIDEO_JOB_REQUEUED", target_id=str(job.id)).count() == 1

    # The first worker wakes up: nothing it says counts any more.
    assert _progress(job.id, status="FAILED", attempt=1).status_code == 409
    assert _submit(job.id, track_id=9, category="RED_LIGHT", attempt=1).status_code == 409
    # The same event again, then another infraction of the same vehicle.
    assert _submit(job.id, track_id=1, category="NO_HELMET_MOTO", attempt=2).status_code == 200
    assert _submit(job.id, track_id=1, category="RED_LIGHT", attempt=2).status_code == 201
    assert job.dossiers.count() == 2

    assert _progress(job.id, status="COMPLETED", attempt=2).status_code == 200
    assert _progress(job.id, attempt=2).status_code == 409  # late heartbeat
    job.refresh_from_db()
    assert job.status == "COMPLETED"


def test_heartbeat_keeps_the_job(geo):  # noqa: F811
    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    _claim()
    _silence(job.id)
    assert _progress(job.id, progress_pct=40, attempt=1).status_code == 200
    assert _claim() is None
    job.refresh_from_db()
    assert job.progress_pct == 40


def test_job_that_keeps_stopping_the_worker_is_abandoned(geo):  # noqa: F811
    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    for _ in range(3):
        assert _claim()["id"] == str(job.id)
        _silence(job.id)
    assert _claim() is None
    job.refresh_from_db()
    assert job.status == "FAILED" and job.completed_at and "3 fois" in job.error_message


def test_job_stuck_before_the_update_is_released(geo):  # noqa: F811
    job = VideoJob.objects.create(
        camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4", status="PROCESSING"
    )
    VideoJob.objects.filter(pk=job.pk).update(created_at=timezone.now() - timedelta(hours=3))
    assert _claim()["id"] == str(job.id)


def test_late_report_does_not_bring_a_stopped_camera_back(admin, geo):  # noqa: F811
    url = f"/api/cameras/{geo['camera'].id}/"
    report = {"stream_status": "ONLINE", "live_fps": 3.2, "frame_captured": True}
    internal = f"/api/internal/cameras/{geo['camera'].id}/status/"

    def status_after_report():
        assert APIClient().patch(internal, report, format="json", **WORKER).status_code == 200
        geo["camera"].refresh_from_db()
        return geo["camera"].stream_status, geo["camera"].live_fps

    start = {"live_monitoring_enabled": True, "stream_url": "loop://a.mp4"}
    assert admin[0].patch(url, start, format="json").status_code == 200
    assert status_after_report() == ("ONLINE", 3.2)
    assert admin[0].patch(url, {"live_monitoring_enabled": False}, format="json").status_code == 200
    assert status_after_report() == ("IDLE", 0.0)


# --- Uploads ---


@pytest.mark.parametrize(
    ("name", "content", "expected"),
    [
        ("ok.mp4", MP4, 201),
        ("ok.MOV", b"\x00\x00\x00\x08wide\x00\x00\x00\x00mdat", 201),
        ("ok.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 20, 201),
        ("page.mp4", b"<html><script>alert(1)</script>", 400),
        ("script.html", MP4, 400),
        ("vide.mp4", b"\x00", 400),
        ("gros.mp4", MP4 + b"\x00" * (1024 * 1024), 413),
    ],
)
def test_upload_checks(admin, geo, settings, tmp_path, name, content, expected):  # noqa: F811
    settings.DATA_DIR = tmp_path
    settings.VIDEO_UPLOAD_MAX_MB = 1
    resp = admin[0].post(
        "/api/videos/jobs/", {"file": SimpleUploadedFile(name, content), "camera_id": "CAM-1"}, format="multipart"
    )
    assert resp.status_code == expected, resp.data
    stored = list((tmp_path / "videos" / "uploads").glob("*")) if expected == 201 else []
    assert len(stored) == (1 if expected == 201 else 0)
    if stored:
        assert stored[0].read_bytes() == content
        assert resp.data["source_filename"] == name


def test_bad_durations_are_refused(admin, geo):  # noqa: F811
    for value in ("abc", "nan"):
        resp = admin[0].post("/api/videos/jobs/", {"camera_id": "CAM-1", "pre_event_seconds": value}, format="json")
        assert resp.status_code == 400


# --- Passwords ---


def _login(user, password="Password!2026"):
    client = APIClient()
    _login_with_2fa(client, user.username, password, user.totp_secret)
    return client


def _change(client, current, new):
    return client.post(
        "/api/auth/change-password/", {"current_password": current, "password": new}, format="json"
    )


def test_user_changes_their_own_password():
    agent = _create_user("agt", "Password!2026", "AGENT")
    here, elsewhere = _login(agent), _login(agent)

    assert _change(APIClient(), "Password!2026", "Nouveau!2026").status_code == 401
    assert "current_password" in _change(here, "faux", "Nouveau!2026").data
    assert "password" in _change(here, "Password!2026", "court").data
    assert "password" in _change(here, "Password!2026", "Password!2026").data

    resp = _change(here, "Password!2026", "Nouveau!2026")
    assert (resp.status_code, resp.data["sessions_closed"]) == (200, 1)
    assert here.get("/api/auth/me/").status_code == 200
    assert elsewhere.get("/api/auth/me/").status_code == 401
    agent.refresh_from_db()
    assert agent.check_password("Nouveau!2026") and agent.failed_login_attempts == 0
    entry = AuditLog.objects.get(action="USER_PASSWORD_CHANGED")
    assert "Nouveau!2026" not in f"{entry.reason}{entry.metadata}"


def test_guessing_the_current_password_locks_the_account():
    client = _login(_create_user("agt", "Password!2026", "AGENT"))
    codes = [_change(client, "faux", "Nouveau!2026").status_code for _ in range(6)]
    assert codes[-1] == 423 and 400 in codes
    assert _change(client, "Password!2026", "Nouveau!2026").status_code == 423


@pytest.mark.parametrize("action", ["reset-password", "reset-2fa"])
def test_admin_reset_closes_every_session(admin, action):  # noqa: F811
    agent = _create_user("agt", "Password!2026", "AGENT")
    agent_client = _login(agent)
    resp = admin[0].post(f"/api/auth/users/{agent.pk}/{action}/", {"password": "Nouveau!2026"}, format="json")
    assert resp.status_code == 200
    assert agent_client.get("/api/auth/me/").status_code == 401
    assert not UserSession.objects.filter(user=agent, revoked_at__isnull=True).exists()
    assert admin[0].get("/api/auth/me/").status_code == 200


def test_signing_in_again_with_a_closed_session(admin):  # noqa: F811
    agent = _create_user("agt", "Password!2026", "AGENT")
    browser = _login(agent)
    admin[0].post(f"/api/auth/users/{agent.pk}/reset-password/", {"password": "Nouveau!2026"}, format="json")
    assert browser.get("/api/auth/me/").status_code == 401
    # The browser still sends the token of the closed session.
    _login_with_2fa(browser, "agt", "Nouveau!2026", agent.totp_secret)
    assert browser.get("/api/auth/me/").status_code == 200


def test_pending_2fa_step_dies_with_the_old_password(admin):  # noqa: F811
    agent = _create_user("agt", "Password!2026", "AGENT")
    client = APIClient()
    challenge = client.post(
        "/api/auth/login/", {"username": "agt", "password": "Password!2026"}, format="json"
    ).data["mfa_challenge_token"]
    admin[0].post(f"/api/auth/users/{agent.pk}/reset-password/", {"password": "Nouveau!2026"}, format="json")
    resp = client.post(
        "/api/auth/verify-2fa/",
        {"mfa_challenge_token": challenge, "totp_code": pyotp.TOTP(agent.totp_secret).now()},
        format="json",
    )
    assert resp.status_code == 401


# --- Retention ---


def _dossier(camera, ref, **fields):
    job = VideoJob.objects.create(camera=camera, source_filename="demo.mp4", video_path="/demo.mp4")
    return Dossier.objects.create(
        reference=ref, video_job=job, camera=camera, event_timestamp=fields.pop("at", timezone.now()), **fields
    )


def _locked_file(dossier, days=30, seconds=0):
    ensure_worm_bucket()
    key = f"test/{dossier.id}/raw.jpg"
    until = timezone.now() + timedelta(days=days, seconds=seconds)
    get_s3_client().put_object(
        Bucket="evidence", Key=key, Body=b"preuve", ObjectLockMode="GOVERNANCE", ObjectLockRetainUntilDate=until
    )
    return EvidenceFile.objects.create(
        dossier=dossier, kind="SNAPSHOT_RAW", object_key=key, content_type="image/jpeg", sha256="a" * 64, retain_until=until
    )


def _lock_end(evidence):
    return get_s3_client().get_object_retention(Bucket="evidence", Key=evidence.object_key)["Retention"]["RetainUntilDate"]


def _exists(evidence):
    try:
        get_s3_client().head_object(Bucket="evidence", Key=evidence.object_key)
        return True
    except ClientError:
        return False


@pytest.mark.parametrize(("outcome", "days"), [("VALIDATED", 90), ("REJECTED", 7)])
def test_decision_moves_the_lock(admin, geo, outcome, days):  # noqa: F811
    dossier = _dossier(geo["camera"], "DOS-1")
    evidence = _locked_file(dossier)
    resp = admin[0].post(
        f"/api/dossiers/{dossier.id}/decide/",
        {"outcome": outcome, "reason_code": "OTHER", "reason_detail": "motif du test"},
        format="json",
    )
    assert resp.status_code == 200, resp.data
    dossier.refresh_from_db()
    assert abs(_lock_end(evidence) - dossier.expires_at) < timedelta(seconds=2)
    assert abs(dossier.expires_at - timezone.now() - timedelta(days=days)) < timedelta(minutes=1)
    # Still locked until then.
    call_command("purge_expired_evidence", stdout=io.StringIO())
    assert _exists(evidence)


def test_decision_survives_a_storage_failure_and_the_job_catches_up(admin, geo, settings):  # noqa: F811
    dossier = _dossier(geo["camera"], "DOS-1")
    evidence = _locked_file(dossier)
    working = settings.MINIO_ENDPOINT
    settings.MINIO_ENDPOINT = "http://127.0.0.1:9"
    resp = admin[0].post(
        f"/api/dossiers/{dossier.id}/decide/",
        {"outcome": "VALIDATED", "reason_code": "INFRACTION_CONFIRMED"},
        format="json",
    )
    assert resp.status_code == 200
    settings.MINIO_ENDPOINT = working
    assert _lock_end(evidence) < timezone.now() + timedelta(days=31)
    call_command("purge_expired_evidence", stdout=io.StringIO())
    assert _lock_end(evidence) > timezone.now() + timedelta(days=89)


def test_purge_deletes_expired_files_once(admin, geo, settings, tmp_path):  # noqa: F811
    import time

    settings.DATA_DIR = tmp_path
    uploads = tmp_path / "videos" / "uploads"
    uploads.mkdir(parents=True)
    old, recent, sample = uploads / "old.mp4", uploads / "recent.mp4", tmp_path / "videos" / "sample.mp4"
    for path in (old, recent, sample):
        path.write_bytes(MP4)
    past = timezone.now() - timedelta(days=31)
    jobs = {
        path: VideoJob.objects.create(
            camera=geo["camera"], source_filename=path.name, video_path=str(path), status="COMPLETED", completed_at=when
        )
        for path, when in ((old, past), (recent, timezone.now()), (sample, past))
    }

    expired = _dossier(geo["camera"], "DOS-1", expires_at=timezone.now() - timedelta(minutes=1))
    unlocked = _locked_file(expired, days=0, seconds=2)
    # A retried analysis writes the same key twice: both versions must go.
    get_s3_client().put_object(
        Bucket="evidence", Key=unlocked.object_key, Body=b"v2", ObjectLockMode="GOVERNANCE",
        ObjectLockRetainUntilDate=timezone.now() + timedelta(seconds=2),
    )
    still_locked = _dossier(geo["camera"], "DOS-2", expires_at=timezone.now() - timedelta(minutes=1))
    locked = _locked_file(still_locked)
    time.sleep(3)

    call_command("purge_expired_evidence", "--dry-run", stdout=io.StringIO())
    assert _exists(unlocked) and old.exists()

    call_command("purge_expired_evidence", stdout=io.StringIO())
    versions = get_s3_client().list_object_versions(Bucket="evidence", Prefix=unlocked.object_key)
    assert not versions.get("Versions") and not versions.get("DeleteMarkers")
    assert _exists(locked)
    assert (old.exists(), recent.exists(), sample.exists()) == (False, True, True)
    jobs[old].refresh_from_db()
    assert jobs[old].video_path == ""
    expired.refresh_from_db()
    still_locked.refresh_from_db()
    assert expired.evidence_purged_at and still_locked.evidence_purged_at is None

    call_command("purge_expired_evidence", stdout=io.StringIO())
    last = AuditLog.objects.filter(action="RETENTION_PURGE").order_by("-sequence_number").first()
    assert (last.metadata["expired_dossiers"], last.metadata["purged_objects"], last.metadata["deleted_videos"]) == (1, 0, 0)

    # The record stays readable; it can only be closed by a rejection.
    client = admin[0]
    detail = client.get(f"/api/dossiers/{expired.id}/").data
    assert detail["evidence_files"] == [] and detail["thumbnail_url"] is None and detail["evidence_purged_at"]
    assert client.post(f"/api/dossiers/{expired.id}/verify-integrity/").status_code == 409
    decision = {"outcome": "VALIDATED", "reason_code": "OTHER", "reason_detail": "motif du test"}
    assert client.post(f"/api/dossiers/{expired.id}/decide/", decision, format="json").status_code == 409
    decision["outcome"] = "REJECTED"
    assert client.post(f"/api/dossiers/{expired.id}/decide/", decision, format="json").status_code == 200


# --- Paging ---


def test_dossiers_are_paged_searched_and_sorted(admin, geo):  # noqa: F811
    client = admin[0]
    owner = SyntheticOwner.objects.create(
        full_name="Sékou Traoré", address="x", commune="x", phone_synthetic="x"
    )
    vehicle = SyntheticVehicle.objects.create(plate_number="AB 412 CD", owner=owner)
    now = timezone.now()
    for i in range(45):
        _dossier(
            geo["camera"], f"DOS-{i:02d}", at=now, helmet_no_helmet_score=i / 100,
            status="VALIDATED" if i < 5 else "TO_REVIEW", plate_normalized=f"ZZ{i:02d}",
        )
    Dossier.objects.filter(reference="DOS-07").update(matched_vehicle=vehicle, plate_normalized="AB412CD")

    def get(**params):
        resp = client.get("/api/dossiers/", params)
        assert resp.status_code == 200
        return resp.data

    # Same date everywhere: the pages must still hold every dossier exactly once.
    pages = [get(page=n)["results"] for n in (1, 2, 3)]
    assert [len(p) for p in pages] == [20, 20, 5]
    assert len({d["id"] for p in pages for d in p}) == 45

    data = get(status="VALIDATED", page_size=3)
    assert (data["count"], len(data["results"])) == (5, 3)
    assert (data["status_counts"]["ALL"], data["status_counts"]["TO_REVIEW"], data["status_counts"]["REJECTED"]) == (45, 40, 0)
    assert get(page=99)["page"] == 3
    assert get(page="x", page_size="100000")["page_size"] == 100

    for query in ("sekou", "traore cam-1", "AB-412-CD", "ab 412 cd", "site 412"):
        assert [d["reference"] for d in get(q=query)["results"]] == ["DOS-07"], query
    assert get(q="---")["count"] == 0

    best = get(ordering="-helmet_no_helmet_score", page_size=2)["results"]
    assert [d["reference"] for d in best] == ["DOS-44", "DOS-43"]
    assert get(ordering="plate")["results"][0]["display_plate"] == "AB412CD"
    for key in ("place", "status", "reference", "event_timestamp", "-plate", "inconnu"):
        assert get(ordering=key)["count"] == 45


# --- Red-light setup ---


def test_red_light_setup(admin, geo, settings, tmp_path):  # noqa: F811
    settings.DATA_DIR = tmp_path
    client, camera = admin[0], geo["camera"]
    url = f"/api/cameras/{camera.id}/calibration/"
    zones = {"stop_line": [[0.1, 0.5], [0.9, 0.5]], "crossing_direction": "FORWARD"}

    # Nothing to look at yet, then a video of this camera, then its stream.
    assert client.post(url, {"mode": "SUGGEST"}, format="json").status_code == 400
    video = tmp_path / "a.mp4"
    video.write_bytes(MP4)
    job = VideoJob.objects.create(camera=camera, source_filename="a.mp4", video_path=str(video), status="COMPLETED")
    VideoJob.objects.create(camera=camera, source_filename="b.mp4", video_path="/gone.mp4", status="COMPLETED")
    assert client.post(url, {"mode": "SUGGEST"}, format="json").status_code == 201
    camera.stream_url = "rtsp://10.0.0.5/live"
    camera.save()
    state = client.get(url).data
    assert [s["value"] for s in state["sources"]] == ["stream", str(job.id)]
    assert "10.0.0.5" not in str(state)

    for bad in ({"mode": "X"}, {"mode": "TEST"}, {"mode": "SUGGEST", "source": "/etc/passwd"}):
        assert client.post(url, bad, format="json").status_code == 400, bad
    assert client.post(url, {"mode": "TEST", "roi_config": {"stop_line": [1]}}, format="json").status_code == 400

    first = client.post(url, {"mode": "SUGGEST"}, format="json").data["calibration"]["id"]
    claimed = APIClient().post("/api/internal/calibrations/claim/", **WORKER).data["calibration"]
    assert (claimed["id"], claimed["source"]) == (first, "rtsp://10.0.0.5/live")
    assert APIClient().post("/api/internal/calibrations/claim/", **WORKER).data["calibration"] is None

    # A new request replaces the one being worked on, whose answer is then ignored.
    second = client.post(
        url, {"mode": "TEST", "roi_config": zones, "source": str(job.id)}, format="json"
    ).data["calibration"]["id"]
    answer = {"result": {"crossed": 3}}

    def reply(calibration_id, body):
        return APIClient().patch(f"/api/internal/calibrations/{calibration_id}/", body, format="json", **WORKER).status_code

    assert reply(first, answer) == 404
    claimed = APIClient().post("/api/internal/calibrations/claim/", **WORKER).data["calibration"]
    assert (claimed["mode"], claimed["source"], claimed["roi_config"]) == ("TEST", str(video), zones)
    assert reply(second, {}) == 400
    (tmp_path / "live").mkdir()
    (tmp_path / "live" / f"{camera.code}.calibration.jpg").write_bytes(b"jpeg")
    assert reply(second, answer) == 200
    state = client.get(url).data
    assert (state["calibration"]["status"], state["calibration"]["result"]) == ("DONE", answer["result"])

    image = APIClient().get(state["image_url"])
    assert (image.status_code, image.content) == (200, b"jpeg")
    assert APIClient().get(state["image_url"].split("?")[0]).status_code == 403
    live_sig = state["image_url"].replace("calibration-image", "live-frame")
    assert APIClient().get(live_sig).status_code == 403

    assert client.patch(f"/api/cameras/{camera.id}/", {"roi_config": zones}, format="json").status_code == 200


def test_wrong_way_setup(admin, geo):  # noqa: F811
    client, camera = admin[0], geo["camera"]
    camera.stream_url = "loop://a.mp4"
    camera.save()
    InfractionType.objects.update_or_create(
        code="WRONG_WAY", defaults={"label": "Sens interdit", "short_label": "Sens interdit"}
    )
    line = [[0.1, 0.5], [0.9, 0.5]]

    def save(roi_config):
        body = {"roi_config": roi_config, "infraction_type_codes": ["WRONG_WAY"]}
        return client.patch(f"/api/cameras/{camera.id}/", body, format="json")

    # A line without its allowed direction would accuse nobody, or everybody.
    for bad in (
        {"wrong_way_line": line},
        {"wrong_way_line": line, "allowed_direction": "ANY"},
        {"wrong_way_line": [[0.1, 2]], "allowed_direction": "FORWARD"},
    ):
        assert save(bad).status_code == 400, bad
    zones = {"wrong_way_line": line, "allowed_direction": "FORWARD"}
    assert save(zones).data["roi_config"] == zones

    url = f"/api/cameras/{camera.id}/calibration/"
    assert client.post(url, {"mode": "TEST", "roi_config": zones}, format="json").status_code == 201
    claimed = APIClient().post("/api/internal/calibrations/claim/", **WORKER).data["calibration"]
    assert claimed["roi_config"] == zones


def test_demo_cameras_only_promise_what_the_ai_detects(settings):
    from pathlib import Path

    from cameras.ai_status import active_infractions
    from cameras.serializers import CameraSerializer

    call_command("init_mvp")
    active = set(active_infractions().values_list("code", flat=True))
    assert active == {"NO_HELMET_MOTO", "RED_LIGHT", "WRONG_WAY"}
    shown = set()
    for camera in Camera.objects.all():
        codes = set(camera.infraction_types.values_list("code", flat=True))
        assert codes and codes <= active, camera.code
        shown |= codes
        CameraSerializer().validate_roi_config(camera.roi_config)
        assert bool(camera.roi_config.get("stop_line")) == ("RED_LIGHT" in codes)
        assert bool(camera.roi_config.get("wrong_way_line")) == ("WRONG_WAY" in codes)
        if camera.stream_url:
            assert (Path(settings.DATA_DIR) / "videos" / camera.stream_url.removeprefix("loop://")).is_file()
    assert shown == active


def test_red_light_setup_is_for_administrators_and_does_not_hang(admin, geo):  # noqa: F811
    url = f"/api/cameras/{geo['camera'].id}/calibration/"
    agent = _login(_create_user("agt", "Password!2026", "AGENT"))
    assert agent.get(url).status_code == 403
    assert agent.post(url, {"mode": "SUGGEST"}, format="json").status_code == 403
    assert APIClient().post("/api/internal/calibrations/claim/").status_code in (401, 403)

    geo["camera"].stream_url = "loop://a.mp4"
    geo["camera"].save()
    admin[0].post(url, {"mode": "SUGGEST"}, format="json")
    APIClient().post("/api/internal/calibrations/claim/", **WORKER)
    geo["camera"].calibrations.update(started_at=timezone.now() - timedelta(hours=1))
    assert admin[0].get(url).data["calibration"]["status"] == "FAILED"


# --- Seat belt and phone wait for a proven model ---


def test_unproven_detections_are_not_shown_as_active(admin, geo, settings, tmp_path):  # noqa: F811
    settings.DATA_DIR = tmp_path
    active = InfractionType.PipelineStatus.ACTIVE_MVP
    for code in ("RED_LIGHT", "NO_SEATBELT", "PHONE_DRIVING"):
        InfractionType.objects.update_or_create(
            code=code, defaults={"label": code, "short_label": code, "pipeline_status": active}
        )

    def statuses():
        return {i["code"]: i["pipeline_status"] for i in _rows(admin[0].get("/api/infraction-types/").data)}

    def active_count():
        return admin[0].get("/api/geo/regions/").data["summary"]["infraction_types_active"]

    before = active_count()
    found = statuses()
    assert (found["RED_LIGHT"], found["NO_SEATBELT"], found["PHONE_DRIVING"]) == (active, "TO_TRAIN", "TO_TRAIN")

    report = tmp_path / "eval_reports" / "cabin.json"
    report.parent.mkdir()
    report.write_text("not json")
    assert statuses()["NO_SEATBELT"] == "TO_TRAIN"
    report.write_text('{"tasks": {"NO_SEATBELT": {"enabled": true}, "PHONE_DRIVING": {"enabled": false}}}')
    found = statuses()
    assert (found["NO_SEATBELT"], found["PHONE_DRIVING"]) == (active, "TO_TRAIN")
    assert active_count() == before + 1


def _rows(data):
    return data["results"] if isinstance(data, dict) else data


def test_purge_deletes_old_setup_images(settings, tmp_path, db):
    settings.DATA_DIR = tmp_path
    (tmp_path / "live").mkdir()
    old, recent, live = (tmp_path / "live" / n for n in ("A.calibration.jpg", "B.calibration.jpg", "A.jpg"))
    long_ago = (timezone.now() - timedelta(days=settings.RETENTION_DAYS_REJECTED + 1)).timestamp()
    for path in (old, recent, live):
        path.write_bytes(b"jpeg")
    for path in (old, live):
        os.utime(path, (long_ago, long_ago))
    call_command("purge_expired_evidence", "--dry-run")
    assert old.exists()
    call_command("purge_expired_evidence")
    assert [p.exists() for p in (old, recent, live)] == [False, True, True]
