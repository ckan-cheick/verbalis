from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone

import pyotp
import pytest
from django.contrib.auth import get_user_model
from django.contrib.gis.geos import Point, Polygon
from django.core.exceptions import PermissionDenied
from django.db import IntegrityError, InternalError, ProgrammingError, connection, transaction
from django.test import override_settings
from rest_framework.test import APIClient

from audit.models import AuditLog
from audit.services import record_audit, verify_audit_chain
from cameras.models import AdminDivision, Camera, InfractionType, Region, Site, Zone
from dossiers.minio_client import delete_object_if_unlocked, ensure_worm_bucket, get_s3_client, verify_object_integrity
from dossiers.models import Decision, Dossier, EvidenceFile, VideoJob
from registry.models import SyntheticOwner, SyntheticVehicle
from registry.services import lookup_plate

User = get_user_model()


def _create_user(username: str, password: str, role: str):
    secret = pyotp.random_base32()
    user = User(username=username, role=role, totp_secret=secret, totp_confirmed=True)
    user.set_password(password)
    user.save()
    return user


def _login_with_2fa(client: APIClient, username: str, password: str, secret: str) -> str:
    r1 = client.post("/api/auth/login/", {"username": username, "password": password}, format="json")
    assert r1.status_code == 200, r1.data
    challenge = r1.data["mfa_challenge_token"]
    code = pyotp.TOTP(secret).now()
    r2 = client.post(
        "/api/auth/verify-2fa/",
        {"mfa_challenge_token": challenge, "totp_code": code},
        format="json",
    )
    assert r2.status_code == 200, r2.data
    token = r2.data["access"]
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return token


@pytest.mark.django_db
def test_argon2_password_hashing():
    user = _create_user("test_argon", "SecurePass!2026", "AGENT")
    assert user.password.startswith("argon2$"), f"Expected argon2 hash, got {user.password[:20]}"


@pytest.mark.django_db
def test_2fa_enforcement_and_rbac():
    agent = _create_user("test_agt", "AgentPass!2026", "AGENT")
    client = APIClient()

    # Unauthenticated blocked
    assert client.get("/api/dossiers/").status_code == 401

    # Wrong TOTP blocked
    r1 = client.post("/api/auth/login/", {"username": "test_agt", "password": "AgentPass!2026"}, format="json")
    assert r1.status_code == 200
    bad_2fa = client.post(
        "/api/auth/verify-2fa/",
        {"mfa_challenge_token": r1.data["mfa_challenge_token"], "totp_code": "000000"},
        format="json",
    )
    # Only fail assertion if random collision with real code (1 in 1,000,000)
    if pyotp.TOTP(agent.totp_secret).now() != "000000":
        assert bad_2fa.status_code == 401

    # Valid TOTP succeeds
    _login_with_2fa(client, "test_agt", "AgentPass!2026", agent.totp_secret)
    assert client.get("/api/auth/me/").status_code == 200
    # Agent cannot access admin user creation
    assert client.get("/api/auth/users/").status_code == 403


@pytest.mark.django_db
def test_audit_log_immutability_and_hash_chain():
    entry1 = record_audit(action="TEST_A", reason="First entry")
    entry2 = record_audit(action="TEST_B", reason="Second entry")
    assert entry2.prev_hash == entry1.entry_hash

    check = verify_audit_chain()
    assert check["valid"] is True
    assert check["total_entries"] >= 2

    # ORM-level update & delete forbidden
    with pytest.raises(PermissionDenied):
        entry1.reason = "Tampered"
        entry1.save()

    with pytest.raises(PermissionDenied):
        entry1.delete()

    # PostgreSQL trigger blocks raw SQL UPDATE and DELETE
    with pytest.raises((InternalError, IntegrityError, ProgrammingError)):
        with transaction.atomic():
            with connection.cursor() as cur:
                cur.execute("UPDATE audit_auditlog SET reason = 'hacked' WHERE id = %s", [entry1.id])

    with pytest.raises((InternalError, IntegrityError, ProgrammingError)):
        with transaction.atomic():
            with connection.cursor() as cur:
                cur.execute("DELETE FROM audit_auditlog WHERE id = %s", [entry1.id])

    assert verify_audit_chain()["valid"] is True


