from __future__ import annotations

import math
import random
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from pathlib import Path

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.db.models import Avg, Count, F, Q, Value
from django.db.models.functions import Coalesce, NullIf
from django.http import HttpResponse, StreamingHttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, IsWorkerToken, RequirePermission
from audit.models import AuditLog
from audit.services import get_client_ip, record_audit
from cameras.ai_status import watched_codes
from cameras.models import Camera, InfractionType
from registry.models import normalize_plate
from registry.services import lookup_plate

from .citations import cite
from .minio_client import get_s3_client, stream_object, verify_object_integrity
from .models import (
    Decision,
    Dossier,
    EvaluationConditionMetric,
    EvaluationRun,
    EvidenceFile,
    VideoJob,
)
from .retention import align_evidence_lock
from .serializers import (
    MEDIA_SIGNER_SALT,
    DecisionInputSerializer,
    DecisionSerializer,
    DossierDetailSerializer,
    DossierListSerializer,
    EvaluationRunSerializer,
    VideoJobSerializer,
    verify_signed_evidence_token,
)


def _next_dossier_reference() -> str:
    year = timezone.now().year
    prefix = f"DOS-ML-{year}-"
    with transaction.atomic():
        last = (
            Dossier.objects.select_for_update()
            .filter(reference__startswith=prefix)
            .order_by("-reference")
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.reference.split("-")[-1]) + 1
            except ValueError:
                seq = Dossier.objects.count() + 1
        return f"{prefix}{seq:05d}"


def _evaluate_supervision_flag(
    helmet_score: float,
    plate_ocr_score: float,
    plate_match_status: str,
    infraction_type: InfractionType | None = None,
) -> tuple[bool, str]:
    reasons = []
    # The threshold set in the administration wins; the environment value is the fallback.
    confidence_min = (
        infraction_type.default_supervision_threshold
        if infraction_type is not None
        else settings.SUPERVISION_CONFIDENCE_THRESHOLD
    )
    if helmet_score < confidence_min:
        label = infraction_type.short_label if infraction_type else "détection"
        reasons.append(f"Score IA ({label}) incertain ({helmet_score:.2f} < {confidence_min:.2f})")
    if plate_ocr_score > 0 and plate_ocr_score < settings.SUPERVISION_OCR_THRESHOLD:
        reasons.append(
            f"Confiance OCR faible ({plate_ocr_score:.2f} < {settings.SUPERVISION_OCR_THRESHOLD:.2f})"
        )
    if plate_match_status == "FUZZY":
        reasons.append("Correspondance de plaque approchée (OCR)")
    if not reasons and random.random() < settings.SUPERVISION_QA_SAMPLE_RATE:
        reasons.append("Échantillonnage aléatoire contrôle qualité (QA)")
    return (len(reasons) > 0, " • ".join(reasons))


PURGED_EVIDENCE = {
    "detail": (
        "Les preuves de ce dossier ont été supprimées à la fin de leur durée de conservation : "
        "il ne peut plus être que rejeté."
    )
}


DOSSIER_ORDERS = {
    "event_timestamp": F("event_timestamp"),
    "created_at": F("created_at"),
    "reference": F("reference"),
    "helmet_no_helmet_score": F("helmet_no_helmet_score"),
    "status": F("status"),
    "place": Coalesce("camera__site__name", "camera__name"),
    # Same choice as Dossier.display_plate.
    "plate": Coalesce(
        NullIf("plate_corrected", Value("")),
        NullIf("plate_normalized", Value("")),
        NullIf("plate_raw_ocr", Value("")),
        Value("INCONNUE"),
    ),
}


def filter_dossiers_queryset(request, any_status: bool = False):
    qs = (
        Dossier.objects.select_related(
            "camera",
            "camera__site",
            "camera__site__region",
            "camera__site__circonscription",
            "infraction_type",
            "matched_vehicle",
            "matched_vehicle__owner",
            "video_job",
        )
        .prefetch_related(
            "evidence_files",
            "decisions",
            "decisions__decided_by",
            "matched_vehicle__documents",
        )
        .all()
    )
    status_filter = (request.query_params.get("status") or "").strip()
    camera_id = (request.query_params.get("camera") or "").strip()
    region_filter = (request.query_params.get("region") or "").strip()
    site_filter = (request.query_params.get("site") or "").strip()
    category_filter = (request.query_params.get("category") or "").strip()
    q = (request.query_params.get("q") or "").strip()
    min_score = request.query_params.get("min_score")
    max_score = request.query_params.get("max_score")
    req_sup = request.query_params.get("requires_supervision")

    if status_filter and status_filter != "ALL" and not any_status:
        qs = qs.filter(status=status_filter)
    if camera_id and camera_id != "ALL":
        qs = qs.filter(Q(camera__id=camera_id) if camera_id.isdigit() else Q(camera__code=camera_id))
    if region_filter and region_filter != "ALL":
        qs = qs.filter(camera__site__region__pcode=region_filter.upper())
    if site_filter and site_filter != "ALL":
        qs = qs.filter(camera__site__code=site_filter)
    if category_filter and category_filter != "ALL":
        qs = qs.filter(Q(category=category_filter) | Q(infraction_type__code=category_filter))
    # Every word must be found somewhere, accents or not: "sekou bamako" finds Sékou at Bamako.
    for word in q.split():
        match = (
            Q(reference__icontains=word)
            | Q(plate_raw_ocr__icontains=word)
            | Q(plate_corrected__icontains=word)
            | Q(camera__code__icontains=word)
            | Q(camera__name__unaccent__icontains=word)
            | Q(camera__site__name__unaccent__icontains=word)
            | Q(matched_vehicle__owner__full_name__unaccent__icontains=word)
        )
        norm = normalize_plate(word)
        if norm:
            match |= Q(plate_normalized__icontains=norm) | Q(plate_corrected__icontains=norm)
        qs = qs.filter(match)
    if min_score not in (None, ""):
        try:
            qs = qs.filter(helmet_no_helmet_score__gte=float(min_score))
        except ValueError:
            pass
    if max_score not in (None, ""):
        try:
            qs = qs.filter(helmet_no_helmet_score__lte=float(max_score))
        except ValueError:
            pass
    if req_sup in ("true", "1"):
        qs = qs.filter(requires_supervision=True)

    ordering = request.query_params.get("ordering", "")
    column = DOSSIER_ORDERS.get(ordering.removeprefix("-"))
    if column is None:
        ordering, column = "-event_timestamp", F("event_timestamp")
    # The id settles ties, so that no dossier is skipped or repeated from one page to the next.
    return qs.order_by(column.desc() if ordering.startswith("-") else column.asc(), "id")


