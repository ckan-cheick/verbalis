import uuid
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from cameras.models import Camera
from registry.models import SyntheticVehicle


def default_expiry():
    return timezone.now() + timedelta(days=settings.RETENTION_DAYS_DEFAULT)


class VideoJob(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "En attente"
        PROCESSING = "PROCESSING", "Traitement en cours"
        COMPLETED = "COMPLETED", "Terminé"
        FAILED = "FAILED", "Échec"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    camera = models.ForeignKey(Camera, on_delete=models.PROTECT, related_name="video_jobs")
    source_filename = models.CharField(max_length=255)
    video_path = models.CharField(max_length=500)
    condition_tag = models.CharField(max_length=80, blank=True, default="test_manuel")
    pre_event_seconds = models.FloatField(default=2.5)
    post_event_seconds = models.FloatField(default=2.5)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING, db_index=True)
    progress_pct = models.FloatField(default=0.0)
    fps = models.FloatField(default=15.0)
    total_frames = models.PositiveIntegerField(default=0)
    frames_processed = models.PositiveIntegerField(default=0)
    vehicles_detected = models.PositiveIntegerField(default=0)
    motorcycles_tracked = models.PositiveIntegerField(default=0)
    infractions_detected = models.PositiveIntegerField(default=0)
    annotated_video_key = models.CharField(max_length=500, blank=True, default="")
    annotated_video_sha256 = models.CharField(max_length=64, blank=True, default="")
    annotated_video_size = models.BigIntegerField(default=0)
    error_message = models.TextField(blank=True, default="")
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="submitted_jobs",
    )
    # Lease of the worker: a job whose heartbeat stops is handed to the next claim.
    attempts = models.PositiveSmallIntegerField(default=0)
    heartbeat_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Tâche d'analyse vidéo"
        verbose_name_plural = "Tâches d'analyse vidéo"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.source_filename} ({self.get_status_display()})"


class Dossier(models.Model):
    class Category(models.TextChoices):
        NO_HELMET_MOTO = "NO_HELMET_MOTO", "Absence de casque sur moto"
        RED_LIGHT = "RED_LIGHT", "Franchissement de feu rouge"
        NO_SEATBELT = "NO_SEATBELT", "Non-port de la ceinture de sécurité"
        PHONE_DRIVING = "PHONE_DRIVING", "Usage du téléphone au volant"
        STOP_LINE = "STOP_LINE", "Franchissement de la ligne d'effet / stop"
        WRONG_WAY = "WRONG_WAY", "Circulation à contresens / sens interdit"
        FORBIDDEN_PARKING = "FORBIDDEN_PARKING", "Arrêt ou stationnement interdit"
        EXCESS_SPEED = "EXCESS_SPEED", "Excès de vitesse"

    class Status(models.TextChoices):
        TO_REVIEW = "TO_REVIEW", "À examiner"
        PENDING_SUPERVISION = "PENDING_SUPERVISION", "En attente de supervision"
        VALIDATED = "VALIDATED", "Validé"
        REJECTED = "REJECTED", "Rejeté"

    class MatchStatus(models.TextChoices):
        EXACT = "EXACT", "Correspondance exacte (base fictive)"
        FUZZY = "FUZZY", "Correspondance approchée (OCR)"
        NOT_FOUND = "NOT_FOUND", "Non trouvée dans la base fictive"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=40, unique=True, db_index=True)
    video_job = models.ForeignKey(VideoJob, on_delete=models.CASCADE, related_name="dossiers")
    camera = models.ForeignKey(Camera, on_delete=models.PROTECT, related_name="dossiers")
    event_timestamp = models.DateTimeField(db_index=True)
    video_offset_seconds = models.FloatField(default=0.0)
    video_fps = models.FloatField(default=15.0)
    event_frame_index = models.PositiveIntegerField(default=0)
    clip_pre_seconds = models.FloatField(default=2.5)
    clip_post_seconds = models.FloatField(default=2.5)
    category = models.CharField(
        max_length=40, choices=Category.choices, default=Category.NO_HELMET_MOTO
    )
    infraction_type = models.ForeignKey(
        "cameras.InfractionType",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="dossiers",
    )
    status = models.CharField(
        max_length=32, choices=Status.choices, default=Status.TO_REVIEW, db_index=True
    )
    track_id = models.IntegerField(default=0)
    vehicle_det_score = models.FloatField(default=0.0)
    helmet_no_helmet_score = models.FloatField(default=0.0, db_index=True)
    rider_predictions = models.JSONField(default=dict, blank=True)
    plate_raw_ocr = models.CharField(max_length=64, blank=True, default="")
    plate_normalized = models.CharField(max_length=32, blank=True, default="", db_index=True)
    plate_corrected = models.CharField(max_length=32, blank=True, default="")
    plate_det_score = models.FloatField(default=0.0)
    plate_ocr_score = models.FloatField(default=0.0)
    plate_match_status = models.CharField(
        max_length=20, choices=MatchStatus.choices, default=MatchStatus.NOT_FOUND
    )
    plate_edit_distance = models.IntegerField(null=True, blank=True)
    matched_vehicle = models.ForeignKey(
        SyntheticVehicle,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="dossiers",
    )
    model_metadata = models.JSONField(default=dict, blank=True)
    requires_supervision = models.BooleanField(default=False, db_index=True)
    supervision_reason = models.CharField(max_length=255, blank=True, default="")
    expires_at = models.DateTimeField(default=default_expiry)
    # Set once the evidence files were deleted at the end of the retention period.
    evidence_purged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Dossier de signalement"
        verbose_name_plural = "Dossiers de signalement"
        ordering = ["-event_timestamp"]

    @property
    def display_plate(self) -> str:
        return self.plate_corrected or self.plate_normalized or self.plate_raw_ocr or "INCONNUE"

    def __str__(self) -> str:
        return f"{self.reference} — {self.display_plate} ({self.get_status_display()})"


