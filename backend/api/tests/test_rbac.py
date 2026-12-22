"""Dynamic RBAC: Permission catalog, Role CRUD, safety guards, and endpoint enforcement."""

import pytest
from django.contrib.auth import get_user_model
from django.contrib.gis.geos import Point
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Permission, Role
from accounts.rbac import ALL_PERMISSION_CODES
from audit.models import AuditLog
from audit.services import verify_audit_chain
from cameras.models import Camera, Region, Site
from dossiers.models import Dossier, VideoJob
from registry.models import SyntheticOwner, SyntheticVehicle

from test_admin import _client, _square
from test_mvp import _login_with_2fa

User = get_user_model()
pytestmark = pytest.mark.django_db


def _create_user_with_role(username: str, password: str, role_obj: Role):
    import pyotp

    user = User(
        username=username,
        role=role_obj.code,
        role_ref=role_obj,
        totp_secret=pyotp.random_base32(),
        totp_confirmed=True,
    )
    user.set_password(password)
    user.save()
    return user


def _login_user(user: User, password: str) -> APIClient:
    client = APIClient()
    _login_with_2fa(client, user.username, password, user.totp_secret)
    return client


def test_seeded_catalog_and_system_roles():
    assert Permission.objects.count() == len(ALL_PERMISSION_CODES)
    codes = set(Role.objects.values_list("code", flat=True))
    assert {"AGENT", "SUPERVISOR", "ADMIN"}.issubset(codes)
    admin_role = Role.objects.get(code="ADMIN")
    assert set(admin_role.permissions.values_list("code", flat=True)) == set(ALL_PERMISSION_CODES)
    sup_role = Role.objects.get(code="SUPERVISOR")
    assert sup_role.permissions.filter(code="dossiers:supervise").exists()
    agent_role = Role.objects.get(code="AGENT")
    assert not agent_role.permissions.filter(code="dossiers:supervise").exists()


def test_role_crud_safety_guards_and_audit():
    adm_client, adm = _client("rbac_adm", "ADMIN")
    agt_client, _ = _client("rbac_agt", "AGENT")

    # Non-admin cannot access permissions catalog or mutate roles
    assert agt_client.get("/api/auth/permissions/").status_code == 403
    assert agt_client.post("/api/auth/roles/", {"name": "Test"}, format="json").status_code == 403
    assert adm_client.get("/api/auth/permissions/").status_code == 200

    # Create custom role with auto-slugified code
    r = adm_client.post(
        "/api/auth/roles/",
        {
            "name": "Opérateur Mur Vidéo",
            "description": "Pilotage des flux directs uniquement",
            "permissions": ["cameras:view", "cameras:stream", "dossiers:view"],
        },
        format="json",
    )
    assert r.status_code == 201, r.data
    assert r.data["code"] == "OPERATEUR_MUR_VIDEO"
    assert r.data["is_system"] is False
    role_id = r.data["id"]

    # Unknown permission rejected
    bad = adm_client.post(
        "/api/auth/roles/",
        {"name": "Invalide", "permissions": ["fake:perm"]},
        format="json",
    )
    assert bad.status_code == 400

    # System role cannot be deleted or renamed in code
    admin_role = Role.objects.get(code="ADMIN")
    assert adm_client.delete(f"/api/auth/roles/{admin_role.id}/").status_code == 409
    assert adm_client.patch(f"/api/auth/roles/{admin_role.id}/", {"code": "HACK"}, format="json").status_code == 400

    # Admin role cannot lose roles:manage or users:manage
    assert (
        adm_client.patch(
            f"/api/auth/roles/{admin_role.id}/",
            {"permissions": ["dossiers:view"]},
            format="json",
        ).status_code
        == 409
    )

    # Update custom role permissions -> audited with diff_changes
    upd = adm_client.patch(
        f"/api/auth/roles/{role_id}/",
        {"permissions": ["cameras:view", "cameras:stream"]},
        format="json",
    )
    assert upd.status_code == 200, upd.data
    assert upd.data["permissions"] == ["cameras:stream", "cameras:view"]
    audit_upd = AuditLog.objects.filter(action="ROLE_UPDATED", target_id=str(role_id)).first()
    assert audit_upd is not None
    assert "permissions" in audit_upd.metadata["changes"]

    # Role assigned to a user cannot be deleted
    role_obj = Role.objects.get(pk=role_id)
    user = _create_user_with_role("op_wall", "Password!2026", role_obj)
    assert adm_client.delete(f"/api/auth/roles/{role_id}/").status_code == 409

    # Reassign user and delete custom role cleanly
    agent_role = Role.objects.get(code="AGENT")
    user.role = "AGENT"
    user.role_ref = agent_role
    user.save()
    assert adm_client.delete(f"/api/auth/roles/{role_id}/").status_code == 204
    assert AuditLog.objects.filter(action="ROLE_CREATED", target_id=str(role_id)).exists()
    assert AuditLog.objects.filter(action="ROLE_DELETED", target_id=str(role_id)).exists()
    assert verify_audit_chain()["valid"] is True