@pytest.mark.django_db
def test_mandatory_reason_and_4eyes_supervision():
    agent = _create_user("agt_4eyes", "PassAgt!2026", "AGENT")
    sup1 = _create_user("sup_same", "PassSup!2026", "SUPERVISOR")
    sup2 = _create_user("sup_other", "PassSup!2026", "SUPERVISOR")

    zone = Zone.objects.create(
        code="T-Z1",
        name="Test Zone",
        area=Polygon(((-8.05, 12.60), (-8.00, 12.60), (-8.00, 12.65), (-8.05, 12.65), (-8.05, 12.60)), srid=4326),
    )
    cam = Camera.objects.create(
        code="T-CAM1",
        name="Test Cam",
        zone=zone,
        location=Point(-8.02, 12.63, srid=4326),
        address_label="Bamako Test",
    )
    job = VideoJob.objects.create(camera=cam, source_filename="test.mp4", video_path="/data/videos/test.mp4")
    dossier = Dossier.objects.create(
        reference="DOS-TEST-00001",
        video_job=job,
        camera=cam,
        event_timestamp=datetime.now(dt_timezone.utc),
        helmet_no_helmet_score=0.68,
        requires_supervision=True,
        supervision_reason="Score incertain",
    )

    c_agt = APIClient()
    _login_with_2fa(c_agt, "agt_4eyes", "PassAgt!2026", agent.totp_secret)

    # Rejection without reason_detail fails (400)
    r_bad = c_agt.post(
        f"/api/dossiers/{dossier.id}/decide/",
        {"outcome": "REJECTED", "reason_code": "HELMET_PRESENT_FALSE_POSITIVE", "reason_detail": ""},
        format="json",
    )
    assert r_bad.status_code == 400

    # Agent escalates -> PENDING_SUPERVISION
    c_sup1 = APIClient()
    _login_with_2fa(c_sup1, "sup_same", "PassSup!2026", sup1.totp_secret)
    r_esc = c_sup1.post(
        f"/api/dossiers/{dossier.id}/decide/",
        {"outcome": "ESCALATED", "reason_code": "REQUIRES_SECOND_OPINION", "reason_detail": "Casque sombre douteux"},
        format="json",
    )
    assert r_esc.status_code == 200
    assert r_esc.data["status"] == "PENDING_SUPERVISION"

    # Same user (sup1) blocked by 4-eyes rule (403)
    r_self = c_sup1.post(
        f"/api/dossiers/{dossier.id}/supervise/",
        {"outcome": "REJECTED", "reason_code": "DARK_HELMET_CONFUSION", "reason_detail": "Auto-validation interdite"},
        format="json",
    )
    assert r_self.status_code == 403

    # Different supervisor (sup2) succeeds (200)
    c_sup2 = APIClient()
    _login_with_2fa(c_sup2, "sup_other", "PassSup!2026", sup2.totp_secret)
    r_ok = c_sup2.post(
        f"/api/dossiers/{dossier.id}/supervise/",
        {"outcome": "REJECTED", "reason_code": "DARK_HELMET_CONFUSION", "reason_detail": "Casque noir confirmé après zoom"},
        format="json",
    )
    assert r_ok.status_code == 200
    assert r_ok.data["status"] == "REJECTED"


@pytest.mark.django_db
def test_registry_synthetic_lookup_exact_and_fuzzy():
    owner = SyntheticOwner.objects.create(
        full_name="[FICTIF] Test Owner",
        address="Rue 1 (fictive)",
        commune="Commune IV",
        phone_synthetic="+223 00 00 00 00",
    )
    SyntheticVehicle.objects.create(
        plate_number="AB 412 CD",
        brand_model="Test Moto",
        color="Rouge",
        owner=owner,
    )
    status_exact, veh_exact, dist_exact = lookup_plate("AB412CD")
    assert status_exact == "EXACT"
    assert veh_exact is not None and veh_exact.is_synthetic is True
    assert dist_exact == 0

    status_fuzzy, veh_fuzzy, dist_fuzzy = lookup_plate("AB 4I2 CD")
    assert status_fuzzy == "FUZZY"
    assert veh_fuzzy is not None and veh_fuzzy.plate_number == "AB 412 CD"
    assert dist_fuzzy == 1

    status_none, veh_none, _ = lookup_plate("ZZ 999 XX")
    assert status_none == "NOT_FOUND"
    assert veh_none is None


