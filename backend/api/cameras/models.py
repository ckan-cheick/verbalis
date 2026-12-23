import uuid

from django.conf import settings
from django.contrib.gis.db import models


class Region(models.Model):
    pcode = models.CharField(max_length=16, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    geojson_name = models.CharField(max_length=120, blank=True, default="")
    is_district = models.BooleanField(default=False)
    population_2022 = models.BigIntegerField(null=True, blank=True)
    cercles_count = models.PositiveIntegerField(default=0)
    arrondissements_count = models.PositiveIntegerField(default=0)
    communes_count = models.PositiveIntegerField(default=0)
    geom = models.MultiPolygonField(srid=4326)
    centroid = models.PointField(srid=4326, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Région / District"
        verbose_name_plural = "Régions & District"
        ordering = ["pcode"]

    def __str__(self) -> str:
        prefix = "District de " if self.is_district else "Région de "
        return f"{self.pcode} — {prefix}{self.name}"


class AdminDivision(models.Model):
    class Level(models.TextChoices):
        CERCLE = "CERCLE", "Cercle"
        ARRONDISSEMENT = "ARRONDISSEMENT", "Arrondissement"
        COMMUNE = "COMMUNE", "Commune"
        QUARTIER = "QUARTIER", "Quartier"

    pcode = models.CharField(max_length=32, db_index=True)
    name = models.CharField(max_length=160)
    level = models.CharField(max_length=20, choices=Level.choices, db_index=True)
    region = models.ForeignKey(Region, on_delete=models.CASCADE, related_name="divisions")
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.CASCADE, related_name="children"
    )

    class Meta:
        verbose_name = "Division administrative"
        verbose_name_plural = "Divisions administratives"
        ordering = ["region__pcode", "level", "pcode"]
        constraints = [
            models.UniqueConstraint(
                fields=["level", "pcode"], name="uniq_admindivision_level_pcode"
            )
        ]

    def __str__(self) -> str:
        return f"{self.pcode} — {self.name} ({self.get_level_display()})"


class InfractionType(models.Model):
    class CategoryGroup(models.TextChoices):
        SECURITE_USAGER = "SECURITE_USAGER", "Sécurité des usagers"
        SIGNALISATION = "SIGNALISATION", "Signalisation & feux"
        CIRCULATION = "CIRCULATION", "Règles de circulation"
        VITESSE = "VITESSE", "Vitesse"

    class PipelineStatus(models.TextChoices):
        ACTIVE_MVP = "ACTIVE_MVP", "IA active (MVP)"
        SCHEMA_READY = "SCHEMA_READY", "Dossier structuré (Phase 2)"

    code = models.CharField(max_length=40, unique=True)
    label = models.CharField(max_length=160)
    short_label = models.CharField(max_length=60)
    category_group = models.CharField(max_length=32, choices=CategoryGroup.choices)
    target_vehicles = models.CharField(max_length=80, default="Tous véhicules")
    legal_reference = models.CharField(max_length=200, blank=True, default="")
    # Printed on the notices. Empty until the authority sets it: no amount is ever guessed.
    fine_amount_fcfa = models.PositiveIntegerField(null=True, blank=True)
    required_evidence_kinds = models.JSONField(default=list, blank=True)
    pipeline_status = models.CharField(
        max_length=24, choices=PipelineStatus.choices, default=PipelineStatus.SCHEMA_READY
    )
    requires_roi = models.BooleanField(default=False)
    default_supervision_threshold = models.FloatField(default=0.75)
    is_active = models.BooleanField(default=True)

    class Meta:
        verbose_name = "Type d'infraction"
        verbose_name_plural = "Catalogue des infractions"
        ordering = ["-pipeline_status", "code"]

    def __str__(self) -> str:
        return f"{self.code} — {self.short_label}"

    @property
    def is_builtin(self) -> bool:
        """Known by the detection engine, and created again at every start: it can be turned off, not deleted."""
        from dossiers.models import Dossier

        return self.code in Dossier.Category.values


class Site(models.Model):
    class SiteType(models.TextChoices):
        CARREFOUR_FEUX = "CARREFOUR_FEUX", "Carrefour à feux"
        ROND_POINT = "ROND_POINT", "Rond-point"
        PONT = "PONT", "Pont / Ouvrage"
        AXE_ROUTIER = "AXE_ROUTIER", "Axe routier"
        PEAGE = "PEAGE", "Poste de péage"
        ZONE_SENSIBLE = "ZONE_SENSIBLE", "Zone sensible (école/hôpital)"

    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=160)
    site_type = models.CharField(
        max_length=24, choices=SiteType.choices, default=SiteType.CARREFOUR_FEUX
    )
    region = models.ForeignKey(Region, on_delete=models.PROTECT, related_name="sites")
    circonscription = models.ForeignKey(
        AdminDivision, null=True, blank=True, on_delete=models.SET_NULL, related_name="sites"
    )
    locality_label = models.CharField(max_length=160, blank=True, default="")
    address_label = models.CharField(max_length=255)
    location = models.PointField(srid=4326)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Site de contrôle"
        verbose_name_plural = "Sites de contrôle"
        ordering = ["code"]

    @property
    def latitude(self) -> float:
        return float(self.location.y)

    @property
    def longitude(self) -> float:
        return float(self.location.x)

    def __str__(self) -> str:
        return f"{self.code} — {self.name}"


