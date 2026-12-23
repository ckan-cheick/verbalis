"""From a validated dossier to the notice of infringement its owner receives."""

from __future__ import annotations

import base64
import hashlib
import logging
from smtplib import SMTPException
from typing import Optional

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.core.mail import EmailMessage
from django.db import connection, transaction
from django.http import Http404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission
from audit.services import get_client_ip, record_audit
from registry.models import VehicleDocument
from registry.services import lookup_plate

from .citation_pdf import build_citation_pdf
from .minio_client import get_s3_client
from .models import Citation, Dossier, EvidenceFile

logger = logging.getLogger(__name__)

NUMBERING_LOCK = 7_402_026  # any fixed number: one notice is numbered at a time


def citation_blocker(dossier: Dossier) -> Optional[str]:
    """Why this dossier cannot give a notice, or None."""
    if dossier.status != Dossier.Status.VALIDATED:
        return "Le dossier n'est pas encore validé."
    if dossier.evidence_purged_at:
        return "Les preuves ont été supprimées à la fin de leur durée de conservation."
    if dossier.matched_vehicle is None or dossier.plate_match_status != Dossier.MatchStatus.EXACT:
        return "La plaque ne correspond exactement à aucun véhicule du registre : le propriétaire est inconnu."
    stolen = VehicleDocument.AdminStatus.STOLEN
    if any(document.admin_status == stolen for document in dossier.matched_vehicle.documents.all()):
        return "Ce véhicule est signalé volé : son propriétaire ne peut pas être verbalisé."
    return None


def _next_number() -> str:
    prefix = f"AV-ML-{timezone.localdate().year}-"
    last = Citation.objects.filter(number__startswith=prefix).order_by("-number").first()
    return f"{prefix}{int(last.number.rsplit('-', 1)[1]) + 1 if last else 1:06d}"


def issue_citation(dossier_id, actor, ip_address: Optional[str] = None) -> Optional[Citation]:
    """
    Create the notice of a validated dossier, once. Its PDF is locked and kept with the evidence.
    None when the dossier does not allow it or the storage does not answer: it can be asked again.
    """
    try:
        with transaction.atomic():
            dossier = Dossier.objects.select_for_update().get(pk=dossier_id)
            existing = Citation.objects.filter(dossier=dossier).first()
            if existing or citation_blocker(dossier):
                return existing
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [NUMBERING_LOCK])

            infraction, owner = dossier.infraction_type, dossier.matched_vehicle.owner
            citation = Citation(
                dossier=dossier,
                number=_next_number(),
                issued_by=actor,
                issued_at=timezone.now(),
                amount_fcfa=infraction.fine_amount_fcfa if infraction else None,
                recipient_name=owner.full_name,
                recipient_address=f"{owner.address}, {owner.commune}",
                plate_number=dossier.matched_vehicle.plate_number,
            )
            pdf = build_citation_pdf(citation)
            key = f"dossiers/{dossier.id}/{citation.number}.pdf"
            get_s3_client().put_object(
                Bucket=settings.MINIO_BUCKET,
                Key=key,
                Body=pdf,
                ContentType="application/pdf",
                ContentMD5=base64.b64encode(hashlib.md5(pdf).digest()).decode(),
                ObjectLockMode="GOVERNANCE",
                ObjectLockRetainUntilDate=dossier.expires_at,
            )
            citation.document = EvidenceFile.objects.create(
                dossier=dossier,
                kind=EvidenceFile.Kind.CITATION_PDF,
                bucket=settings.MINIO_BUCKET,
                object_key=key,
                content_type="application/pdf",
                size_bytes=len(pdf),
                sha256=hashlib.sha256(pdf).hexdigest(),
                retain_until=dossier.expires_at,
            )
            citation.save()
            record_audit(
                action="CITATION_ISSUED",
                actor=actor,
                target_type="DOSSIER",
                target_id=str(dossier.id),
                reason=f"Avis de contravention {citation.number} créé pour le véhicule {citation.plate_number}",
                metadata={
                    "reference": dossier.reference,
                    "number": citation.number,
                    "amount_fcfa": citation.amount_fcfa,
                    "sha256": citation.document.sha256,
                },
                ip_address=ip_address,
            )
            return citation
    except (BotoCoreError, ClientError) as exc:
        logger.error("Avis non créé pour le dossier %s : %s", dossier_id, exc)
        return None