@pytest.mark.django_db
def test_minio_worm_object_lock_sha256_and_range_streaming():
    ensure_worm_bucket()
    client_s3 = get_s3_client()
    payload = b"SURVEILLANCE-MALI-MVP-EVIDENCE-" * 100
    sha = hashlib.sha256(payload).hexdigest()
    key = f"tests/{uuid.uuid4().hex}.bin"
    retain_until = datetime.now(dt_timezone.utc) + timedelta(days=2)

    client_s3.put_object(
        Bucket="evidence",
        Key=key,
        Body=payload,
        ContentType="application/octet-stream",
        ObjectLockMode="GOVERNANCE",
        ObjectLockRetainUntilDate=retain_until,
        Metadata={"sha256": sha},
    )

    zone = Zone.objects.create(
        code="T-Z2",
        name="Test Zone 2",
        area=Polygon(((-8.05, 12.60), (-8.00, 12.60), (-8.00, 12.65), (-8.05, 12.65), (-8.05, 12.60)), srid=4326),
    )
    cam = Camera.objects.create(
        code="T-CAM2",
        name="Test Cam 2",
        zone=zone,
        location=Point(-8.02, 12.63, srid=4326),
        address_label="Bamako Test",
    )
    job = VideoJob.objects.create(camera=cam, source_filename="t.mp4", video_path="/data/videos/t.mp4")
    dossier = Dossier.objects.create(
        reference="DOS-WORM-00001",
        video_job=job,
        camera=cam,
        event_timestamp=datetime.now(dt_timezone.utc),
    )
    ev = EvidenceFile.objects.create(
        dossier=dossier,
        kind=EvidenceFile.Kind.SNAPSHOT_RAW,
        bucket="evidence",
        object_key=key,
        content_type="application/octet-stream",
        size_bytes=len(payload),
        sha256=sha,
        object_lock_mode="GOVERNANCE",
        retain_until=retain_until,
    )

    res = verify_object_integrity(ev)
    assert res["sha256_match"] is True
    assert res["locked"] is True
    assert res["lock_mode"] == "GOVERNANCE"

    # Standard S3 delete (without bypass governance) must be blocked by Object Lock
    assert delete_object_if_unlocked("evidence", key) is False

    # Signed URL Range request returns 206 Partial Content
    from dossiers.serializers import make_signed_evidence_url

    api_client = APIClient()
    signed_url = make_signed_evidence_url(None, str(ev.id), scope="evidence")
    r_range = api_client.get(signed_url, HTTP_RANGE="bytes=0-15")
    assert r_range.status_code == 206
    assert r_range["Accept-Ranges"] == "bytes"
    body = b"".join(r_range.streaming_content)
    assert body == payload[:16]


@pytest.mark.django_db
def test_mali_geojson_import_and_territorial_hierarchy():
    from django.core.management import call_command

    call_command("import_mali_geo")
    assert Region.objects.count() == 20

    bamako = Region.objects.get(pcode="ML20")
    assert bamako.is_district is True
    assert bamako.population_2022 == 4227569
    assert AdminDivision.objects.filter(region=bamako, level=AdminDivision.Level.ARRONDISSEMENT).count() == 7
    assert AdminDivision.objects.filter(region=bamako, level=AdminDivision.Level.QUARTIER).count() == 102

    taoudenni = Region.objects.get(pcode="ML09")
    assert taoudenni.geojson_name == "TAOUDENIT"
    assert taoudenni.population_2022 == 99499

    segou = Region.objects.get(pcode="ML04")
    assert AdminDivision.objects.filter(region=segou, level=AdminDivision.Level.CERCLE).count() >= 10