def _page_number(request, name: str, default: int, maximum: int) -> int:
    try:
        return min(max(int(request.query_params.get(name, default)), 1), maximum)
    except ValueError:
        return default


class DossierListView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:view")]

    def get(self, request):
        qs = filter_dossiers_queryset(request)
        page_size = _page_number(request, "page_size", 20, 100)
        count = qs.count()
        # A page emptied since it was displayed falls back to the last one.
        page = _page_number(request, "page", 1, max(1, math.ceil(count / page_size)))
        # For the status tabs: same filters, every status.
        by_status = dict(
            filter_dossiers_queryset(request, any_status=True)
            .order_by()
            .values_list("status")
            .annotate(total=Count("id"))
        )
        kpi_counts = Dossier.objects.aggregate(
            total=Count("id"),
            to_review=Count("id", filter=Q(status="TO_REVIEW")),
            pending_supervision=Count("id", filter=Q(status="PENDING_SUPERVISION")),
            validated=Count("id", filter=Q(status="VALIDATED")),
            rejected=Count("id", filter=Q(status="REJECTED")),
        )
        rows = qs[(page - 1) * page_size : page * page_size]
        serializer = DossierListSerializer(rows, many=True, context={"request": request})
        return Response(
            {
                "kpis": kpi_counts,
                "count": count,
                "page": page,
                "page_size": page_size,
                "status_counts": {
                    "ALL": sum(by_status.values()),
                    **{value: by_status.get(value, 0) for value in Dossier.Status.values},
                },
                "results": serializer.data,
            }
        )


class DossierDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:view")]

    def get(self, request, dossier_id):
        dossier = (
            Dossier.objects.select_related(
                "camera",
                "camera__zone",
                "camera__site",
                "camera__site__region",
                "camera__site__circonscription",
                "infraction_type",
                "matched_vehicle",
                "matched_vehicle__owner",
                "video_job",
            )
            .prefetch_related(
                "evidence_files",
                "decisions",
                "decisions__decided_by",
                "matched_vehicle__documents",
            )
            .filter(id=dossier_id)
            .first()
        )
        if dossier is None:
            return Response({"detail": "Dossier introuvable."}, status=status.HTTP_404_NOT_FOUND)

        record_audit(
            action="DOSSIER_VIEWED",
            actor=request.user,
            target_type="DOSSIER",
            target_id=str(dossier.id),
            reason=f"Consultation du dossier {dossier.reference}",
            metadata={"reference": dossier.reference, "status": dossier.status},
            ip_address=get_client_ip(request),
        )
        audit_logs = AuditLog.objects.filter(target_id=str(dossier.id)).order_by("-sequence_number")[:50]
        serializer = DossierDetailSerializer(
            dossier, context={"request": request, "audit_logs": audit_logs}
        )
        return Response(serializer.data)


def dossier_detail_response(request, dossier_id) -> Response:
    """The dossier as the page shows it, after a change."""
    dossier = (
        Dossier.objects.select_related(
            "camera",
            "camera__zone",
            "camera__site",
            "camera__site__region",
            "camera__site__circonscription",
            "infraction_type",
            "matched_vehicle",
            "matched_vehicle__owner",
            "video_job",
            "citation",
        )
        .prefetch_related("evidence_files", "decisions", "decisions__decided_by", "matched_vehicle__documents")
        .get(id=dossier_id)
    )
    audit_logs = AuditLog.objects.filter(target_id=str(dossier.id)).order_by("-sequence_number")[:50]
    return Response(DossierDetailSerializer(dossier, context={"request": request, "audit_logs": audit_logs}).data)