class EvidenceFile(models.Model):
    class Kind(models.TextChoices):
        CLIP_MP4 = "CLIP_MP4", "Extrait vidéo (MP4)"
        SNAPSHOT_RAW = "SNAPSHOT_RAW", "Image brute"
        SNAPSHOT_ANNOTATED = "SNAPSHOT_ANNOTATED", "Image annotée"
        RIDER_CROP = "RIDER_CROP", "Recadrage moto / conducteur"
        PLATE_CROP = "PLATE_CROP", "Recadrage plaque"
        CITATION_PDF = "CITATION_PDF", "Avis de contravention (PDF)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    dossier = models.ForeignKey(Dossier, on_delete=models.CASCADE, related_name="evidence_files")
    kind = models.CharField(max_length=32, choices=Kind.choices)
    bucket = models.CharField(max_length=64, default="evidence")
    object_key = models.CharField(max_length=500, unique=True)
    content_type = models.CharField(max_length=100)
    size_bytes = models.BigIntegerField(default=0)
    sha256 = models.CharField(max_length=64)
    object_lock_mode = models.CharField(max_length=32, default="GOVERNANCE")
    retain_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Fichier de preuve (WORM)"
        verbose_name_plural = "Fichiers de preuve (WORM)"
        ordering = ["kind"]

    def __str__(self) -> str:
        return f"{self.dossier.reference} — {self.kind}"


