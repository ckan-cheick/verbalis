"""Tests for Analytics/Heatmap, PDF/CSV Exports, SSE/Camera Health, and Security Hardening."""

from datetime import timedelta

import pyotp
import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User, UserSession
from audit.models import AuditLog
from cameras.models import Camera
from cameras.serializers import CameraSerializer
from dossiers.models import Dossier, EvidenceFile, VideoJob
from registry.models import SyntheticOwner, SyntheticVehicle, VehicleDocument

from test_admin import _client, admin, geo  # noqa: F401

pytestmark = pytest.mark.django_db


def _make_vehicle_with_docs(plate="AB123CD", doc_expiry_offset=60):
    owner = SyntheticOwner.objects.create(
        full_name="[FICTIF] Test Conducteur",
        address="Quartier Test",
        commune="Commune III",
        phone_synthetic="+223 00 00 00 00",
    )
    vehicle = SyntheticVehicle.objects.create(
        plate_number=plate,
        plate_normalized=plate,
        vehicle_type="MOTO",
        brand_model="Sanili Test",
        color="Noir",
        registration_region="Bamako",
        owner=owner,
    )
    today = timezone.localdate()
    VehicleDocument.objects.create(
        vehicle=vehicle,
        doc_type=VehicleDocument.DocType.INSURANCE,
        reference_number="POL-TEST-1",
        issuer="[FICTIF] CNAR",
        issued_at=today - timedelta(days=30),
        expires_at=today + timedelta(days=doc_expiry_offset),
        admin_status=VehicleDocument.AdminStatus.ACTIVE,
    )
    return vehicle


def _make_dossier(camera, ref="DOS-TEST-0001", match_status="EXACT", vehicle=None):
    job = VideoJob.objects.create(camera=camera, source_filename="demo.mp4", video_path="/demo.mp4")
    dossier = Dossier.objects.create(
        reference=ref,
        video_job=job,
        camera=camera,
        event_timestamp=timezone.now(),
        plate_normalized="AB123CD",
        plate_match_status=match_status,
        matched_vehicle=vehicle,
        helmet_no_helmet_score=0.92,
        plate_ocr_score=0.88,
    )
    EvidenceFile.objects.create(
        dossier=dossier,
        kind=EvidenceFile.Kind.SNAPSHOT_RAW,
        object_key=f"test/{ref}/raw.jpg",
        content_type="image/jpeg",
        size_bytes=12345,
        sha256="a" * 64,
    )
    return dossier


# --- Track 4: Analytics & Heatmap ---


def test_overview_includes_heatmap_hours_sites_and_precision(admin, geo):  # noqa: F811
    client, _ = admin
    camera = geo["camera"]
    _make_dossier(camera, ref="DOS-HM-1")
    d2 = _make_dossier(camera, ref="DOS-HM-2")
    Dossier.objects.filter(pk=d2.pk).update(status=Dossier.Status.VALIDATED)

    resp = client.get("/api/stats/overview/?days=30")
    assert resp.status_code == 200
    data = resp.data

    assert len(data["by_hour"]) == 24
    assert sum(h["count"] for h in data["by_hour"]) == 2
    assert len(data["heatmap_points"]) == 1
    pt = data["heatmap_points"][0]
    assert pt["count"] == 2
    assert pt["weight"] == 1.0
    assert -13.0 < pt["lon"] < 5.0 and 10.0 < pt["lat"] < 26.0
    assert data["by_site"][0]["count"] == 2
    assert data["by_region"][0]["count"] == 2
    assert data["ai_precision"]["confirmation_rate"] == 1.0
    assert data["ai_precision"]["closed"] == 1


# --- Track 2: PDF & CSV Exports ---


def test_dossier_pdf_export_exact_and_fuzzy(admin, geo):  # noqa: F811
    client, _ = admin
    vehicle = _make_vehicle_with_docs(doc_expiry_offset=-15)
    exact = _make_dossier(geo["camera"], ref="DOS-PDF-1", match_status="EXACT", vehicle=vehicle)
    fuzzy = _make_dossier(geo["camera"], ref="DOS-PDF-2", match_status="FUZZY", vehicle=vehicle)

    for dossier in (exact, fuzzy):
        resp = client.get(f"/api/dossiers/{dossier.id}/export/pdf/")
        assert resp.status_code == 200
        assert resp["Content-Type"] == "application/pdf"
        assert resp.content.startswith(b"%PDF")
        assert len(resp.content) > 1000

    assert AuditLog.objects.filter(action="DOSSIER_EXPORTED_PDF").count() == 2


def test_csv_exports_and_rbac(admin, geo):  # noqa: F811
    client, _ = admin
    _make_vehicle_with_docs(plate="CSV123ML", doc_expiry_offset=10)
    _make_dossier(geo["camera"], ref="DOS-CSV-1")

    for url in ("/api/dossiers/export/csv/", "/api/audit/export/csv/", "/api/registry/vehicles/export/csv/"):
        resp = client.get(url)
        assert resp.status_code == 200
        assert "text/csv" in resp["Content-Type"]
        assert resp.content.startswith(b"\xef\xbb\xbf")

    assert AuditLog.objects.filter(action="DOSSIERS_EXPORTED_CSV").exists()
    assert AuditLog.objects.filter(action="VEHICLES_EXPORTED_CSV").exists()


