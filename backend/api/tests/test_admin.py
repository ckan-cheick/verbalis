"""Administration endpoints: accounts, sites, cameras, infraction catalogue and fictive registry."""

import json

import pytest
from django.contrib.auth import get_user_model
from django.contrib.gis.geos import MultiPolygon, Point, Polygon
from django.core.management import call_command
from rest_framework.test import APIClient

from audit.models import AuditLog
from audit.services import verify_audit_chain
from cameras.ai_status import watched_codes
from cameras.models import AdminDivision, Camera, InfractionType, Region, Site
from dossiers.models import Dossier, VideoJob
from dossiers.views import _evaluate_supervision_flag
from registry.models import SyntheticOwner, SyntheticVehicle

from test_mvp import _create_user, _login_with_2fa

User = get_user_model()
pytestmark = pytest.mark.django_db


def _square(lon, lat, size=1.0):
    return MultiPolygon(
        Polygon(
            ((lon, lat), (lon + size, lat), (lon + size, lat + size), (lon, lat + size), (lon, lat)),
            srid=4326,
        ),
        srid=4326,
    )


def _client(username, role):
    user = _create_user(username, "Password!2026", role)
    client = APIClient()
    _login_with_2fa(client, username, "Password!2026", user.totp_secret)
    return client, user


@pytest.fixture
def admin():
    return _client("adm", "ADMIN")


@pytest.fixture
def geo():
    west = Region.objects.create(pcode="ML01", name="Ouest", geom=_square(-9, 12))
    east = Region.objects.create(pcode="ML02", name="Est", geom=_square(-5, 12))
    district = AdminDivision.objects.create(
        pcode="ML0101", name="Cercle Ouest", level="CERCLE", region=west
    )
    site = Site.objects.create(
        code="SITE-1", name="Site 1", region=west, circonscription=district,
        address_label="Adresse", location=Point(-8.5, 12.5, srid=4326),
    )
    camera = Camera.objects.create(
        code="CAM-1", name="Caméra 1", site=site, address_label="Adresse",
        location=Point(-8.5, 12.5, srid=4326),
    )
    return {"west": west, "east": east, "district": district, "site": site, "camera": camera}


@pytest.mark.parametrize("role", ["AGENT", "SUPERVISOR"])
def test_only_admins_can_manage(role, geo):
    client, user = _client("other", role)
    calls = [
        client.patch(f"/api/auth/users/{user.pk}/", {"role": "ADMIN"}, format="json"),
        client.post(f"/api/auth/users/{user.pk}/reset-password/", {"password": "NewPass!2026"}, format="json"),
        client.post(f"/api/auth/users/{user.pk}/reset-2fa/"),
        client.patch(f"/api/sites/{geo['site'].pk}/", {"name": "X"}, format="json"),
        client.delete(f"/api/sites/{geo['site'].pk}/"),
        client.patch(f"/api/cameras/{geo['camera'].pk}/", {"name": "X"}, format="json"),
        client.delete(f"/api/cameras/{geo['camera'].pk}/"),
        client.patch("/api/infraction-types/1/", {"label": "X"}, format="json"),
        client.post("/api/registry/vehicles/", {}, format="json"),
        client.patch("/api/registry/vehicles/1/", {}, format="json"),
        client.delete("/api/registry/vehicles/1/"),
    ]
    assert [r.status_code for r in calls] == [403] * len(calls)
    user.refresh_from_db()
    assert user.role == role


