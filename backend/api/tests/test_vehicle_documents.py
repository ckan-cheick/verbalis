"""Tests for VehicleDocument compliance calculation, admin CRUD, audit trail, and OCR guardrail."""

from datetime import date, timedelta

import pytest
from django.contrib.gis.geos import Point
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from audit.models import AuditLog
from audit.services import verify_audit_chain
from cameras.models import Camera, Region, Site
from dossiers.models import Dossier, VideoJob
from registry.models import (
    SyntheticOwner,
    SyntheticVehicle,
    VehicleDocument,
    compute_vehicle_compliance_summary,
)

from test_admin import _client, _square

pytestmark = pytest.mark.django_db


@pytest.fixture
def sample_vehicle():
    owner = SyntheticOwner.objects.create(
        full_name="[FICTIF] Propriétaire Test",
        address="Rue Test (fictive)",
        commune="Commune IV, Bamako",
        phone_synthetic="+223 00 00 99 99",
    )
    return SyntheticVehicle.objects.create(
        plate_number="CD 785 EF",
        plate_format="MALI_NEW",
        vehicle_type="MOTO",
        brand_model="KTM Bajaj Boxer 150",
        color="Rouge",
        year=2024,
        registration_region="BKO A1",
        owner=owner,
    )


@pytest.fixture
def dossier_env(sample_vehicle):
    region = Region.objects.create(pcode="ML20", name="Bamako", geom=_square(-8.1, 12.5, 0.3))
    site = Site.objects.create(
        code="SITE-DOC-1",
        name="Site Test Doc",
        region=region,
        address_label="Bamako",
        location=Point(-8.0, 12.6, srid=4326),
    )
    camera = Camera.objects.create(
        code="CAM-DOC-1",
        name="Caméra Doc 1",
        site=site,
        address_label="Bamako",
        location=Point(-8.0, 12.6, srid=4326),
    )
    job = VideoJob.objects.create(camera=camera, source_filename="doc.mp4", video_path="/doc.mp4")
    return {"camera": camera, "job": job, "vehicle": sample_vehicle}


def test_compute_compliance_all_states(sample_vehicle):
    ref = date(2026, 12, 21)

    ins = VehicleDocument.objects.create(
        vehicle=sample_vehicle,
        doc_type=VehicleDocument.DocType.INSURANCE,
        expires_at=ref + timedelta(days=90),
        grace_days=7,
    )
    assert ins.compute_compliance(ref) == "VALID"
    assert ins.days_remaining(ref) == 90

    ins.expires_at = ref + timedelta(days=15)
    assert ins.compute_compliance(ref) == "EXPIRING_SOON"
    assert ins.days_remaining(ref) == 15

    ins.expires_at = ref - timedelta(days=3)
    assert ins.compute_compliance(ref) == "GRACE_PERIOD"
    assert ins.days_remaining(ref) == -3

    ins.expires_at = ref - timedelta(days=8)
    assert ins.compute_compliance(ref) == "EXPIRED"

    ins.admin_status = VehicleDocument.AdminStatus.OPPOSITION
    assert ins.compute_compliance(ref) == "ALERT"
    assert "Opposition" in ins.compliance_label(ref)

    ins.admin_status = VehicleDocument.AdminStatus.STOLEN
    assert ins.compute_compliance(ref) == "ALERT"

    ins.admin_status = VehicleDocument.AdminStatus.SUSPENDED
    assert ins.compute_compliance(ref) == "ALERT"

    vt = VehicleDocument.objects.create(
        vehicle=sample_vehicle,
        doc_type=VehicleDocument.DocType.TECHNICAL_INSPECTION,
        admin_status=VehicleDocument.AdminStatus.NOT_APPLICABLE,
        expires_at=None,
    )
    assert vt.compute_compliance(ref) == "NOT_APPLICABLE"
    assert vt.days_remaining(ref) is None

    cg = VehicleDocument.objects.create(
        vehicle=sample_vehicle,
        doc_type=VehicleDocument.DocType.REGISTRATION_CARD,
        admin_status=VehicleDocument.AdminStatus.ACTIVE,
        expires_at=None,
    )
    assert cg.compute_compliance(ref) == "VALID"

    cg.admin_status = VehicleDocument.AdminStatus.PROVISIONAL
    cg.expires_at = ref - timedelta(days=10)
    assert cg.compute_compliance(ref) == "EXPIRED"

    vig = VehicleDocument.objects.create(
        vehicle=sample_vehicle,
        doc_type=VehicleDocument.DocType.VIGNETTE,
        admin_status=VehicleDocument.AdminStatus.ACTIVE,
        expires_at=None,
    )
    assert vig.compute_compliance(ref) == "MISSING"


