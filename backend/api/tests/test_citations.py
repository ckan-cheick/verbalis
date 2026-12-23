"""The notice of infringement that follows a validation."""

from __future__ import annotations

import hashlib
import io
from smtplib import SMTPServerDisconnected

import pytest
from botocore.exceptions import EndpointConnectionError
from django.core import mail
from django.utils import timezone
from PIL import Image

from audit.models import AuditLog
from audit.services import verify_audit_chain
from cameras.models import InfractionType
from dossiers import citations, exports
from dossiers.citation_pdf import build_citation_pdf
from dossiers.minio_client import ensure_worm_bucket, get_s3_client, verify_object_integrity
from dossiers.models import Citation, Dossier, EvidenceFile, VideoJob
from registry.models import SyntheticOwner, SyntheticVehicle, VehicleDocument

from test_admin import _client, geo  # noqa: F401

pytestmark = pytest.mark.django_db
VALIDATE = {"outcome": "VALIDATED", "reason_code": "INFRACTION_CONFIRMED"}


@pytest.fixture
def agent():
    return _client("agt", "AGENT")


@pytest.fixture
def vehicle():
    ensure_worm_bucket()
    owner = SyntheticOwner.objects.create(
        full_name="[FICTIF] Awa Traoré", address="Rue 12", commune="Commune IV", phone_synthetic="0", email="awa@example.com"
    )
    return SyntheticVehicle.objects.create(plate_number="AB 412 CD", brand_model="Moto 110", color="Rouge", owner=owner)


@pytest.fixture
def smtp(settings):
    settings.EMAIL_HOST = "smtp.test"


@pytest.fixture
def make(geo, vehicle):  # noqa: F811
    job = VideoJob.objects.create(camera=geo["camera"], source_filename="a.mp4", video_path="/a.mp4")
    kind = InfractionType.objects.create(
        code="NO_HELMET_MOTO", label="Absence de casque sur moto", short_label="Casque",
        category_group="SECURITE_USAGER", fine_amount_fcfa=6000,
    )

    def build(reference="DOS-1", **values):
        return Dossier.objects.create(
            **{
                "reference": reference, "video_job": job, "camera": geo["camera"], "infraction_type": kind,
                "event_timestamp": timezone.now(), "plate_normalized": "AB412CD", "matched_vehicle": vehicle,
                "plate_match_status": "EXACT", **values,
            }
        )

    return build


def _decide(client, dossier, **data):
    return client.post(f"/api/dossiers/{dossier.id}/decide/", {**VALIDATE, **data}, format="json")


def test_validating_creates_and_sends_the_notice(agent, make, smtp):
    dossier = make()
    data = _decide(agent[0], dossier).data
    assert data["status"] == "VALIDATED"
    year = timezone.localdate().year
    assert (data["citation"]["number"], data["citation"]["amount_fcfa"]) == (f"AV-ML-{year}-000001", 6000)
    assert (data["citation"]["sent_to"], data["citation"]["send_error"]) == ("awa@example.com", "")

    message = mail.outbox[0]
    name, content, mimetype = message.attachments[0]
    assert (message.to, name, mimetype) == (["awa@example.com"], f"AV-ML-{year}-000001.pdf", "application/pdf")
    assert "AB 412 CD" in message.body and content.startswith(b"%PDF")

    # The PDF is kept like the evidence: fingerprint, lock, and the link of the page.
    stored = Citation.objects.get().document
    assert stored.sha256 == hashlib.sha256(content).hexdigest()
    check = verify_object_integrity(stored)
    assert check["sha256_match"] and check["locked"]
    opened = agent[0].get(data["citation"]["pdf_url"])
    assert opened.status_code == 200 and opened["Content-Type"] == "application/pdf"
    assert AuditLog.objects.filter(action__in=["CITATION_ISSUED", "CITATION_SENT"]).count() == 2
    assert verify_audit_chain()["valid"]

    assert _decide(agent[0], make("DOS-2")).data["citation"]["number"].endswith("-000002")


def test_no_notice_without_a_final_validation(agent, make):
    assert _decide(agent[0], make(), outcome="REJECTED", reason_detail="Casque porté").data["citation"] is None
    waiting = _decide(agent[0], make("DOS-2", requires_supervision=True)).data
    assert (waiting["status"], waiting["citation"]) == ("PENDING_SUPERVISION", None)
    assert agent[0].post(f"/api/dossiers/{waiting['id']}/citation/").status_code == 409
    supervisor = _client("sup", "SUPERVISOR")[0]
    done = supervisor.post(f"/api/dossiers/{waiting['id']}/supervise/", VALIDATE, format="json").data
    assert done["citation"]["number"]
    assert Citation.objects.count() == 1