def test_update_and_deactivate_user(admin):
    client, _ = admin
    agent_client, agent = _client("agt", "AGENT")

    r = client.patch(f"/api/auth/users/{agent.pk}/", {"first_name": "Awa", "role": "SUPERVISOR"}, format="json")
    assert r.status_code == 200, r.data
    assert (r.data["first_name"], r.data["role"]) == ("Awa", "SUPERVISOR")
    entry = AuditLog.objects.filter(action="USER_UPDATED").first()
    assert entry.metadata["changes"]["role"] == {"avant": "AGENT", "apres": "SUPERVISOR"}

    # Deactivation cuts sessions that are already open.
    assert agent_client.get("/api/auth/me/").status_code == 200
    assert client.patch(f"/api/auth/users/{agent.pk}/", {"is_active": False}, format="json").status_code == 200
    assert agent_client.get("/api/auth/me/").status_code == 401
    assert AuditLog.objects.filter(action="USER_DEACTIVATED").exists()
    assert verify_audit_chain()["valid"]


def test_admin_cannot_lock_themselves_out(admin):
    client, me = admin
    url = f"/api/auth/users/{me.pk}/"
    assert client.patch(url, {"is_active": False}, format="json").status_code == 409
    assert client.patch(url, {"role": "AGENT"}, format="json").status_code == 409
    assert client.post(f"{url}reset-2fa/").status_code == 409
    assert client.patch(url, {"first_name": "Moi", "role": "ADMIN"}, format="json").status_code == 200


def test_demoted_admin_loses_django_admin_access(admin):
    client, _ = admin
    other = _create_user("adm2", "Password!2026", "ADMIN")
    User.objects.filter(pk=other.pk).update(is_staff=True, is_superuser=True)
    client.patch(f"/api/auth/users/{other.pk}/", {"role": "AGENT"}, format="json")
    other.refresh_from_db()
    assert (other.is_staff, other.is_superuser) == (False, False)


def test_reset_password_and_2fa(admin):
    client, _ = admin
    agent = _create_user("agt", "Password!2026", "AGENT")
    old_secret = agent.totp_secret
    base = f"/api/auth/users/{agent.pk}"

    assert client.post(f"{base}/reset-password/", {"password": "court"}, format="json").status_code == 400
    r = client.post(f"{base}/reset-password/", {"password": "Nouveau!2026"}, format="json")
    assert r.status_code == 200
    assert "password" not in r.data
    assert client.post(f"{base}/reset-2fa/").status_code == 200
    agent.refresh_from_db()
    assert agent.check_password("Nouveau!2026")
    assert agent.totp_secret != old_secret and not agent.totp_confirmed
    trail = json.dumps(list(AuditLog.objects.values_list("reason", "metadata")))
    assert "Nouveau!2026" not in trail and agent.totp_secret not in trail


def test_site_update_moves_region_and_checks_district(admin, geo):
    client, _ = admin
    url = f"/api/sites/{geo['site'].pk}/"

    r = client.patch(url, {"name": "Renommé"}, format="json")
    assert r.status_code == 200, r.data
    assert r.data["name"] == "Renommé" and r.data["circonscription"] == geo["district"].pk

    r = client.patch(url, {"lat": 12.5, "lon": -4.5}, format="json")
    assert r.status_code == 200, r.data
    assert r.data["region_pcode"] == "ML02" and r.data["circonscription"] is None

    r = client.patch(url, {"circonscription": geo["district"].pk}, format="json")
    assert r.status_code == 400
    assert client.patch(url, {"lat": 50, "lon": 2}, format="json").status_code == 400


def test_delete_site_and_camera(admin, geo):
    client, user = admin
    site_url, cam_url = f"/api/sites/{geo['site'].pk}/", f"/api/cameras/{geo['camera'].pk}/"

    assert client.delete(site_url).status_code == 409  # a camera is attached
    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    assert client.delete(cam_url).status_code == 409  # evidence depends on it
    assert not AuditLog.objects.filter(action__endswith="_DELETED").exists()

    job.delete()
    assert client.delete(cam_url).status_code == 204
    assert client.delete(site_url).status_code == 204
    assert AuditLog.objects.filter(action__in=["CAMERA_DELETED", "SITE_DELETED"]).count() == 2