def test_custom_roles_enforced_dynamically():
    region = Region.objects.create(pcode="ML20", name="Bamako", geom=_square(-8.1, 12.5, 0.3))
    site = Site.objects.create(
        code="S-RBAC", name="Site RBAC", region=region, address_label="BKO",
        location=Point(-8.0, 12.6, srid=4326),
    )
    camera = Camera.objects.create(
        code="CAM-RBAC", name="Caméra RBAC", site=site, address_label="BKO",
        location=Point(-8.0, 12.6, srid=4326), stream_url="loop://01_bamako_sans_casque_nominal.mp4",
    )
    job = VideoJob.objects.create(camera=camera, source_filename="a.mp4", video_path="/a.mp4")
    dossier = Dossier.objects.create(
        reference="DOS-RBAC-1",
        video_job=job,
        camera=camera,
        event_timestamp=timezone.now(),
        status=Dossier.Status.PENDING_SUPERVISION,
    )
    owner = SyntheticOwner.objects.create(
        full_name="[FICTIF] Test", address="A", commune="C", phone_synthetic="+223 00"
    )
    vehicle = SyntheticVehicle.objects.create(
        plate_number="RB 100 AC", brand_model="Moto", color="Noir", owner=owner
    )

    # 1. Custom role: OPERATEUR_DIRECT (can stream, cannot rename camera or decide dossier)
    op_role = Role.objects.create(code="OPERATEUR_DIRECT", name="Opérateur Direct")
    op_role.permissions.set(Permission.objects.filter(code__in=["cameras:view", "cameras:stream"]))
    op_user = _create_user_with_role("op_direct", "Password!2026", op_role)
    op_client = _login_user(op_user, "Password!2026")

    assert op_client.get("/api/cameras/").status_code == 200
    assert (
        op_client.patch(
            f"/api/cameras/{camera.id}/",
            {"live_monitoring_enabled": True, "stream_url": camera.stream_url},
            format="json",
        ).status_code
        == 200
    )
    assert (
        op_client.patch(f"/api/cameras/{camera.id}/", {"name": "Piraté"}, format="json").status_code == 403
    )
    assert op_client.get("/api/dossiers/").status_code == 403

    # 2. Custom role: GESTIONNAIRE_DOCS (can manage VehicleDocument, cannot create Vehicle)
    doc_role = Role.objects.create(code="GESTIONNAIRE_DOCS", name="Gestionnaire Docs")
    doc_role.permissions.set(Permission.objects.filter(code__in=["vehicles:view", "vehicle_docs:manage"]))
    doc_user = _create_user_with_role("doc_mgr", "Password!2026", doc_role)
    doc_client = _login_user(doc_user, "Password!2026")

    assert (
        doc_client.post(
            f"/api/registry/vehicles/{vehicle.id}/documents/",
            {
                "doc_type": "INSURANCE",
                "issuer": "CNAR",
                "expires_at": "2028-01-01",
                "admin_status": "ACTIVE",
            },
            format="json",
        ).status_code
        == 201
    )
    assert (
        doc_client.post(
            "/api/registry/vehicles/",
            {
                "plate_number": "XX 999 XX",
                "brand_model": "KTM",
                "color": "Noir",
                "year": 2024,
                "owner": {"full_name": "A", "address": "B", "commune": "C", "phone_synthetic": "0"},
            },
            format="json",
        ).status_code
        == 403
    )

    # 3. Dynamically granting dossiers:supervise takes effect immediately without re-login
    assert op_client.post(
        f"/api/dossiers/{dossier.id}/supervise/",
        {"outcome": "REJECTED", "reason_code": "OTHER", "reason_detail": "Motif test suffisant"},
        format="json",
    ).status_code == 403
    op_role.permissions.add(Permission.objects.get(code="dossiers:supervise"))
    assert op_client.post(
        f"/api/dossiers/{dossier.id}/supervise/",
        {"outcome": "REJECTED", "reason_code": "OTHER", "reason_detail": "Motif test suffisant"},
        format="json",
    ).status_code == 200
    assert "dossiers:supervise" in op_client.get("/api/auth/me/").data["permissions"]


def test_init_mvp_preserves_custom_role_edits():
    call_command("init_mvp")
    agent_role = Role.objects.get(code="AGENT")
    agent_role.permissions.add(Permission.objects.get(code="cameras:stream"))
    call_command("init_mvp")
    agent_role.refresh_from_db()
    assert agent_role.permissions.filter(code="cameras:stream").exists()