def test_an_unsure_owner_is_never_cited(agent, make, vehicle):
    fuzzy = _decide(agent[0], make(plate_match_status="FUZZY", plate_normalized="AB4I2CD")).data
    assert fuzzy["status"] == "VALIDATED" and fuzzy["citation"] is None
    assert "propriétaire est inconnu" in fuzzy["citation_blocker"]

    # Added to the register after the decision: the notice can then be asked for.
    unknown = make("DOS-2", plate_match_status="NOT_FOUND", plate_normalized="ZZ999XX", matched_vehicle=None)
    url = f"/api/dossiers/{unknown.id}/citation/"
    assert _decide(agent[0], unknown).data["citation"] is None
    assert agent[0].post(url).status_code == 409
    SyntheticVehicle.objects.create(plate_number="ZZ 999 XX", brand_model="Moto", color="Noir", owner=vehicle.owner)
    assert agent[0].post(url).data["citation"]["number"]

    VehicleDocument.objects.create(vehicle=vehicle, doc_type="REGISTRATION_CARD", admin_status="STOLEN")
    assert "volé" in _decide(agent[0], make("DOS-3")).data["citation_blocker"]


def test_what_prevents_the_sending_is_shown_and_can_be_retried(agent, make, vehicle, settings, monkeypatch):
    dossier = make()
    assert "pas configuré" in _decide(agent[0], dossier).data["citation"]["send_error"]
    url = f"/api/dossiers/{dossier.id}/citation/"
    settings.EMAIL_HOST = "smtp.test"

    SyntheticOwner.objects.update(email="")
    assert "adresse e-mail" in agent[0].post(url).data["citation"]["send_error"]
    SyntheticOwner.objects.update(email="awa@example.com")

    def broken(self):
        raise SMTPServerDisconnected("down")

    with monkeypatch.context() as patch:
        patch.setattr(citations.EmailMessage, "send", broken)
        failed = agent[0].post(url).data["citation"]
    assert failed["sent_at"] is None and "Réessayez" in failed["send_error"]
    assert mail.outbox == []

    sent = agent[0].post(url).data["citation"]
    assert sent["sent_at"] and sent["send_error"] == ""
    assert (Citation.objects.count(), len(mail.outbox)) == (1, 1)


def test_a_storage_failure_keeps_the_decision(agent, make, monkeypatch):
    dossier = make()

    def down():
        raise EndpointConnectionError(endpoint_url="http://minio")

    with monkeypatch.context() as patch:
        patch.setattr(citations, "get_s3_client", down)
        data = _decide(agent[0], dossier).data
        assert (data["status"], data["citation"], data["citation_blocker"]) == ("VALIDATED", None, None)
        assert agent[0].post(f"/api/dossiers/{dossier.id}/citation/").status_code == 503
    assert not EvidenceFile.objects.exists()
    assert agent[0].post(f"/api/dossiers/{dossier.id}/citation/").data["citation"]["number"]


def test_only_those_who_decide_can_send(make, agent):
    from accounts.models import Permission, Role

    role = Role.objects.create(code="LECTEUR", name="Lecteur")
    role.permissions.set(Permission.objects.filter(code="dossiers:view"))
    dossier = make()
    _decide(agent[0], dossier)
    reader = _client("lec", "LECTEUR")[0]
    assert reader.post(f"/api/dossiers/{dossier.id}/citation/").status_code == 403
    assert reader.get(f"/api/dossiers/{dossier.id}/").data["citation"]["number"]


def test_the_pdf_holds_two_pages_with_or_without_pictures(agent, make, monkeypatch):
    dossier = make()
    for kind in ("CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "RIDER_CROP", "PLATE_CROP"):
        EvidenceFile.objects.create(
            dossier=dossier, kind=kind, object_key=kind, content_type="image/jpeg", sha256="a" * 64
        )
    _decide(agent[0], dossier, plate_correction="AB 412 CD")
    citation = Citation.objects.get()
    citation.recipient_name = "[FICTIF] Ŋɔlɔ <Traoré> & Fils " * 4  # rare letters, markup, a long name
    citation.recipient_address = "Quartier très long, " * 15
    picture = io.BytesIO()
    Image.new("RGB", (640, 360), "red").save(picture, "JPEG")
    for data in (picture.getvalue(), None, b"not a picture"):
        monkeypatch.setattr(exports, "_fetch_evidence_bytes", lambda _file, data=data: data)
        pdf = build_citation_pdf(citation)
        assert pdf.startswith(b"%PDF") and pdf.count(b"/Type /Page\n") == 2


def test_the_administrator_sets_the_amount(make):
    make()
    client = _client("adm", "ADMIN")[0]
    kind = InfractionType.objects.get(code="NO_HELMET_MOTO")
    url = f"/api/infraction-types/{kind.pk}/"
    assert client.patch(url, {"fine_amount_fcfa": 3000}, format="json").data["fine_amount_fcfa"] == 3000
    assert client.patch(url, {"fine_amount_fcfa": -1}, format="json").status_code == 400
    assert client.patch(url, {"fine_amount_fcfa": None}, format="json").data["fine_amount_fcfa"] is None