def test_camera_update_and_inactive_camera_refuses_videos(admin, geo):
    client, _ = admin
    InfractionType.objects.create(
        code="RED_LIGHT", label="Feu rouge", short_label="Feu", category_group="SIGNALISATION"
    )
    r = client.patch(
        f"/api/cameras/{geo['camera'].pk}/",
        {"is_active": False, "infraction_type_codes": ["RED_LIGHT"]},
        format="json",
    )
    assert r.status_code == 200, r.data
    assert [i["code"] for i in r.data["infraction_types"]] == ["RED_LIGHT"]
    changes = AuditLog.objects.filter(action="CAMERA_UPDATED").first().metadata["changes"]
    assert set(changes) == {"is_active", "infraction_types"}

    r = client.post(
        "/api/videos/jobs/",
        {"camera_id": geo["camera"].pk, "preloaded_filename": "x.mp4"},
        format="json",
    )
    assert r.status_code == 400 and "désactivée" in r.data["detail"]


def test_camera_follows_its_new_site(admin, geo):
    client, _ = admin
    other = Site.objects.create(
        code="SITE-2", name="Site 2", region=geo["site"].region, address_label="Ailleurs",
        location=Point(-8.2, 12.8, srid=4326),
    )
    url = f"/api/cameras/{geo['camera'].pk}/"

    r = client.patch(url, {"site": geo["site"].pk, "name": "Renommée"}, format="json")
    assert (r.data["longitude"], r.data["latitude"]) == (-8.5, 12.5)  # same site: stays where it is

    r = client.patch(url, {"site": other.pk}, format="json")
    assert r.status_code == 200, r.data
    assert (r.data["longitude"], r.data["latitude"]) == (-8.2, 12.8)


def test_infraction_threshold_drives_supervision(admin, settings):
    settings.SUPERVISION_QA_SAMPLE_RATE = 0
    client, _ = admin
    inf = InfractionType.objects.create(
        code="NO_HELMET_MOTO", label="Casque", short_label="Casque",
        category_group="SECURITE_USAGER", default_supervision_threshold=0.75,
    )
    assert _evaluate_supervision_flag(0.8, 0.9, "EXACT", inf)[0] is False

    url = f"/api/infraction-types/{inf.pk}/"
    assert client.patch(url, {"default_supervision_threshold": 1.5}, format="json").status_code == 400
    r = client.patch(url, {"default_supervision_threshold": 0.9, "code": "HACK"}, format="json")
    assert r.status_code == 200
    inf.refresh_from_db()
    assert inf.code == "NO_HELMET_MOTO"
    assert _evaluate_supervision_flag(0.8, 0.9, "EXACT", inf)[0] is True
    stats = client.get("/api/stats/summary/").data
    assert stats["supervision_thresholds"]["helmet_confidence_min"] == 0.9


