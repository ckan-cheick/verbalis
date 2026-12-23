import time
from django.core import signing
from rest_framework import serializers

from audit.serializers import AuditLogSerializer
from cameras.serializers import CameraSerializer
from registry.serializers import SyntheticVehicleSerializer

from .models import Decision, Dossier, EvaluationConditionMetric, EvaluationRun, EvidenceFile, VideoJob

MEDIA_SIGNER_SALT = "surveillance.media.stream.v1"
MEDIA_WINDOW_SECONDS = 1800
OCR_GUARDRAIL_MESSAGE = (
    "Correspondance plaque approximative (OCR) : vérification des documents "
    "suspendue jusqu'à confirmation manuelle de la plaque."
)


def make_signed_evidence_url(request, item_id: str, scope: str = "evidence") -> str:
    # Deterministic per 30-min window (valid 30-60 min) so React Query polling
    # does NOT change <video src="..."> mid-playback and reset the player.
    exp = ((int(time.time()) // MEDIA_WINDOW_SECONDS) + 2) * MEDIA_WINDOW_SECONDS
    signer = signing.Signer(salt=MEDIA_SIGNER_SALT)
    token = signer.sign(f"{item_id}.{scope}.{exp}")
    base = request.build_absolute_uri(f"/api/evidence/{item_id}/stream/") if request else f"/api/evidence/{item_id}/stream/"
    return f"{base}?sig={token}"


def verify_signed_evidence_token(sig: str, expected_id: str) -> str:
    """Validate deterministic window token (with fallback to legacy TimestampSigner dumps)."""
    signer = signing.Signer(salt=MEDIA_SIGNER_SALT)
    try:
        raw = signer.unsign(sig)
        parts = raw.split(".")
        if len(parts) == 3:
            item_id, scope, exp_s = parts
            if str(item_id) != str(expected_id):
                raise signing.BadSignature("ID non concordant.")
            if int(exp_s) < int(time.time()):
                raise signing.SignatureExpired("Lien signé expiré.")
            return scope
    except signing.SignatureExpired:
        raise
    except (signing.BadSignature, ValueError):
        pass

    # Fallback for legacy signing.dumps tokens
    payload = signing.loads(sig, salt=MEDIA_SIGNER_SALT, max_age=3600)
    if str(payload.get("id")) != str(expected_id):
        raise signing.BadSignature("Signature non concordante.")
    return str(payload.get("scope", "evidence"))


class EvidenceFileSerializer(serializers.ModelSerializer):
    kind_display = serializers.CharField(source="get_kind_display", read_only=True)
    url = serializers.SerializerMethodField()

    class Meta:
        model = EvidenceFile
        fields = [
            "id",
            "kind",
            "kind_display",
            "bucket",
            "object_key",
            "content_type",
            "size_bytes",
            "sha256",
            "object_lock_mode",
            "retain_until",
            "url",
            "created_at",
        ]

    def get_url(self, obj):
        request = self.context.get("request")
        return make_signed_evidence_url(request, str(obj.id), scope="evidence")


class DecisionSerializer(serializers.ModelSerializer):
    stage_display = serializers.CharField(source="get_stage_display", read_only=True)
    outcome_display = serializers.CharField(source="get_outcome_display", read_only=True)
    reason_code_display = serializers.CharField(source="get_reason_code_display", read_only=True)
    decided_by_username = serializers.CharField(source="decided_by.username", read_only=True)
    decided_by_role = serializers.CharField(source="decided_by.role", read_only=True)

    class Meta:
        model = Decision
        fields = [
            "id",
            "stage",
            "stage_display",
            "outcome",
            "outcome_display",
            "reason_code",
            "reason_code_display",
            "reason_detail",
            "plate_correction",
            "decided_by",
            "decided_by_username",
            "decided_by_role",
            "created_at",
        ]


class DossierListSerializer(serializers.ModelSerializer):
    camera_code = serializers.CharField(source="camera.code", read_only=True)
    camera_name = serializers.CharField(source="camera.name", read_only=True)
    camera_address = serializers.CharField(source="camera.address_label", read_only=True)
    region_pcode = serializers.SerializerMethodField()
    region_name = serializers.SerializerMethodField()
    circonscription_name = serializers.SerializerMethodField()
    site_code = serializers.SerializerMethodField()
    site_name = serializers.SerializerMethodField()
    locality_label = serializers.SerializerMethodField()
    infraction_type_code = serializers.SerializerMethodField()
    infraction_type_label = serializers.SerializerMethodField()
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    category_display = serializers.CharField(source="get_category_display", read_only=True)
    match_status_display = serializers.CharField(source="get_plate_match_status_display", read_only=True)
    display_plate = serializers.CharField(read_only=True)
    thumbnail_url = serializers.SerializerMethodField()
    plate_crop_url = serializers.SerializerMethodField()
    owner_name = serializers.SerializerMethodField()
    initial_decision = serializers.SerializerMethodField()
    documents_checked = serializers.SerializerMethodField()
    document_check_unverified = serializers.SerializerMethodField()
    document_check_message = serializers.SerializerMethodField()
    document_alerts = serializers.SerializerMethodField()

    class Meta:
        model = Dossier
        fields = [
            "id",
            "reference",
            "video_job",
            "camera",
            "camera_code",
            "camera_name",
            "camera_address",
            "region_pcode",
            "region_name",
            "circonscription_name",
            "site_code",
            "site_name",
            "locality_label",
            "infraction_type_code",
            "infraction_type_label",
            "event_timestamp",
            "category",
            "category_display",
            "status",
            "status_display",
            "display_plate",
            "plate_raw_ocr",
            "plate_normalized",
            "plate_corrected",
            "plate_match_status",
            "match_status_display",
            "owner_name",
            "vehicle_det_score",
            "helmet_no_helmet_score",
            "plate_det_score",
            "plate_ocr_score",
            "requires_supervision",
            "supervision_reason",
            "thumbnail_url",
            "plate_crop_url",
            "initial_decision",
            "documents_checked",
            "document_check_unverified",
            "document_check_message",
            "document_alerts",
            "expires_at",
            "evidence_purged_at",
            "created_at",
        ]

    def get_region_pcode(self, obj):
        return obj.camera.site.region.pcode if obj.camera and obj.camera.site else None

    def get_region_name(self, obj):
        return obj.camera.site.region.name if obj.camera and obj.camera.site else None

    def get_circonscription_name(self, obj):
        if obj.camera and obj.camera.site and obj.camera.site.circonscription:
            return obj.camera.site.circonscription.name
        return None

    def get_site_code(self, obj):
        return obj.camera.site.code if obj.camera and obj.camera.site else None

    def get_site_name(self, obj):
        return obj.camera.site.name if obj.camera and obj.camera.site else None

    def get_locality_label(self, obj):
        return obj.camera.site.locality_label if obj.camera and obj.camera.site else ""

    def get_infraction_type_code(self, obj):
        return obj.infraction_type.code if obj.infraction_type else obj.category

    def get_infraction_type_label(self, obj):
        return obj.infraction_type.short_label if obj.infraction_type else obj.get_category_display()

    def _find_evidence_url(self, obj, kind: str):
        if obj.evidence_purged_at:
            return None
        request = self.context.get("request")
        for ev in obj.evidence_files.all():
            if ev.kind == kind:
                return make_signed_evidence_url(request, str(ev.id), scope="evidence")
        return None

    def get_thumbnail_url(self, obj):
        return self._find_evidence_url(obj, "SNAPSHOT_ANNOTATED") or self._find_evidence_url(obj, "SNAPSHOT_RAW")

    def get_plate_crop_url(self, obj):
        return self._find_evidence_url(obj, "PLATE_CROP")

    def get_owner_name(self, obj):
        if obj.matched_vehicle and obj.matched_vehicle.owner:
            return obj.matched_vehicle.owner.full_name
        return None

    def get_initial_decision(self, obj):
        for dec in obj.decisions.all():
            if dec.stage == "AGENT_REVIEW":
                return {
                    "outcome": dec.outcome,
                    "reason_code": dec.reason_code,
                    "reason_code_display": dec.get_reason_code_display(),
                    "decided_by_username": dec.decided_by.username,
                    "decided_by_id": dec.decided_by_id,
                    "created_at": dec.created_at.isoformat(),
                }
        return None

    def get_documents_checked(self, obj) -> bool:
        return (
            obj.plate_match_status == Dossier.MatchStatus.EXACT
            and obj.matched_vehicle is not None
        )

    def get_document_check_unverified(self, obj) -> bool:
        return obj.plate_match_status == Dossier.MatchStatus.FUZZY

    def get_document_check_message(self, obj) -> str | None:
        if obj.plate_match_status == Dossier.MatchStatus.FUZZY:
            return OCR_GUARDRAIL_MESSAGE
        return None

    def get_document_alerts(self, obj) -> list[dict]:
        if (
            obj.plate_match_status != Dossier.MatchStatus.EXACT
            or obj.matched_vehicle is None
        ):
            return []
        alerts = []
        for doc in obj.matched_vehicle.documents.all():
            comp_status = doc.compute_compliance()
            if comp_status in ("EXPIRED", "ALERT"):
                alerts.append(
                    {
                        "id": doc.id,
                        "doc_type": doc.doc_type,
                        "doc_type_display": doc.get_doc_type_display(),
                        "compliance_status": comp_status,
                        "compliance_label": doc.compliance_label(),
                        "admin_status": doc.admin_status,
                        "admin_status_display": doc.get_admin_status_display(),
                        "expires_at": doc.expires_at.isoformat() if doc.expires_at else None,
                        "days_remaining": doc.days_remaining(),
                        "issuer": doc.issuer,
                        "reference_number": doc.reference_number,
                    }
                )
        return alerts


class DossierDetailSerializer(DossierListSerializer):
    camera_detail = CameraSerializer(source="camera", read_only=True)
    matched_vehicle_detail = SyntheticVehicleSerializer(source="matched_vehicle", read_only=True)
    evidence_files = serializers.SerializerMethodField()
    decisions = DecisionSerializer(many=True, read_only=True)
    audit_history = serializers.SerializerMethodField()
    video_source_filename = serializers.CharField(source="video_job.source_filename", read_only=True)
    reason_choices = serializers.SerializerMethodField()
    citation = serializers.SerializerMethodField()
    citation_blocker = serializers.SerializerMethodField()

    class Meta(DossierListSerializer.Meta):
        fields = DossierListSerializer.Meta.fields + [
            "video_offset_seconds",
            "video_fps",
            "event_frame_index",
            "clip_pre_seconds",
            "clip_post_seconds",
            "track_id",
            "rider_predictions",
            "plate_edit_distance",
            "model_metadata",
            "video_source_filename",
            "camera_detail",
            "matched_vehicle_detail",
            "evidence_files",
            "decisions",
            "audit_history",
            "reason_choices",
            "citation",
            "citation_blocker",
            "updated_at",
        ]

    def get_citation(self, obj):
        citation = getattr(obj, "citation", None)
        if citation is None:
            return None
        return {
            "number": citation.number,
            "issued_at": citation.issued_at,
            "amount_fcfa": citation.amount_fcfa,
            "recipient_name": citation.recipient_name,
            "sent_at": citation.sent_at,
            "sent_to": citation.sent_to,
            "send_error": citation.send_error,
            "pdf_url": None
            if obj.evidence_purged_at
            else make_signed_evidence_url(self.context.get("request"), str(citation.document_id)),
        }

    def get_citation_blocker(self, obj):
        from .citations import citation_blocker

        if obj.status != Dossier.Status.VALIDATED or getattr(obj, "citation", None):
            return None
        return citation_blocker(obj)

    def get_evidence_files(self, obj):
        # The rows keep the fingerprints; the files themselves no longer exist after the purge.
        files = [] if obj.evidence_purged_at else obj.evidence_files.all()
        return EvidenceFileSerializer(files, many=True, context=self.context).data

    def get_audit_history(self, obj):
        logs = self.context.get("audit_logs", [])
        return AuditLogSerializer(logs, many=True).data

    def get_reason_choices(self, obj):
        return [{"value": k, "label": v} for k, v in Decision.ReasonCode.choices]


class DecisionInputSerializer(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=["VALIDATED", "REJECTED", "ESCALATED"])
    reason_code = serializers.ChoiceField(choices=Decision.ReasonCode.choices)
    reason_detail = serializers.CharField(required=False, allow_blank=True, default="")
    plate_correction = serializers.CharField(required=False, allow_blank=True, default="")

    def validate(self, attrs):
        outcome = attrs.get("outcome")
        reason_code = attrs.get("reason_code")
        detail = (attrs.get("reason_detail") or "").strip()
        if not reason_code:
            raise serializers.ValidationError({"reason_code": "Un motif est obligatoire."})
        if outcome in ("REJECTED", "ESCALATED") and len(detail) < 5:
            raise serializers.ValidationError(
                {"reason_detail": "Une justification écrite (au moins 5 caractères) est obligatoire pour un rejet ou une escalade."}
            )
        if reason_code == "OTHER" and len(detail) < 5:
            raise serializers.ValidationError(
                {"reason_detail": "Veuillez préciser le motif (au moins 5 caractères)."}
            )
        return attrs


class VideoJobSerializer(serializers.ModelSerializer):
    camera_code = serializers.CharField(source="camera.code", read_only=True)
    camera_name = serializers.CharField(source="camera.name", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    annotated_video_url = serializers.SerializerMethodField()
    dossiers_summary = serializers.SerializerMethodField()
    submitted_by_username = serializers.CharField(source="submitted_by.username", read_only=True, default=None)

    class Meta:
        model = VideoJob
        fields = [
            "id",
            "camera",
            "camera_code",
            "camera_name",
            "source_filename",
            "condition_tag",
            "pre_event_seconds",
            "post_event_seconds",
            "status",
            "status_display",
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
            "annotated_video_url",
            "error_message",
            "submitted_by_username",
            "dossiers_summary",
            "created_at",
            "completed_at",
        ]

    def get_annotated_video_url(self, obj):
        if not obj.annotated_video_key:
            return None
        request = self.context.get("request")
        return make_signed_evidence_url(request, str(obj.id), scope="job_annotated")

    def get_dossiers_summary(self, obj):
        return [
            {
                "id": str(d.id),
                "reference": d.reference,
                "status": d.status,
                "display_plate": d.display_plate,
                "helmet_no_helmet_score": d.helmet_no_helmet_score,
            }
            for d in obj.dossiers.all()[:10]
        ]


class EvaluationConditionMetricSerializer(serializers.ModelSerializer):
    class Meta:
        model = EvaluationConditionMetric
        fields = [
            "condition_name",
            "condition_label",
            "videos_count",
            "tp",
            "fp",
            "fn",
            "tn",
            "precision",
            "recall",
            "f1",
            "plate_exact_matches",
            "plate_total",
            "plate_cer",
            "avg_latency_ms",
            "error_cases",
        ]


class EvaluationRunSerializer(serializers.ModelSerializer):
    conditions = EvaluationConditionMetricSerializer(many=True, read_only=True)

    class Meta:
        model = EvaluationRun
        fields = [
            "id",
            "run_label",
            "model_versions",
            "overall_metrics",
            "limitations",
            "conditions",
            "created_at",
        ]