@pytest.mark.django_db
def test_geolocate_site_auto_region_and_multi_infraction_camera():
    from django.core.management import call_command

    call_command("import_mali_geo")
    inf1 = InfractionType.objects.create(
        code="NO_HELMET_MOTO",
        label="Absence de casque sur moto",
        short_label="Casque moto",
        category_group=InfractionType.CategoryGroup.SECURITE_USAGER,
        pipeline_status=InfractionType.PipelineStatus.ACTIVE_MVP,
    )
    inf2 = InfractionType.objects.create(
        code="RED_LIGHT",
        label="Feu rouge",
        short_label="Feu rouge",
        category_group=InfractionType.CategoryGroup.SIGNALISATION,
        pipeline_status=InfractionType.PipelineStatus.SCHEMA_READY,
    )

    admin = _create_user("adm_geo", "AdminGeo!2026", "ADMIN")
    client = APIClient()
    _login_with_2fa(client, "adm_geo", "AdminGeo!2026", admin.totp_secret)

    # GeoJSON endpoint returns 20 features
    r_geo = client.get("/api/geo/regions/")
    assert r_geo.status_code == 200
    assert len(r_geo.data["geojson"]["features"]) == 20

    # Locate Bamako point via PostGIS
    r_loc = client.get("/api/geo/locate/?lat=12.6342&lon=-8.0325")
    assert r_loc.status_code == 200
    assert r_loc.data["found"] is True
    assert r_loc.data["region"]["pcode"] == "ML20"

    # Create Site in Segou WITHOUT providing region -> auto-detected by PostGIS
    r_site = client.post(
        "/api/sites/",
        {
            "code": "SITE-T-SEG",
            "name": "Carrefour Test Ségou",
            "site_type": "ROND_POINT",
            "lat": 13.4408,
            "lon": -6.2633,
            "address_label": "RN6 Ségou Test",
        },
        format="json",
    )
    assert r_site.status_code == 201, r_site.data
    assert r_site.data["region_pcode"] == "ML04"

    # Attach Camera with multiple InfractionTypes
    r_cam = client.post(
        "/api/cameras/",
        {
            "code": "CAM-T-SEG",
            "name": "Caméra Test Ségou",
            "site": r_site.data["id"],
            "camera_role": "REAR_PLATE",
            "infraction_type_codes": [inf1.code, inf2.code],
            "address_label": "RN6 Ségou Test",
        },
        format="json",
    )
    assert r_cam.status_code == 201, r_cam.data
    assert r_cam.data["region_pcode"] == "ML04"
    codes = {i["code"] for i in r_cam.data["infraction_types"]}
    assert codes == {"NO_HELMET_MOTO", "RED_LIGHT"}

    # Infraction catalog endpoint
    r_inf = client.get("/api/infraction-types/")
    assert r_inf.status_code == 200
    assert len(r_inf.data) == 2

    # Region hierarchy endpoint for Bamako
    r_hier = client.get("/api/geo/regions/ML20/hierarchy/")
    assert r_hier.status_code == 200
    assert r_hier.data["level2_label"] == "Arrondissements"
    assert len(r_hier.data["divisions"]) == 7


@pytest.mark.django_db
def test_protomaps_pmtiles_range_endpoint(settings, tmp_path):
    settings.DATA_DIR = tmp_path
    (tmp_path / "geo").mkdir()
    (tmp_path / "geo" / "mali.pmtiles").write_bytes(b"PMTiles" + bytes(200))
    client = APIClient()
    r_head = client.head("/api/geo/basemap.pmtiles")
    assert r_head.status_code == 200
    assert r_head["Accept-Ranges"] == "bytes"
    assert r_head.get("ETag")
    assert int(r_head["Content-Length"]) > 100

    r_range = client.get("/api/geo/basemap.pmtiles", HTTP_RANGE="bytes=0-6")
    assert r_range.status_code == 206
    assert r_range["Accept-Ranges"] == "bytes"
    assert r_range["Content-Range"].startswith("bytes 0-6/")
    body = b"".join(r_range.streaming_content)
    assert body == b"PMTiles"


@pytest.mark.django_db
def test_signed_video_url_stability_and_head():
    import time
    from dossiers.serializers import make_signed_evidence_url

    ensure_worm_bucket()
    client_s3 = get_s3_client()
    payload = b"STABLE-VIDEO-STREAM-TEST-" * 40
    sha = hashlib.sha256(payload).hexdigest()
    key = f"tests/{uuid.uuid4().hex}.mp4"
    retain_until = datetime.now(dt_timezone.utc) + timedelta(days=2)

    client_s3.put_object(
        Bucket="evidence",
        Key=key,
        Body=payload,
        ContentType="video/mp4",
        ObjectLockMode="GOVERNANCE",
        ObjectLockRetainUntilDate=retain_until,
        Metadata={"sha256": sha},
    )

    zone = Zone.objects.create(
        code="T-Z-VID",
        name="Test Zone Video",
        area=Polygon(((-8.05, 12.60), (-8.00, 12.60), (-8.00, 12.65), (-8.05, 12.65), (-8.05, 12.60)), srid=4326),
    )
    cam = Camera.objects.create(
        code="T-CAM-VID",
        name="Test Cam Video",
        zone=zone,
        location=Point(-8.02, 12.63, srid=4326),
        address_label="Bamako Test",
    )
    job = VideoJob.objects.create(
        camera=cam,
        source_filename="stable.mp4",
        video_path="/data/videos/stable.mp4",
        annotated_video_key=key,
        annotated_video_sha256=sha,
        annotated_video_size=len(payload),
    )

    u1 = make_signed_evidence_url(None, str(job.id), scope="job_annotated")
    time.sleep(1.1)
    u2 = make_signed_evidence_url(None, str(job.id), scope="job_annotated")
    assert u1 == u2, f"Expected stable signed URL across polling, got:\n{u1}\nvs\n{u2}"

    api_client = APIClient()
    r_head = api_client.head(u1)
    assert r_head.status_code == 200
    assert r_head["Accept-Ranges"] == "bytes"
    assert int(r_head["Content-Length"]) == len(payload)
    assert r_head["ETag"] == f'"{sha}"'

    r_range = api_client.get(u1, HTTP_RANGE="bytes=0-15")
    assert r_range.status_code == 206
    assert r_range["Accept-Ranges"] == "bytes"
    assert b"".join(r_range.streaming_content) == payload[:16]