class Zone(models.Model):
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=120)
    city = models.CharField(max_length=80, default="Bamako")
    description = models.TextField(blank=True, default="")
    area = models.PolygonField(srid=4326)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Zone de surveillance"
        verbose_name_plural = "Zones de surveillance"
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} — {self.name}"


class Camera(models.Model):
    class CameraRole(models.TextChoices):
        OVERVIEW_INTERSECTION = "OVERVIEW_INTERSECTION", "Vue d'ensemble carrefour"
        REAR_PLATE = "REAR_PLATE", "Lecture plaque arrière / Moto"
        FRONT_WINDSHIELD = "FRONT_WINDSHIELD", "Pare-brise (ceinture / téléphone)"
        RADAR_COUPLED = "RADAR_COUPLED", "Couplée radar vitesse"

    class StreamStatus(models.TextChoices):
        IDLE = "IDLE", "Inactif"
        CONNECTING = "CONNECTING", "Connexion…"
        ONLINE = "ONLINE", "En ligne"
        ERROR = "ERROR", "Erreur"

    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=140)
    zone = models.ForeignKey(
        Zone, null=True, blank=True, on_delete=models.PROTECT, related_name="cameras"
    )
    site = models.ForeignKey(
        Site, null=True, blank=True, on_delete=models.PROTECT, related_name="cameras"
    )
    camera_role = models.CharField(
        max_length=32,
        choices=CameraRole.choices,
        default=CameraRole.OVERVIEW_INTERSECTION,
    )
    infraction_types = models.ManyToManyField(
        InfractionType, blank=True, related_name="cameras"
    )
    roi_config = models.JSONField(default=dict, blank=True)
    stream_url = models.CharField(max_length=500, blank=True, default="")
    live_monitoring_enabled = models.BooleanField(default=False)
    stream_status = models.CharField(
        max_length=20, choices=StreamStatus.choices, default=StreamStatus.IDLE
    )
    live_fps = models.FloatField(default=0.0)
    last_frame_at = models.DateTimeField(null=True, blank=True)
    last_stream_error = models.CharField(max_length=255, blank=True, default="")
    live_dossiers_count = models.PositiveIntegerField(default=0)
    location = models.PointField(srid=4326)
    address_label = models.CharField(max_length=200)
    direction = models.CharField(max_length=100, blank=True, default="Sud-Nord")
    fps_nominal = models.FloatField(default=15.0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Caméra"
        verbose_name_plural = "Caméras"
        ordering = ["code"]

    @property
    def latitude(self) -> float:
        return float(self.location.y)

    @property
    def longitude(self) -> float:
        return float(self.location.x)

    def __str__(self) -> str:
        return f"{self.code} — {self.name}"


class CameraCalibration(models.Model):
    """A look at the camera asked by an administrator to set the red-light zones."""

    class Mode(models.TextChoices):
        SUGGEST = "SUGGEST", "Proposer les zones"
        TEST = "TEST", "Tester les zones"

    class Status(models.TextChoices):
        PENDING = "PENDING", "En attente"
        RUNNING = "RUNNING", "En cours"
        DONE = "DONE", "Terminé"
        FAILED = "FAILED", "Échec"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    camera = models.ForeignKey(Camera, on_delete=models.CASCADE, related_name="calibrations")
    mode = models.CharField(max_length=10, choices=Mode.choices)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    source = models.CharField(max_length=500)
    source_label = models.CharField(max_length=255)
    roi_config = models.JSONField(default=dict, blank=True)
    result = models.JSONField(default=dict, blank=True)
    error = models.CharField(max_length=255, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Réglage de caméra"
        verbose_name_plural = "Réglages de caméra"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.camera_id} — {self.mode} ({self.status})"