def test_document_admin_crud_audit_and_rbac(sample_vehicle):
    adm_client, _ = _client("adm_doc", "ADMIN")
    agt_client, _ = _client("agt_doc", "AGENT")
    sup_client, _ = _client("sup_doc", "SUPERVISOR")

    base = f"/api/registry/vehicles/{sample_vehicle.id}/documents/"
    future = (timezone.localdate() + timedelta(days=120)).isoformat()
    payload = {
        "doc_type": "INSURANCE",
        "reference_number": "POL-TEST-001",
        "issuer": "CNAR Assurances",
        "issued_at": timezone.localdate().isoformat(),
        "expires_at": future,
        "admin_status": "ACTIVE",
        "grace_days": 7,
    }

    # Non-admins cannot mutate documents, but can read them
    for client in (agt_client, sup_client):
        assert client.get(base).status_code == 200
        assert client.post(base, payload, format="json").status_code == 403

    # Admin creates document -> [FICTIF] prefix added & audited
    r = adm_client.post(base, payload, format="json")
    assert r.status_code == 201, r.data
    assert r.data["issuer"] == "[FICTIF] CNAR Assurances"
    assert r.data["compliance_status"] == "VALID"
    assert r.data["is_synthetic"] is True
    doc_id = r.data["id"]

    # Duplicate (vehicle, doc_type) rejected
    dup = adm_client.post(base, payload, format="json")
    assert dup.status_code == 400
    assert "doc_type" in dup.data

    # Non-admin blocked on PATCH / DELETE
    for client in (agt_client, sup_client):
        assert client.patch(f"{base}{doc_id}/", {"grace_days": 10}, format="json").status_code == 403
        assert client.delete(f"{base}{doc_id}/").status_code == 403

    # Admin updates -> diff_changes recorded in audit log
    expired = (timezone.localdate() - timedelta(days=20)).isoformat()
    old_issued = (timezone.localdate() - timedelta(days=385)).isoformat()
    upd = adm_client.patch(
        f"{base}{doc_id}/",
        {"issued_at": old_issued, "expires_at": expired, "reference_number": "POL-TEST-002"},
        format="json",
    )
    assert upd.status_code == 200, upd.data
    assert upd.data["compliance_status"] == "EXPIRED"
    audit_upd = AuditLog.objects.filter(action="VEHICLE_DOC_UPDATED", target_id=str(doc_id)).first()
    assert audit_upd is not None
    assert "reference_number" in audit_upd.metadata["changes"]
    assert audit_upd.metadata["changes"]["reference_number"] == {
        "avant": "POL-TEST-001",
        "apres": "POL-TEST-002",
    }

    # Compliance filter on GET /api/registry/vehicles/
    assert adm_client.get("/api/registry/vehicles/?compliance=NON_COMPLIANT").data["count"] == 1
    assert adm_client.get("/api/registry/vehicles/?compliance=COMPLIANT").data["count"] == 0

    # Admin deletes -> audited & chain remains intact
    d = adm_client.delete(f"{base}{doc_id}/")
    assert d.status_code == 204
    assert AuditLog.objects.filter(action="VEHICLE_DOC_CREATED", target_id=str(doc_id)).exists()
    assert AuditLog.objects.filter(action="VEHICLE_DOC_DELETED", target_id=str(doc_id)).exists()
    assert verify_audit_chain()["valid"] is True