def _message(citation: Citation) -> str:
    dossier = citation.dossier
    label = dossier.infraction_type.label if dossier.infraction_type else dossier.get_category_display()
    seen_at = timezone.localtime(dossier.event_timestamp)
    lines = [
        "Bonjour,",
        "",
        f"Une infraction a été constatée avec votre véhicule immatriculé {citation.plate_number}.",
        "",
        f"Infraction : {label}",
        f"Date : {seen_at:%d/%m/%Y à %H:%M}",
        f"Lieu : {dossier.camera.address_label}",
        f"Avis n° : {citation.number}",
        "",
        "L'avis complet et les photos sont dans le fichier PDF joint.",
    ]
    if settings.CITATION_CONTACT:
        lines += ["", f"Pour toute question ou contestation : {settings.CITATION_CONTACT}"]
    if dossier.matched_vehicle is None or dossier.matched_vehicle.is_synthetic:
        lines += ["", "DÉMONSTRATION : données fictives, sans valeur légale."]
    return "\n".join([*lines, "", settings.CITATION_ISSUER])


def send_citation(citation: Citation, actor, ip_address: Optional[str] = None) -> bool:
    """Send the notice by e-mail. What prevented it is kept on the notice, to be shown and tried again."""
    vehicle = citation.dossier.matched_vehicle
    email = vehicle.owner.email if vehicle else ""
    problem = ""
    if not email:
        problem = "Le propriétaire n'a pas d'adresse e-mail dans le registre."
    elif not settings.EMAIL_HOST:
        problem = "L'envoi d'e-mails n'est pas configuré sur le serveur."
    else:
        try:
            stored = get_s3_client().get_object(Bucket=citation.document.bucket, Key=citation.document.object_key)
            pdf = stored["Body"].read()
            if hashlib.sha256(pdf).hexdigest() != citation.document.sha256:
                problem = "Le PDF ne correspond plus à son empreinte d'origine : il n'a pas été envoyé."
            else:
                message = EmailMessage(
                    f"Avis de contravention {citation.number}", _message(citation), settings.DEFAULT_FROM_EMAIL, [email]
                )
                message.attach(f"{citation.number}.pdf", pdf, "application/pdf")
                message.send()
        except (BotoCoreError, ClientError, SMTPException, OSError) as exc:
            logger.error("Avis %s non envoyé : %s", citation.number, exc)
            problem = "Le serveur d'e-mails ou de fichiers n'a pas répondu. Réessayez plus tard."

    citation.send_error = problem
    if not problem:
        citation.sent_at, citation.sent_to = timezone.now(), email
    citation.save(update_fields=["send_error", "sent_at", "sent_to"])
    record_audit(
        action="CITATION_SEND_FAILED" if problem else "CITATION_SENT",
        actor=actor,
        target_type="DOSSIER",
        target_id=str(citation.dossier_id),
        reason=f"Avis {citation.number} : {problem or 'envoyé par e-mail au propriétaire'}",
        metadata={"reference": citation.dossier.reference, "number": citation.number},
        ip_address=ip_address,
    )
    return not problem


def cite(dossier_id, actor, ip_address: Optional[str] = None) -> Optional[Citation]:
    """What follows a validation: the notice is created, then sent if it can be."""
    citation = issue_citation(dossier_id, actor, ip_address)
    if citation:
        send_citation(citation, actor, ip_address)
    return citation


class DossierCitationView(APIView):
    """Create the notice that could not be created at the validation, or send it (again)."""

    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:decide")]

    def post(self, request, dossier_id):
        from .views import dossier_detail_response

        dossier = Dossier.objects.filter(pk=dossier_id).first()
        if dossier is None:
            raise Http404
        existing = Citation.objects.filter(dossier=dossier).exists()
        if existing and dossier.evidence_purged_at:
            return Response(
                {"detail": "L'avis a été supprimé à la fin de sa durée de conservation."},
                status=status.HTTP_409_CONFLICT,
            )
        if not existing:
            if dossier.status == Dossier.Status.VALIDATED and dossier.plate_match_status != Dossier.MatchStatus.EXACT:
                # The vehicle may have been added to the register since the decision.
                match, vehicle, distance = lookup_plate(dossier.display_plate)
                if match == Dossier.MatchStatus.EXACT:
                    dossier.plate_match_status, dossier.matched_vehicle = match, vehicle
                    dossier.plate_edit_distance = distance
                    dossier.save(update_fields=["plate_match_status", "matched_vehicle", "plate_edit_distance"])
            blocker = citation_blocker(dossier)
            if blocker:
                return Response({"detail": blocker}, status=status.HTTP_409_CONFLICT)
        if cite(dossier.pk, request.user, get_client_ip(request)) is None:
            return Response(
                {"detail": "Le stockage des preuves n'a pas répondu. Réessayez dans un instant."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return dossier_detail_response(request, dossier.pk)