# --- Track 1: SSE ticket & Camera health ---


def test_live_sse_ticket_and_camera_health(admin, geo):  # noqa: F811
    client, _ = admin
    tok = client.post("/api/live/stream-token/")
    assert tok.status_code == 200
    assert tok.data["ticket"]

    bad = APIClient().get("/api/live/events/?ticket=invalid-ticket")
    assert bad.status_code == 401

    cam: Camera = geo["camera"]
    assert CameraSerializer(cam).data["health_state"] == "IDLE"

    cam.live_monitoring_enabled = True
    cam.stream_status = Camera.StreamStatus.ONLINE
    cam.last_frame_at = timezone.now()
    cam.save()
    assert CameraSerializer(cam).data["health_state"] == "ONLINE"

    cam.last_frame_at = timezone.now() - timedelta(seconds=60)
    cam.save()
    assert CameraSerializer(cam).data["health_state"] == "STALE"

    cam.stream_status = Camera.StreamStatus.ERROR
    cam.save()
    assert CameraSerializer(cam).data["health_state"] == "ERROR"


# --- Track 5: Security hardening, Lockout & Session Revocation ---


def test_account_lockout_and_admin_unlock(admin):  # noqa: F811
    admin_client, _ = admin
    target = User.objects.create_user(
        username="locktest",
        password="StrongPassword!2026",
        role="AGENT",
        totp_confirmed=True,
    )
    anon = APIClient()
    for i in range(4):
        r = anon.post("/api/auth/login/", {"username": "locktest", "password": "wrong"}, format="json")
        assert r.status_code == 401
    # 5th failed attempt locks account -> 423 Locked
    r5 = anon.post("/api/auth/login/", {"username": "locktest", "password": "wrong"}, format="json")
    assert r5.status_code == 423
    assert AuditLog.objects.filter(action="ACCOUNT_LOCKED", target_id=str(target.pk)).exists()

    # Even right password is blocked while locked
    blocked = anon.post(
        "/api/auth/login/", {"username": "locktest", "password": "StrongPassword!2026"}, format="json"
    )
    assert blocked.status_code == 423

    # Admin unlocks
    unlock = admin_client.post(f"/api/auth/users/{target.pk}/unlock/")
    assert unlock.status_code == 200
    assert unlock.data["is_locked"] is False
    assert AuditLog.objects.filter(action="ACCOUNT_UNLOCKED", target_id=str(target.pk)).exists()

    # Now login works again
    ok = anon.post(
        "/api/auth/login/", {"username": "locktest", "password": "StrongPassword!2026"}, format="json"
    )
    assert ok.status_code == 200


def test_session_tracking_and_immediate_revocation(admin):  # noqa: F811
    admin_client, _ = admin
    secret = pyotp.random_base32()
    user = User.objects.create_user(
        username="sesstest",
        password="StrongPassword!2026",
        role="AGENT",
        totp_secret=secret,
        totp_confirmed=True,
    )
    anon = APIClient()
    login_resp = anon.post(
        "/api/auth/login/", {"username": "sesstest", "password": "StrongPassword!2026"}, format="json"
    )
    assert login_resp.status_code == 200
    code = pyotp.TOTP(secret).now()
    verify_resp = anon.post(
        "/api/auth/verify-2fa/",
        {"mfa_challenge_token": login_resp.data["mfa_challenge_token"], "totp_code": code},
        format="json",
    )
    assert verify_resp.status_code == 200
    session_id = verify_resp.data["session_id"]
    access = verify_resp.data["access"]
    refresh = verify_resp.data["refresh"]
    assert UserSession.objects.filter(pk=session_id, user=user).exists()

    user_client = APIClient()
    user_client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    assert user_client.get("/api/auth/me/").status_code == 200
    sessions_resp = user_client.get("/api/auth/sessions/")
    assert sessions_resp.status_code == 200
    assert any(s["id"] == session_id and s["is_current"] for s in sessions_resp.data)

    # Admin revokes the session remotely
    revoke = admin_client.post(f"/api/auth/sessions/{session_id}/revoke/")
    assert revoke.status_code == 200
    assert revoke.data["is_active"] is False

    # Access token & refresh token are immediately rejected
    assert user_client.get("/api/auth/me/").status_code == 401
    assert anon.post("/api/auth/refresh/", {"refresh": refresh}, format="json").status_code == 401
    assert AuditLog.objects.filter(action="SESSION_REVOKED", target_id=session_id).exists()


def test_security_status_endpoint(admin):  # noqa: F811
    admin_client, _ = admin
    resp = admin_client.get("/api/auth/security-status/")
    assert resp.status_code == 200
    assert resp.data["password_hasher"] == "Argon2id"
    assert resp.data["mfa_enforced"] is True
    assert "active_sessions_count" in resp.data

    agent_client, _ = _client("sec_agent", "AGENT")
    assert agent_client.get("/api/auth/security-status/").status_code == 403