def test_dossier_ocr_guardrail_and_plate_correction(dossier_env):
    adm_client, _ = _client("adm_guard", "ADMIN")
    vehicle = dossier_env["vehicle"]
    past = timezone.localdate() - timedelta(days=30)
    VehicleDocument.objects.create(
        vehicle=vehicle,
        doc_type=VehicleDocument.DocType.INSURANCE,
        reference_number="POL-EXP-99",
        issuer="[FICTIF] CNAR Assurances",
        expires_at=past,
        admin_status=VehicleDocument.AdminStatus.ACTIVE,
        grace_days=7,
    )

    exact_dossier = Dossier.objects.create(
        reference="DOS-DOC-EXACT",
        video_job=dossier_env["job"],
        camera=dossier_env["camera"],
        event_timestamp=timezone.now(),
        plate_raw_ocr="CD 785 EF",
        plate_normalized="CD785EF",
        plate_match_status=Dossier.MatchStatus.EXACT,
        matched_vehicle=vehicle,
    )
    fuzzy_dossier = Dossier.objects.create(
        reference="DOS-DOC-FUZZY",
        video_job=dossier_env["job"],
        camera=dossier_env["camera"],
        event_timestamp=timezone.now(),
        plate_raw_ocr="CO 785 EF",
        plate_normalized="CO785EF",
        plate_match_status=Dossier.MatchStatus.FUZZY,
        matched_vehicle=vehicle,
    )

    r_exact = adm_client.get(f"/api/dossiers/{exact_dossier.id}/")
    assert r_exact.status_code == 200
    assert r_exact.data["documents_checked"] is True
    assert r_exact.data["document_check_unverified"] is False
    assert len(r_exact.data["document_alerts"]) == 1
    assert r_exact.data["document_alerts"][0]["compliance_status"] == "EXPIRED"

    r_fuzzy = adm_client.get(f"/api/dossiers/{fuzzy_dossier.id}/")
    assert r_fuzzy.status_code == 200
    assert r_fuzzy.data["documents_checked"] is False
    assert r_fuzzy.data["document_check_unverified"] is True
    assert r_fuzzy.data["document_alerts"] == []
    assert "approximative" in (r_fuzzy.data["document_check_message"] or "")

    # Manual plate correction promotes FUZZY -> EXACT and surfaces document_alerts
    r_dec = adm_client.post(
        f"/api/dossiers/{fuzzy_dossier.id}/decide/",
        {
            "outcome": "VALIDATED",
            "reason_code": "NO_HELMET_CONFIRMED",
            "reason_detail": "Plaque confirmée manuellement",
            "plate_correction": "CD 785 EF",
        },
        format="json",
    )
    assert r_dec.status_code == 200, r_dec.data
    assert r_dec.data["plate_match_status"] == "EXACT"
    assert r_dec.data["documents_checked"] is True
    assert r_dec.data["document_check_unverified"] is False
    assert len(r_dec.data["document_alerts"]) == 1
    assert AuditLog.objects.filter(action="PLATE_CORRECTED", target_id=str(fuzzy_dossier.id)).exists()


def test_init_mvp_documents_idempotent():
    call_command("init_mvp")
    assert SyntheticVehicle.objects.count() == 20
    assert VehicleDocument.objects.count() == 80

    veh = SyntheticVehicle.objects.get(plate_normalized="AB412CD")
    ins = veh.documents.get(doc_type=VehicleDocument.DocType.INSURANCE)
    ins.notes = "[FICTIF] Modifié manuellement par test"
    ins.save()

    # Delete one doc and re-run init_mvp: missing doc restored, manual edit preserved
    veh.documents.filter(doc_type=VehicleDocument.DocType.VIGNETTE).delete()
    call_command("init_mvp")

    ins.refresh_from_db()
    assert ins.notes == "[FICTIF] Modifié manuellement par test"
    assert veh.documents.filter(doc_type=VehicleDocument.DocType.VIGNETTE).exists()
    assert VehicleDocument.objects.count() == 80
    assert compute_vehicle_compliance_summary(veh)["overall_status"] == "COMPLIANT"