@pytest.mark.django_db
def test_camera_live_stream_config_and_live_dossier_creation(tmp_path):
    from django.conf import settings as dj_settings

    admin = _create_user("adm_live", "AdminLive!2026", "ADMIN")
    zone = Zone.objects.create(
        code="T-Z-LIVE",
        name="Test Zone Live",
        area=Polygon(((-8.05, 12.60), (-8.00, 12.60), (-8.00, 12.65), (-8.05, 12.65), (-8.05, 12.60)), srid=4326),
    )
    cam = Camera.objects.create(
        code="T-CAM-LIVE",
        name="Test Cam Live",
        zone=zone,
        location=Point(-8.02, 12.63, srid=4326),
        address_label="Bamako Live",
    )

    client = APIClient()
    _login_with_2fa(client, "adm_live", "AdminLive!2026", admin.totp_secret)

    # Blocked internal host & invalid scheme rejected
    assert client.patch(
        f"/api/cameras/{cam.id}/",
        {"stream_url": "http://minio:9000/evidence"},
        format="json",
    ).status_code == 400
    assert client.patch(
        f"/api/cameras/{cam.id}/",
        {"stream_url": "file:///etc/passwd"},
        format="json",
    ).status_code == 400

    # Enabling live without stream_url rejected
    assert client.patch(
        f"/api/cameras/{cam.id}/",
        {"live_monitoring_enabled": True},
        format="json",
    ).status_code == 400

    # Valid phone IP HTTP MJPEG URL accepted
    r_phone = client.patch(
        f"/api/cameras/{cam.id}/",
        {"stream_url": "http://192.168.1.25:8080/video"},
        format="json",
    )
    assert r_phone.status_code == 200, r_phone.data

    # Valid loop demo URL + enable live monitoring
    r_on = client.patch(
        f"/api/cameras/{cam.id}/",
        {
            "stream_url": "loop://01_bamako_sans_casque_nominal.mp4",
            "live_monitoring_enabled": True,
        },
        format="json",
    )
    assert r_on.status_code == 200, r_on.data
    assert r_on.data["live_monitoring_enabled"] is True
    assert r_on.data["stream_status"] == "CONNECTING"
    assert r_on.data["live_frame_url"]

    # Internal worker endpoints
    worker_headers = {"HTTP_X_WORKER_TOKEN": dj_settings.WORKER_API_TOKEN}
    anon = APIClient()
    r_list = anon.get("/api/internal/cameras/live/", **worker_headers)
    assert r_list.status_code == 200
    assert any(c["code"] == "T-CAM-LIVE" for c in r_list.data["cameras"])

    r_stat = anon.patch(
        f"/api/internal/cameras/{cam.id}/status/",
        {"stream_status": "ONLINE", "live_fps": 4.2, "frame_captured": True},
        format="json",
        **worker_headers,
    )
    assert r_stat.status_code == 200
    assert r_stat.data["stream_status"] == "ONLINE"

    # Signed live frame endpoint returns JPEG
    live_dir = tmp_path / "live"
    live_dir.mkdir(parents=True, exist_ok=True)
    jpeg_bytes = b"\xff\xd8\xff\xe0TESTJPEG\xff\xd9"
    (live_dir / "T-CAM-LIVE.jpg").write_bytes(jpeg_bytes)
    with override_settings(DATA_DIR=tmp_path):
        r_frame = anon.get(r_on.data["live_frame_url"])
        assert r_frame.status_code == 200
        assert r_frame["Content-Type"] == "image/jpeg"
        assert r_frame.content == jpeg_bytes

    # Live dossier creation without video_job_id creates daily session job & increments counter
    r_dos = anon.post(
        "/api/internal/dossiers/",
        {
            "camera_id": cam.id,
            "helmet_no_helmet_score": 0.91,
            "plate_raw_ocr": "AB 412 CD",
            "plate_normalized": "AB412CD",
            "evidence_files": [],
        },
        format="json",
        **worker_headers,
    )
    assert r_dos.status_code == 201, r_dos.data
    cam.refresh_from_db()
    assert cam.live_dossiers_count == 1