class Decision(models.Model):
    class Stage(models.TextChoices):
        AGENT_REVIEW = "AGENT_REVIEW", "Examen agent"
        SUPERVISOR_REVIEW = "SUPERVISOR_REVIEW", "Seconde validation superviseur"

    class Outcome(models.TextChoices):
        VALIDATED = "VALIDATED", "Validé"
        REJECTED = "REJECTED", "Rejeté"
        ESCALATED = "ESCALATED", "Transmis en supervision"

    class ReasonCode(models.TextChoices):
        NO_HELMET_CONFIRMED = "NO_HELMET_CONFIRMED", "Absence de casque clairement constatée"
        INFRACTION_CONFIRMED = "INFRACTION_CONFIRMED", "Infraction clairement constatée"
        HELMET_PRESENT_FALSE_POSITIVE = "HELMET_PRESENT_FALSE_POSITIVE", "Casque présent (faux positif IA)"
        NO_INFRACTION_FALSE_POSITIVE = "NO_INFRACTION_FALSE_POSITIVE", "Aucune infraction constatée (faux positif IA)"
        DARK_HELMET_CONFUSION = "DARK_HELMET_CONFUSION", "Confusion casque sombre / nuit"
        PLATE_UNREADABLE = "PLATE_UNREADABLE", "Plaque illisible ou masquée"
        POOR_IMAGE_QUALITY = "POOR_IMAGE_QUALITY", "Qualité d'image insuffisante"
        NON_MOTORCYCLE_FALSE_POSITIVE = "NON_MOTORCYCLE_FALSE_POSITIVE", "Véhicule non concerné (erreur IA)"
        REQUIRES_SECOND_OPINION = "REQUIRES_SECOND_OPINION", "Doute — seconde validation requise"
        OTHER = "OTHER", "Autre motif (précisé)"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    dossier = models.ForeignKey(Dossier, on_delete=models.CASCADE, related_name="decisions")
    stage = models.CharField(max_length=24, choices=Stage.choices)
    outcome = models.CharField(max_length=20, choices=Outcome.choices)
    reason_code = models.CharField(max_length=40, choices=ReasonCode.choices)
    reason_detail = models.TextField(blank=True, default="")
    plate_correction = models.CharField(max_length=32, blank=True, default="")
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="decisions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Décision humaine"
        verbose_name_plural = "Décisions humaines"
        ordering = ["created_at"]

    def __str__(self) -> str:
        return f"{self.dossier.reference} — {self.stage}: {self.outcome} ({self.decided_by.username})"


class Citation(models.Model):
    """The notice of infringement sent to the owner once a person has validated the dossier."""

    dossier = models.OneToOneField(Dossier, on_delete=models.CASCADE, related_name="citation")
    number = models.CharField(max_length=32, unique=True)
    issued_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="citations")
    issued_at = models.DateTimeField()
    amount_fcfa = models.PositiveIntegerField(null=True, blank=True)
    # As printed: the register may change later.
    recipient_name = models.CharField(max_length=160)
    recipient_address = models.CharField(max_length=400)
    plate_number = models.CharField(max_length=32)
    document = models.OneToOneField(EvidenceFile, on_delete=models.RESTRICT, related_name="citation")
    sent_at = models.DateTimeField(null=True, blank=True)
    sent_to = models.EmailField(blank=True, default="")
    send_error = models.CharField(max_length=255, blank=True, default="")

    class Meta:
        verbose_name = "Avis de contravention"
        verbose_name_plural = "Avis de contravention"
        ordering = ["-issued_at"]

    def __str__(self) -> str:
        return f"{self.number} — {self.plate_number}"


class EvaluationRun(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run_label = models.CharField(max_length=160)
    model_versions = models.JSONField(default=dict)
    overall_metrics = models.JSONField(default=dict)
    limitations = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Campagne d'évaluation"
        verbose_name_plural = "Campagnes d'évaluation"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.run_label} ({self.created_at:%Y-%m-%d %H:%M})"


class EvaluationConditionMetric(models.Model):
    run = models.ForeignKey(EvaluationRun, on_delete=models.CASCADE, related_name="conditions")
    condition_name = models.CharField(max_length=80)
    condition_label = models.CharField(max_length=140, blank=True, default="")
    videos_count = models.PositiveIntegerField(default=0)
    tp = models.PositiveIntegerField(default=0)
    fp = models.PositiveIntegerField(default=0)
    fn = models.PositiveIntegerField(default=0)
    tn = models.PositiveIntegerField(default=0)
    precision = models.FloatField(default=0.0)
    recall = models.FloatField(default=0.0)
    f1 = models.FloatField(default=0.0)
    plate_exact_matches = models.PositiveIntegerField(default=0)
    plate_total = models.PositiveIntegerField(default=0)
    plate_cer = models.FloatField(default=0.0)
    avg_latency_ms = models.FloatField(default=0.0)
    error_cases = models.JSONField(default=list, blank=True)

    class Meta:
        verbose_name = "Métrique par condition"
        verbose_name_plural = "Métriques par condition"
        ordering = ["condition_name"]

    def __str__(self) -> str:
        return f"{self.run.run_label} — {self.condition_name}"