class DossierDecideView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:decide")]

    def post(self, request, dossier_id):
        dossier = Dossier.objects.filter(id=dossier_id).first()
        if dossier is None:
            return Response({"detail": "Dossier introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if dossier.status not in (Dossier.Status.TO_REVIEW,):
            return Response(
                {
                    "detail": (
                        f"Ce dossier est au statut « {dossier.get_status_display()} ». "
                        "Utilisez l'endpoint de supervision pour une seconde validation."
                    )
                },
                status=status.HTTP_409_CONFLICT,
            )

        serializer = DecisionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        outcome = serializer.validated_data["outcome"]
        if dossier.evidence_purged_at and outcome != "REJECTED":
            return Response(PURGED_EVIDENCE, status=status.HTTP_409_CONFLICT)
        reason_code = serializer.validated_data["reason_code"]
        reason_detail = serializer.validated_data.get("reason_detail", "").strip()
        plate_correction = serializer.validated_data.get("plate_correction", "").strip().upper()
        ip = get_client_ip(request)

        with transaction.atomic():
            if plate_correction and (
                normalize_plate(plate_correction)
                != normalize_plate(dossier.plate_corrected or dossier.plate_normalized)
                or dossier.plate_match_status == Dossier.MatchStatus.FUZZY
            ):
                old_plate = dossier.display_plate
                dossier.plate_corrected = plate_correction
                match_status, vehicle, dist = lookup_plate(plate_correction)
                dossier.plate_match_status = match_status
                dossier.matched_vehicle = vehicle
                dossier.plate_edit_distance = dist
                record_audit(
                    action="PLATE_CORRECTED",
                    actor=request.user,
                    target_type="DOSSIER",
                    target_id=str(dossier.id),
                    reason=f"Correction manuelle de la plaque : {old_plate} -> {plate_correction}",
                    metadata={
                        "reference": dossier.reference,
                        "old_plate": old_plate,
                        "new_plate": plate_correction,
                        "match_status": match_status,
                    },
                    ip_address=ip,
                )

            decision = Decision.objects.create(
                dossier=dossier,
                stage=Decision.Stage.AGENT_REVIEW,
                outcome=outcome,
                reason_code=reason_code,
                reason_detail=reason_detail,
                plate_correction=plate_correction,
                decided_by=request.user,
            )

            # Route to supervision when escalated OR when AI confidence/QA flagged it on a validation
            if outcome == "ESCALATED":
                dossier.status = Dossier.Status.PENDING_SUPERVISION
                dossier.requires_supervision = True
                dossier.supervision_reason = reason_detail or "Escalade manuelle par l'agent"
            elif outcome == "VALIDATED" and dossier.requires_supervision:
                dossier.status = Dossier.Status.PENDING_SUPERVISION
                if not dossier.supervision_reason:
                    dossier.supervision_reason = "Seconde validation requise (contrôle qualité)"
            elif outcome == "VALIDATED":
                dossier.status = Dossier.Status.VALIDATED
                dossier.expires_at = timezone.now() + timedelta(days=settings.RETENTION_DAYS_VALIDATED)
            else:
                dossier.status = Dossier.Status.REJECTED
                dossier.expires_at = timezone.now() + timedelta(days=settings.RETENTION_DAYS_REJECTED)

            dossier.save()
            record_audit(
                action=f"DOSSIER_{outcome}",
                actor=request.user,
                target_type="DOSSIER",
                target_id=str(dossier.id),
                reason=f"[{decision.get_reason_code_display()}] {reason_detail}".strip(),
                metadata={
                    "reference": dossier.reference,
                    "stage": decision.stage,
                    "outcome": outcome,
                    "reason_code": reason_code,
                    "new_status": dossier.status,
                    "plate_correction": plate_correction,
                },
                ip_address=ip,
            )

        if dossier.status in (Dossier.Status.VALIDATED, Dossier.Status.REJECTED):
            align_evidence_lock(dossier)
        if dossier.status == Dossier.Status.VALIDATED:
            cite(dossier.id, request.user, ip)
        return dossier_detail_response(request, dossier.id)


class DossierSuperviseView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:supervise")]

    def post(self, request, dossier_id):
        dossier = Dossier.objects.prefetch_related("decisions").filter(id=dossier_id).first()
        if dossier is None:
            return Response({"detail": "Dossier introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if dossier.status != Dossier.Status.PENDING_SUPERVISION:
            return Response(
                {"detail": "Ce dossier n'est pas en attente de supervision."},
                status=status.HTTP_409_CONFLICT,
            )

        # Enforce strict 4-eyes principle: supervisor cannot second-validate their own decision
        initial_decision = (
            dossier.decisions.filter(stage=Decision.Stage.AGENT_REVIEW)
            .order_by("-created_at")
            .first()
        )
        if initial_decision and initial_decision.decided_by_id == request.user.pk:
            record_audit(
                action="SUPERVISION_4EYES_BLOCKED",
                actor=request.user,
                target_type="DOSSIER",
                target_id=str(dossier.id),
                reason="Tentative bloquée : le principe des 4 yeux interdit au même agent de réaliser la seconde validation.",
                metadata={"reference": dossier.reference},
                ip_address=get_client_ip(request),
            )
            return Response(
                {
                    "detail": (
                        "Principe des 4 yeux : vous avez effectué le premier examen de ce dossier. "
                        "Un autre superviseur ou administrateur doit réaliser la seconde validation."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = DecisionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        outcome = serializer.validated_data["outcome"]
        if outcome not in ("VALIDATED", "REJECTED"):
            return Response(
                {"detail": "La supervision doit trancher par VALIDATED ou REJECTED."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if dossier.evidence_purged_at and outcome != "REJECTED":
            return Response(PURGED_EVIDENCE, status=status.HTTP_409_CONFLICT)
        reason_code = serializer.validated_data["reason_code"]
        reason_detail = serializer.validated_data.get("reason_detail", "").strip()
        plate_correction = serializer.validated_data.get("plate_correction", "").strip().upper()
        ip = get_client_ip(request)

        with transaction.atomic():
            if plate_correction:
                dossier.plate_corrected = plate_correction
                match_status, vehicle, dist = lookup_plate(plate_correction)
                dossier.plate_match_status = match_status
                dossier.matched_vehicle = vehicle
                dossier.plate_edit_distance = dist

            decision = Decision.objects.create(
                dossier=dossier,
                stage=Decision.Stage.SUPERVISOR_REVIEW,
                outcome=outcome,
                reason_code=reason_code,
                reason_detail=reason_detail,
                plate_correction=plate_correction,
                decided_by=request.user,
            )
            dossier.status = (
                Dossier.Status.VALIDATED if outcome == "VALIDATED" else Dossier.Status.REJECTED
            )
            dossier.expires_at = timezone.now() + timedelta(
                days=settings.RETENTION_DAYS_VALIDATED
                if outcome == "VALIDATED"
                else settings.RETENTION_DAYS_REJECTED
            )
            dossier.save()

            record_audit(
                action="SUPERVISION_REVIEWED",
                actor=request.user,
                target_type="DOSSIER",
                target_id=str(dossier.id),
                reason=f"[{decision.get_reason_code_display()}] {reason_detail}".strip(),
                metadata={
                    "reference": dossier.reference,
                    "outcome": outcome,
                    "reason_code": reason_code,
                    "new_status": dossier.status,
                    "initial_actor": initial_decision.decided_by.username if initial_decision else None,
                    "agreed_with_agent": (
                        initial_decision.outcome == outcome if initial_decision else None
                    ),
                },
                ip_address=ip,
            )

        align_evidence_lock(dossier)
        if dossier.status == Dossier.Status.VALIDATED:
            cite(dossier.id, request.user, ip)
        return dossier_detail_response(request, dossier.id)


class DossierVerifyIntegrityView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:verify_integrity")]

    def post(self, request, dossier_id):
        dossier = Dossier.objects.prefetch_related("evidence_files").filter(id=dossier_id).first()
        if dossier is None:
            return Response({"detail": "Dossier introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if dossier.evidence_purged_at:
            return Response(
                {"detail": "Les preuves de ce dossier ont été supprimées à la fin de leur durée de conservation."},
                status=status.HTTP_409_CONFLICT,
            )

        results = [verify_object_integrity(ev) for ev in dossier.evidence_files.all()]
        all_ok = bool(results) and all(r["sha256_match"] for r in results)
        all_locked = bool(results) and all(r["locked"] for r in results)

        record_audit(
            action="INTEGRITY_VERIFIED",
            actor=request.user,
            target_type="DOSSIER",
            target_id=str(dossier.id),
            reason=f"Vérification SHA-256 & Object Lock : {'INTÈGRE' if all_ok else 'ALERTE'} ({len(results)} fichiers)",
            metadata={"reference": dossier.reference, "all_ok": all_ok, "all_locked": all_locked},
            ip_address=get_client_ip(request),
        )
        return Response(
            {
                "dossier_id": str(dossier.id),
                "reference": dossier.reference,
                "all_ok": all_ok,
                "all_locked": all_locked,
                "checked_at": timezone.now().isoformat(),
                "files": results,
            }
        )


class EvidenceStreamView(APIView):
    """
    Signed-URL streaming endpoint (valid 30-60 min, deterministic per window)
    supporting HEAD and HTTP Range (206 Partial Content).
    """

    permission_classes = [AllowAny]

    def _resolve_target(self, request, item_id):
        sig = request.query_params.get("sig", "")
        if not sig:
            return None, Response({"detail": "Signature requise."}, status=status.HTTP_403_FORBIDDEN)
        try:
            scope = verify_signed_evidence_token(sig, str(item_id))
        except signing.SignatureExpired:
            return None, Response({"detail": "Lien signé expiré."}, status=status.HTTP_403_FORBIDDEN)
        except signing.BadSignature:
            return None, Response({"detail": "Signature invalide."}, status=status.HTTP_403_FORBIDDEN)

        if scope == "job_annotated":
            job = VideoJob.objects.filter(id=item_id).first()
            if not job or not job.annotated_video_key:
                return None, HttpResponse(status=404)
            return (settings.MINIO_BUCKET, job.annotated_video_key, "video/mp4", job.annotated_video_sha256 or ""), None

        ev = EvidenceFile.objects.filter(id=item_id).first()
        if not ev:
            return None, HttpResponse(status=404)
        return (ev.bucket, ev.object_key, ev.content_type, ev.sha256 or ""), None

    def head(self, request, item_id):
        resolved, err = self._resolve_target(request, item_id)
        if err is not None:
            return err
        bucket, key, fallback_ct, sha256 = resolved
        try:
            meta = get_s3_client().head_object(Bucket=bucket, Key=key)
        except Exception as exc:
            return Response(
                {"detail": f"Objet preuve indisponible: {exc}"},
                status=status.HTTP_404_NOT_FOUND,
            )
        resp = HttpResponse(status=200, content_type=meta.get("ContentType") or fallback_ct)
        resp["Accept-Ranges"] = "bytes"
        resp["Content-Length"] = str(int(meta["ContentLength"]))
        resp["Cache-Control"] = "private, max-age=1800"
        if sha256:
            resp["ETag"] = f'"{sha256}"'
        return resp

    def get(self, request, item_id):
        resolved, err = self._resolve_target(request, item_id)
        if err is not None:
            return err
        bucket, key, fallback_ct, sha256 = resolved

        range_header = request.headers.get("Range")
        try:
            body_iter, status_code, total_size, start, end, content_type = stream_object(
                bucket, key, range_header
            )
        except Exception as exc:
            return Response(
                {"detail": f"Objet preuve indisponible: {exc}"},
                status=status.HTTP_404_NOT_FOUND,
            )

        resp = StreamingHttpResponse(
            body_iter,
            status=status_code,
            content_type=content_type or fallback_ct,
        )
        resp["Accept-Ranges"] = "bytes"
        resp["Cache-Control"] = "private, max-age=1800"
        if sha256:
            resp["ETag"] = f'"{sha256}"'
        if status_code == 206 and start is not None and end is not None:
            resp["Content-Range"] = f"bytes {start}-{end}/{total_size}"
            resp["Content-Length"] = str(end - start + 1)
        else:
            resp["Content-Length"] = str(total_size)
        return resp


class PreloadedVideosView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("videos:submit")]

    def get(self, request):
        videos_dir = settings.DATA_DIR / "videos"
        results = []
        if videos_dir.exists():
            import json

            gt_map = {}
            gt_path = videos_dir / "ground_truth.json"
            if gt_path.exists():
                try:
                    gt_data = json.loads(gt_path.read_text(encoding="utf-8"))
                    for item in gt_data.get("videos", []):
                        gt_map[item["filename"]] = item
                except Exception:
                    pass

            for p in sorted(videos_dir.glob("*.mp4")):
                gt = gt_map.get(p.name, {})
                results.append(
                    {
                        "filename": p.name,
                        "size_bytes": p.stat().st_size,
                        "condition": gt.get("condition", "video_test"),
                        "label": gt.get("label", p.stem),
                        "expected_violation": gt.get("has_no_helmet_violation"),
                        "expected_plate": gt.get("plate_number"),
                        "description": gt.get("description", "Vidéo de test locale"),
                    }
                )
        return Response({"results": results, "max_upload_mb": settings.VIDEO_UPLOAD_MAX_MB})


VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}


def _video_upload_error(uploaded) -> tuple[str, int] | None:
    """The browser's own check can be bypassed: look at the size, the extension and the first bytes."""
    if uploaded.size > settings.VIDEO_UPLOAD_MAX_MB * 1024 * 1024:
        return (
            f"La vidéo dépasse la taille maximale de {settings.VIDEO_UPLOAD_MAX_MB} Mo.",
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
        )
    extension = Path(uploaded.name).suffix.lower()
    head = uploaded.read(12)
    uploaded.seek(0)
    is_webm = head[:4] == b"\x1a\x45\xdf\xa3"
    # "moov", "mdat", "wide" and "free" open QuickTime files older than the ftyp box.
    is_mp4 = head[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free")
    if extension not in VIDEO_EXTENSIONS or not (is_webm if extension == ".webm" else is_mp4):
        return "Ce fichier n'est pas une vidéo MP4, WebM ou MOV.", status.HTTP_400_BAD_REQUEST
    return None


class VideoJobListCreateView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("videos:submit")]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        jobs = (
            VideoJob.objects.select_related("camera", "submitted_by")
            .prefetch_related("dossiers")
            .all()
            .order_by("-created_at")
        )
        return Response(VideoJobSerializer(jobs, many=True, context={"request": request}).data)

    def post(self, request):
        camera_id = request.data.get("camera_id") or request.data.get("camera")
        camera = (
            Camera.objects.filter(id=camera_id).first()
            if str(camera_id).isdigit()
            else Camera.objects.filter(code=str(camera_id)).first()
        )
        if camera is None:
            camera = Camera.objects.first()
        if camera is None:
            return Response({"detail": "Aucune caméra configurée."}, status=status.HTTP_400_BAD_REQUEST)
        if not camera.is_active:
            return Response(
                {"detail": f"La caméra {camera.code} est désactivée. Choisissez une caméra active."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            pre_s = float(request.data.get("pre_event_seconds", 2.5))
            post_s = float(request.data.get("post_event_seconds", 2.5))
        except (TypeError, ValueError):
            pre_s = post_s = math.nan
        if not (math.isfinite(pre_s) and math.isfinite(post_s)):
            return Response(
                {"detail": "Les durées avant et après l'événement doivent être des nombres."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        condition_tag = (request.data.get("condition_tag") or "").strip()

        uploaded = request.FILES.get("file")
        preloaded = (request.data.get("preloaded_filename") or "").strip()

        if uploaded:
            error = _video_upload_error(uploaded)
            if error:
                return Response({"detail": error[0]}, status=error[1])
            uploads_dir = settings.DATA_DIR / "videos" / "uploads"
            uploads_dir.mkdir(parents=True, exist_ok=True)
            extension = Path(uploaded.name).suffix.lower()
            dest = uploads_dir / f"{timezone.now():%Y%m%d_%H%M%S}_{uuid.uuid4().hex}{extension}"
            with dest.open("wb") as out:
                for chunk in uploaded.chunks():
                    out.write(chunk)
            source_filename = Path(uploaded.name).name[-255:]
            video_path = str(dest)
            condition_tag = condition_tag or "upload_utilisateur"
        elif preloaded:
            safe_base = Path(preloaded).name
            dest = settings.DATA_DIR / "videos" / safe_base
            if not dest.exists():
                return Response(
                    {"detail": f"Vidéo préchargée introuvable: {safe_base}"},
                    status=status.HTTP_404_NOT_FOUND,
                )
            source_filename = safe_base
            video_path = str(dest)
            condition_tag = condition_tag or "preloaded_demo"
        else:
            return Response(
                {"detail": "Fournissez soit un fichier vidéo ('file'), soit 'preloaded_filename'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        job = VideoJob.objects.create(
            camera=camera,
            source_filename=source_filename,
            video_path=video_path,
            condition_tag=condition_tag,
            pre_event_seconds=max(0.5, min(pre_s, 10.0)),
            post_event_seconds=max(0.5, min(post_s, 10.0)),
            submitted_by=request.user,
        )
        record_audit(
            action="VIDEO_JOB_SUBMITTED",
            actor=request.user,
            target_type="VIDEO_JOB",
            target_id=str(job.id),
            reason=f"Soumission vidéo {source_filename} sur caméra {camera.code}",
            metadata={"filename": source_filename, "camera": camera.code},
            ip_address=get_client_ip(request),
        )
        return Response(
            VideoJobSerializer(job, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class VideoJobDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("videos:submit")]

    def get(self, request, job_id):
        job = (
            VideoJob.objects.select_related("camera", "submitted_by")
            .prefetch_related("dossiers")
            .filter(id=job_id)
            .first()
        )
        if not job:
            return Response({"detail": "Tâche introuvable."}, status=status.HTTP_404_NOT_FOUND)
        return Response(VideoJobSerializer(job, context={"request": request}).data)


class EvaluationListView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("evaluation:view")]

    def get(self, request):
        runs = EvaluationRun.objects.prefetch_related("conditions").all().order_by("-created_at")
        return Response(EvaluationRunSerializer(runs, many=True).data)


class EvaluationLatestView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("evaluation:view")]

    def get(self, request):
        run = EvaluationRun.objects.prefetch_related("conditions").order_by("-created_at").first()
        if not run:
            return Response({"detail": "Aucune campagne d'évaluation enregistrée."}, status=404)
        return Response(EvaluationRunSerializer(run).data)


class StatsSummaryView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission("dossiers:view", "dossiers:supervise", "stats:overview", any_of=True),
    ]

    def get(self, request):
        counts = Dossier.objects.aggregate(
            total=Count("id"),
            to_review=Count("id", filter=Q(status="TO_REVIEW")),
            pending_supervision=Count("id", filter=Q(status="PENDING_SUPERVISION")),
            validated=Count("id", filter=Q(status="VALIDATED")),
            rejected=Count("id", filter=Q(status="REJECTED")),
            avg_helmet_score=Avg("helmet_no_helmet_score"),
            avg_ocr_score=Avg("plate_ocr_score"),
        )
        reject_reasons = list(
            Decision.objects.filter(outcome="REJECTED")
            .values("reason_code")
            .annotate(count=Count("id"))
            .order_by("-count")
        )
        reason_labels = dict(Decision.ReasonCode.choices)
        for item in reject_reasons:
            item["label"] = reason_labels.get(item["reason_code"], item["reason_code"])

        helmet_type = InfractionType.objects.filter(code=Dossier.Category.NO_HELMET_MOTO).first()

        # Supervisor agreement rate
        sup_decisions = Decision.objects.filter(stage=Decision.Stage.SUPERVISOR_REVIEW)
        sup_total = sup_decisions.count()
        agreed = 0
        for sd in sup_decisions:
            init_d = (
                Decision.objects.filter(
                    dossier_id=sd.dossier_id, stage=Decision.Stage.AGENT_REVIEW
                )
                .order_by("-created_at")
                .first()
            )
            if init_d and init_d.outcome == sd.outcome:
                agreed += 1

        return Response(
            {
                "dossiers": counts,
                "rejections_by_reason": reject_reasons,
                "supervision": {
                    "reviewed_total": sup_total,
                    "agreement_count": agreed,
                    "agreement_rate": round(agreed / sup_total, 3) if sup_total else None,
                },
                "retention_policy": {
                    "default_days": settings.RETENTION_DAYS_DEFAULT,
                    "rejected_days": settings.RETENTION_DAYS_REJECTED,
                    "validated_days": settings.RETENTION_DAYS_VALIDATED,
                },
                "supervision_thresholds": {
                    "helmet_confidence_min": (
                        helmet_type.default_supervision_threshold
                        if helmet_type
                        else settings.SUPERVISION_CONFIDENCE_THRESHOLD
                    ),
                    "ocr_confidence_min": settings.SUPERVISION_OCR_THRESHOLD,
                    "qa_sample_rate": settings.SUPERVISION_QA_SAMPLE_RATE,
                },
                "jobs": {
                    "total": VideoJob.objects.count(),
                    "completed": VideoJob.objects.filter(status="COMPLETED").count(),
                    "processing": VideoJob.objects.filter(status="PROCESSING").count(),
                    "pending": VideoJob.objects.filter(status="PENDING").count(),
                },
            }
        )


# ===== INTERNAL WORKER ENDPOINTS (X-Worker-Token) =====


def _release_stale_jobs() -> None:
    """Hand back the jobs of a worker that stopped, and give up on those that keep stopping it."""
    cutoff = timezone.now() - timedelta(seconds=settings.VIDEO_JOB_STALE_SECONDS)
    stale = VideoJob.objects.select_for_update(skip_locked=True).filter(
        Q(heartbeat_at__lt=cutoff) | Q(heartbeat_at__isnull=True, created_at__lt=cutoff),
        status=VideoJob.Status.PROCESSING,
    )
    for job in stale:
        gives_up = job.attempts >= settings.VIDEO_JOB_MAX_ATTEMPTS
        if gives_up:
            job.status = VideoJob.Status.FAILED
            job.completed_at = timezone.now()
            job.error_message = (
                f"L'analyse s'est interrompue {job.attempts} fois. Vérifiez la vidéo, puis renvoyez-la."
            )
        else:
            job.status = VideoJob.Status.PENDING
            job.progress_pct = 0.0
        job.save(update_fields=["status", "progress_pct", "completed_at", "error_message"])
        record_audit(
            action="VIDEO_JOB_ABANDONED" if gives_up else "VIDEO_JOB_REQUEUED",
            actor=None,
            actor_username_override="vision-worker",
            actor_role_override="SYSTEM",
            target_type="VIDEO_JOB",
            target_id=str(job.id),
            reason=(
                f"Analyse abandonnée après {job.attempts} interruptions"
                if gives_up
                else "Analyse interrompue, remise en file d'attente"
            ),
            metadata={"filename": job.source_filename, "attempts": job.attempts},
        )


def _lost_lease(request, job: VideoJob) -> bool:
    """True when the job was handed to another attempt since this worker claimed it."""
    attempt = request.data.get("attempt")
    return attempt is not None and (
        str(attempt) != str(job.attempts) or job.status != VideoJob.Status.PROCESSING
    )


LOST_LEASE = {"detail": "Cette analyse a été reprise par une autre tentative."}


class InternalClaimJobView(APIView):
    permission_classes = [IsWorkerToken]

    def post(self, request):
        with transaction.atomic():
            _release_stale_jobs()
            job = (
                VideoJob.objects.select_for_update(skip_locked=True)
                .select_related("camera")
                .filter(status=VideoJob.Status.PENDING)
                .order_by("created_at")
                .first()
            )
            if not job:
                return Response({"job": None})
            job.status = VideoJob.Status.PROCESSING
            job.progress_pct = 1.0
            job.attempts += 1
            job.heartbeat_at = timezone.now()
            job.save(update_fields=["status", "progress_pct", "attempts", "heartbeat_at"])

        return Response(
            {
                "job": {
                    "id": str(job.id),
                    "camera_id": job.camera_id,
                    "camera_code": job.camera.code,
                    "camera_name": job.camera.name,
                    "source_filename": job.source_filename,
                    "video_path": job.video_path,
                    "condition_tag": job.condition_tag,
                    "pre_event_seconds": job.pre_event_seconds,
                    "post_event_seconds": job.post_event_seconds,
                    "infraction_types": watched_codes(job.camera),
                    "roi_config": job.camera.roi_config,
                    "attempt": job.attempts,
                    # What an interrupted attempt already submitted, not to be created twice.
                    "existing_dossiers": list(job.dossiers.values("track_id", "category")),
                }
            }
        )


class InternalJobProgressView(APIView):
    permission_classes = [IsWorkerToken]

    @transaction.atomic
    def patch(self, request, job_id):
        job = VideoJob.objects.select_for_update().filter(id=job_id).first()
        if not job:
            return Response({"detail": "Job introuvable."}, status=404)
        if _lost_lease(request, job):
            return Response(LOST_LEASE, status=status.HTTP_409_CONFLICT)
        job.heartbeat_at = timezone.now()

        for field in (
            "status",
            "progress_pct",
            "fps",
            "total_frames",
            "frames_processed",
            "vehicles_detected",
            "motorcycles_tracked",
            "infractions_detected",
            "annotated_video_key",
            "annotated_video_sha256",
            "annotated_video_size",
            "error_message",
        ):
            if field in request.data:
                setattr(job, field, request.data[field])
        if job.status in (VideoJob.Status.COMPLETED, VideoJob.Status.FAILED):
            job.completed_at = timezone.now()
            if job.status == VideoJob.Status.COMPLETED:
                job.progress_pct = 100.0
        job.save()

        if job.status == VideoJob.Status.COMPLETED:
            record_audit(
                action="VIDEO_JOB_COMPLETED",
                actor=None,
                actor_username_override="vision-worker",
                actor_role_override="SYSTEM",
                target_type="VIDEO_JOB",
                target_id=str(job.id),
                reason=f"Analyse terminée : {job.motorcycles_tracked} moto(s), {job.infractions_detected} signalement(s)",
                metadata={
                    "filename": job.source_filename,
                    "vehicles": job.vehicles_detected,
                    "motorcycles": job.motorcycles_tracked,
                    "infractions": job.infractions_detected,
                },
            )
        return Response({"ok": True, "status": job.status})


class InternalCreateDossierView(APIView):
    permission_classes = [IsWorkerToken]

    def post(self, request):
        data = request.data
        job = None
        is_live_session = False
        if data.get("video_job_id"):
            job = VideoJob.objects.select_related("camera").filter(id=data.get("video_job_id")).first()
        elif data.get("camera_id") or data.get("camera_code"):
            cam_qs = Camera.objects.all()
            if data.get("camera_id"):
                camera = cam_qs.filter(id=data.get("camera_id")).first()
            else:
                camera = cam_qs.filter(code=str(data.get("camera_code"))).first()
            if camera:
                is_live_session = True
                today_label = f"LIVE_{camera.code}_{timezone.now():%Y-%m-%d}"
                job, _ = VideoJob.objects.get_or_create(
                    camera=camera,
                    source_filename=today_label,
                    condition_tag="live_stream",
                    defaults={
                        "video_path": (camera.stream_url or "live://")[:500],
                        "status": VideoJob.Status.COMPLETED,
                        "progress_pct": 100.0,
                        "fps": float(data.get("video_fps", 10.0)),
                        "completed_at": timezone.now(),
                    },
                )
        if not job:
            return Response({"detail": "video_job_id ou camera_id valide requis."}, status=400)

        plate_raw = (data.get("plate_raw_ocr") or "").strip()
        plate_norm = normalize_plate(data.get("plate_normalized") or plate_raw)
        match_status, vehicle, edit_dist = lookup_plate(plate_norm)

        helmet_score = float(data.get("helmet_no_helmet_score", 0.0))
        plate_ocr_score = float(data.get("plate_ocr_score", 0.0))

        category_code = (data.get("category") or Dossier.Category.NO_HELMET_MOTO).strip()
        if category_code not in set(Dossier.Category.values):
            category_code = Dossier.Category.NO_HELMET_MOTO
        inf_type_obj = InfractionType.objects.filter(code=category_code).first()
        req_sup, sup_reason = _evaluate_supervision_flag(
            helmet_score, plate_ocr_score, match_status, inf_type_obj
        )

        event_ts_raw = data.get("event_timestamp")
        if event_ts_raw:
            try:
                event_ts = datetime.fromisoformat(str(event_ts_raw).replace("Z", "+00:00"))
            except ValueError:
                event_ts = timezone.now()
        else:
            event_ts = timezone.now()

        track_id = int(data.get("track_id", 0))
        with transaction.atomic():
            if not is_live_session:
                job = VideoJob.objects.select_for_update().select_related("camera").get(pk=job.pk)
                if _lost_lease(request, job):
                    return Response(LOST_LEASE, status=status.HTTP_409_CONFLICT)
                # A track is reported once per infraction: a second submission is a retry.
                known = (
                    job.dossiers.filter(track_id=track_id, category=category_code).first()
                    if "attempt" in data
                    else None
                )
                if known:
                    return Response(
                        {
                            "id": str(known.id),
                            "reference": known.reference,
                            "plate_match_status": known.plate_match_status,
                            "requires_supervision": known.requires_supervision,
                        }
                    )
            ref = _next_dossier_reference()
            dossier = Dossier.objects.create(
                reference=ref,
                video_job=job,
                camera=job.camera,
                event_timestamp=event_ts,
                video_offset_seconds=float(data.get("video_offset_seconds", 0.0)),
                video_fps=float(data.get("video_fps", 15.0)),
                event_frame_index=int(data.get("event_frame_index", 0)),
                clip_pre_seconds=float(data.get("clip_pre_seconds", job.pre_event_seconds)),
                clip_post_seconds=float(data.get("clip_post_seconds", job.post_event_seconds)),
                category=category_code,
                infraction_type=inf_type_obj,
                status=Dossier.Status.TO_REVIEW,
                track_id=track_id,
                vehicle_det_score=float(data.get("vehicle_det_score", 0.0)),
                helmet_no_helmet_score=helmet_score,
                rider_predictions=data.get("rider_predictions", {}),
                plate_raw_ocr=plate_raw,
                plate_normalized=plate_norm,
                plate_det_score=float(data.get("plate_det_score", 0.0)),
                plate_ocr_score=plate_ocr_score,
                plate_match_status=match_status,
                plate_edit_distance=edit_dist,
                matched_vehicle=vehicle,
                model_metadata=data.get("model_metadata", {}),
                requires_supervision=req_sup,
                supervision_reason=sup_reason,
                expires_at=timezone.now() + timedelta(days=settings.RETENTION_DAYS_DEFAULT),
            )

            for ev in data.get("evidence_files", []):
                retain_dt = None
                if ev.get("retain_until"):
                    try:
                        retain_dt = datetime.fromisoformat(str(ev["retain_until"]).replace("Z", "+00:00"))
                    except ValueError:
                        retain_dt = timezone.now() + timedelta(days=settings.RETENTION_DAYS_DEFAULT)
                EvidenceFile.objects.create(
                    dossier=dossier,
                    kind=ev["kind"],
                    bucket=ev.get("bucket", settings.MINIO_BUCKET),
                    object_key=ev["object_key"],
                    content_type=ev.get("content_type", "application/octet-stream"),
                    size_bytes=int(ev.get("size_bytes", 0)),
                    sha256=ev["sha256"],
                    object_lock_mode=ev.get("object_lock_mode", "GOVERNANCE"),
                    retain_until=retain_dt,
                )

            if is_live_session:
                job.infractions_detected = (job.infractions_detected or 0) + 1
                job.save(update_fields=["infractions_detected"])
                cam_obj = job.camera
                cam_obj.live_dossiers_count = (cam_obj.live_dossiers_count or 0) + 1
                cam_obj.save(update_fields=["live_dossiers_count"])

            record_audit(
                action="DOSSIER_CREATED",
                actor=None,
                actor_username_override="vision-worker",
                actor_role_override="SYSTEM",
                target_type="DOSSIER",
                target_id=str(dossier.id),
                reason=f"Signalement IA {ref} [{category_code}] (score={helmet_score:.2f}, plaque={plate_norm or 'INCONNUE'})",
                metadata={
                    "reference": ref,
                    "category": category_code,
                    "camera": job.camera.code,
                    "video": job.source_filename,
                    "plate_match_status": match_status,
                    "requires_supervision": req_sup,
                    "evidence_count": len(data.get("evidence_files", [])),
                },
            )

        return Response(
            {
                "id": str(dossier.id),
                "reference": dossier.reference,
                "plate_match_status": match_status,
                "requires_supervision": req_sup,
            },
            status=status.HTTP_201_CREATED,
        )


class InternalCreateEvaluationView(APIView):
    permission_classes = [IsWorkerToken]

    def post(self, request):
        data = request.data
        with transaction.atomic():
            run = EvaluationRun.objects.create(
                run_label=data.get("run_label", "Benchmark ONNX MVP"),
                model_versions=data.get("model_versions", {}),
                overall_metrics=data.get("overall_metrics", {}),
                limitations=data.get("limitations", []),
            )
            for cond in data.get("conditions", []):
                EvaluationConditionMetric.objects.create(
                    run=run,
                    condition_name=cond["condition_name"],
                    condition_label=cond.get("condition_label", cond["condition_name"]),
                    videos_count=int(cond.get("videos_count", 0)),
                    tp=int(cond.get("tp", 0)),
                    fp=int(cond.get("fp", 0)),
                    fn=int(cond.get("fn", 0)),
                    tn=int(cond.get("tn", 0)),
                    precision=float(cond.get("precision", 0.0)),
                    recall=float(cond.get("recall", 0.0)),
                    f1=float(cond.get("f1", 0.0)),
                    plate_exact_matches=int(cond.get("plate_exact_matches", 0)),
                    plate_total=int(cond.get("plate_total", 0)),
                    plate_cer=float(cond.get("plate_cer", 0.0)),
                    avg_latency_ms=float(cond.get("avg_latency_ms", 0.0)),
                    error_cases=cond.get("error_cases", []),
                )
            record_audit(
                action="EVALUATION_RECORDED",
                actor=None,
                actor_username_override="vision-worker",
                actor_role_override="SYSTEM",
                target_type="EVALUATION",
                target_id=str(run.id),
                reason=f"Nouveau rapport d'évaluation enregistré : {run.run_label}",
                metadata=run.overall_metrics,
            )
        return Response(EvaluationRunSerializer(run).data, status=status.HTTP_201_CREATED)