@pytest.mark.django_db
def test_multi_infraction_roi_and_dossiers():
    from django.conf import settings as dj_settings

    admin = _create_user("adm_roi", "AdminRoi!2026", "ADMIN")
    for code, short, thr in [
        ("RED_LIGHT", "Feu rouge", 0.80),
        ("NO_SEATBELT", "Ceinture", 0.80),
        ("PHONE_DRIVING", "Téléphone", 0.82),
    ]:
        InfractionType.objects.create(
            code=code,
            label=short,
            short_label=short,
            category_group=InfractionType.CategoryGroup.SIGNALISATION if code == "RED_LIGHT" else InfractionType.CategoryGroup.SECURITE_USAGER,
            pipeline_status=InfractionType.PipelineStatus.ACTIVE_MVP,
            requires_roi=(code == "RED_LIGHT"),
            default_supervision_threshold=thr,
        )

    zone = Zone.objects.create(
        code="T-Z-ROI",
        name="Test Zone ROI",
        area=Polygon(((-8.05, 12.60), (-8.00, 12.60), (-8.00, 12.65), (-8.05, 12.65), (-8.05, 12.60)), srid=4326),
    )
    cam = Camera.objects.create(
        code="T-CAM-ROI",
        name="Test Cam ROI",
        zone=zone,
        location=Point(-8.02, 12.63, srid=4326),
        address_label="Bamako ROI",
    )

    client = APIClient()
    _login_with_2fa(client, "adm_roi", "AdminRoi!2026", admin.totp_secret)

    # Invalid ROI rejected
    assert client.patch(
        f"/api/cameras/{cam.id}/",
        {"roi_config": {"traffic_light_box": [0.1, 0.2, 1.5, 0.4]}},
        format="json",
    ).status_code == 400
    assert client.patch(
        f"/api/cameras/{cam.id}/",
        {"roi_config": {"crossing_direction": "DIAGONAL"}},
        format="json",
    ).status_code == 400

    # Valid ROI + multi-infraction selection saved
    r_patch = client.patch(
        f"/api/cameras/{cam.id}/",
        {
            "infraction_type_codes": ["RED_LIGHT", "NO_SEATBELT", "PHONE_DRIVING"],
            "roi_config": {
                "traffic_light_box": [0.15, 0.10, 0.22, 0.30],
                "stop_line": [[0.20, 0.72], [0.85, 0.72]],
                "crossing_direction": "TOP_TO_BOTTOM",
            },
        },
        format="json",
    )
    assert r_patch.status_code == 200, r_patch.data
    assert r_patch.data["roi_config"]["crossing_direction"] == "TOP_TO_BOTTOM"

    # InternalClaimJobView returns infraction_types and roi_config
    job = VideoJob.objects.create(camera=cam, source_filename="multi.mp4", video_path="/data/videos/multi.mp4")
    worker_headers = {"HTTP_X_WORKER_TOKEN": dj_settings.WORKER_API_TOKEN}
    anon = APIClient()
    r_claim = anon.post("/api/internal/jobs/claim/", **worker_headers)
    assert r_claim.status_code == 200
    assert set(r_claim.data["job"]["infraction_types"]) == {"RED_LIGHT", "NO_SEATBELT", "PHONE_DRIVING"}
    assert r_claim.data["job"]["roi_config"]["crossing_direction"] == "TOP_TO_BOTTOM"

    # Create dossiers for all 3 new infraction types
    for cat in ("RED_LIGHT", "NO_SEATBELT", "PHONE_DRIVING"):
        r_d = anon.post(
            "/api/internal/dossiers/",
            {
                "video_job_id": str(job.id),
                "category": cat,
                "helmet_no_helmet_score": 0.70,
                "plate_raw_ocr": "AB 412 CD",
                "plate_normalized": "AB412CD",
                "evidence_files": [],
            },
            format="json",
            **worker_headers,
        )
        assert r_d.status_code == 201, r_d.data
        assert r_d.data["requires_supervision"] is True  # 0.70 < 0.80/0.82 threshold
        d_obj = Dossier.objects.get(id=r_d.data["id"])
        assert d_obj.category == cat
        assert d_obj.infraction_type is not None and d_obj.infraction_type.code == cat