def test_infractions_can_be_added_turned_off_and_deleted(admin, geo):
    client, _ = admin
    url = "/api/infraction-types/"
    new = {"label": "Surcharge de passagers", "short_label": "Surcharge moto", "category_group": "SECURITE_USAGER"}
    created = client.post(url, new, format="json")
    assert created.status_code == 201, created.data
    assert (created.data["code"], created.data["is_builtin"]) == ("SURCHARGE_MOTO", False)
    assert created.data["pipeline_status"] == "SCHEMA_READY"  # nobody can claim the AI detects it
    assert client.post(url, {**new, "label": "surcharge DE passagers"}, format="json").status_code == 400
    assert client.post(url, {**new, "label": "Autre"}, format="json").data["code"] == "SURCHARGE_MOTO_2"

    camera = geo["camera"]
    helmet, light = (
        InfractionType.objects.create(code=code, label=code, short_label=code, category_group="SIGNALISATION")
        for code in ("NO_HELMET_MOTO", "RED_LIGHT")
    )
    assert watched_codes(camera) == ["NO_HELMET_MOTO"]  # no choice made: helmets
    camera.infraction_types.set([helmet, light])
    assert client.patch(f"{url}{light.pk}/", {"is_active": False}, format="json").data["is_active"] is False
    assert watched_codes(Camera.objects.get(pk=camera.pk)) == ["NO_HELMET_MOTO"]
    client.patch(f"{url}{helmet.pk}/", {"is_active": False}, format="json")
    assert watched_codes(Camera.objects.get(pk=camera.pk)) == []

    assert client.delete(f"{url}{helmet.pk}/").status_code == 409  # comes back at every start
    job = VideoJob.objects.create(camera=camera, source_filename="a.mp4", video_path="/a.mp4")
    dossier = Dossier.objects.create(
        reference="D-1", video_job=job, camera=camera, event_timestamp=job.created_at,
        infraction_type_id=created.data["id"],
    )
    assert client.delete(f"{url}{created.data['id']}/").status_code == 409
    dossier.delete()
    assert client.delete(f"{url}{created.data['id']}/").status_code == 204
    actions = set(AuditLog.objects.values_list("action", flat=True))
    assert {"INFRACTION_TYPE_CREATED", "INFRACTION_TYPE_UPDATED", "INFRACTION_TYPE_DELETED"} <= actions

    agent = _client("agt", "AGENT")[0]
    assert agent.post(url, {**new, "label": "Non"}, format="json").status_code == 403


def test_vehicle_crud_stays_fictive(admin, geo):
    client, _ = admin
    payload = {
        "plate_number": "zz 111 aa", "brand_model": "KTM", "color": "Noir", "year": 2024,
        "owner": {"full_name": "Awa Test", "address": "Rue 1", "commune": "Bamako", "phone_synthetic": "+223 00"},
    }
    r = client.post("/api/registry/vehicles/", payload, format="json")
    assert r.status_code == 201, r.data
    assert r.data["plate_number"] == "ZZ 111 AA"
    assert r.data["owner"]["full_name"] == "[FICTIF] Awa Test"
    url = f"/api/registry/vehicles/{r.data['id']}/"

    dup = client.post("/api/registry/vehicles/", {**payload, "plate_number": "ZZ111AA"}, format="json")
    assert dup.status_code == 400

    r = client.patch(url, {"color": "Rouge", "owner": {"commune": "Ségou"}}, format="json")
    assert r.status_code == 200, r.data
    assert (r.data["color"], r.data["owner"]["commune"]) == ("Rouge", "Ségou")
    assert r.data["owner"]["full_name"] == "[FICTIF] Awa Test"

    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    dossier = Dossier.objects.create(
        reference="D-1", video_job=job, camera=geo["camera"],
        event_timestamp=job.created_at, matched_vehicle_id=r.data["id"],
    )
    assert client.delete(url).status_code == 409
    dossier.delete()
    assert client.delete(url).status_code == 204
    assert not SyntheticVehicle.objects.exists() and not SyntheticOwner.objects.exists()


def test_restart_keeps_admin_changes():
    """init_mvp runs at every container start: it must not undo what administrators did."""
    call_command("init_mvp")
    camera = Camera.objects.get(code="CAM-BKO-01")
    camera.name, camera.is_active = "Nom modifié", False
    camera.save()
    InfractionType.objects.filter(code="NO_HELMET_MOTO").update(default_supervision_threshold=0.9)
    User.objects.filter(username="agent1").update(role="SUPERVISOR")
    Camera.objects.get(code="CAM-SIK-01").delete()
    SyntheticVehicle.objects.first().delete()
    vehicles = SyntheticVehicle.objects.count()

    call_command("init_mvp")
    camera.refresh_from_db()
    assert (camera.name, camera.is_active) == ("Nom modifié", False)
    assert InfractionType.objects.get(code="NO_HELMET_MOTO").default_supervision_threshold == 0.9
    assert User.objects.get(username="agent1").role == "SUPERVISOR"
    assert not Camera.objects.filter(code="CAM-SIK-01").exists()
    assert SyntheticVehicle.objects.count() == vehicles
