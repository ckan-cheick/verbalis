from __future__ import annotations

import re
from datetime import date, timedelta

from django.db import models
from django.utils import timezone


def normalize_plate(raw: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (raw or "").upper())


class SyntheticOwner(models.Model):
    full_name = models.CharField(max_length=160)
    address = models.CharField(max_length=255)
    commune = models.CharField(max_length=120)
    phone_synthetic = models.CharField(max_length=40)
    email = models.EmailField(blank=True, default="")
    is_synthetic = models.BooleanField(default=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Propriétaire fictif"
        verbose_name_plural = "Propriétaires fictifs"
        ordering = ["full_name"]

    def save(self, *args, **kwargs):
        self.is_synthetic = True
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.full_name


class SyntheticVehicle(models.Model):
    class PlateFormat(models.TextChoices):
        MALI_NEW = "MALI_NEW", "Nouveau format Mali (LL CCC LL)"
        MALI_CLASSIC = "MALI_CLASSIC", "Format classique (LL CCCC MD)"

    plate_number = models.CharField(max_length=32, unique=True)
    plate_normalized = models.CharField(max_length=32, unique=True, db_index=True)
    plate_format = models.CharField(
        max_length=20,
        choices=PlateFormat.choices,
        default=PlateFormat.MALI_NEW,
    )
    vehicle_type = models.CharField(max_length=32, default="MOTO")
    brand_model = models.CharField(max_length=120)
    color = models.CharField(max_length=60)
    year = models.PositiveIntegerField(default=2023)
    registration_region = models.CharField(max_length=32, default="BKO A1")
    owner = models.ForeignKey(
        SyntheticOwner, on_delete=models.CASCADE, related_name="vehicles"
    )
    is_synthetic = models.BooleanField(default=True, editable=False)
    notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Véhicule fictif"
        verbose_name_plural = "Véhicules fictifs"
        ordering = ["plate_number"]

    def save(self, *args, **kwargs):
        self.is_synthetic = True
        self.plate_normalized = normalize_plate(self.plate_number)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.plate_number} — {self.brand_model} [FICTIF]"


class VehicleDocument(models.Model):
    class DocType(models.TextChoices):
        INSURANCE = "INSURANCE", "Assurance RC (CIMA)"
        TECHNICAL_INSPECTION = "TECHNICAL_INSPECTION", "Visite technique"
        VIGNETTE = "VIGNETTE", "Vignette fiscale"
        REGISTRATION_CARD = "REGISTRATION_CARD", "Carte grise"

    class AdminStatus(models.TextChoices):
        ACTIVE = "ACTIVE", "Actif"
        PROVISIONAL = "PROVISIONAL", "Provisoire (WW)"
        OPPOSITION = "OPPOSITION", "Opposition / Gage"
        STOLEN = "STOLEN", "Véhicule signalé volé"
        SUSPENDED = "SUSPENDED", "Suspendu"
        NOT_APPLICABLE = "NOT_APPLICABLE", "Non applicable"

    class ComplianceStatus(models.TextChoices):
        VALID = "VALID", "Valide"
        EXPIRING_SOON = "EXPIRING_SOON", "Expire bientôt"
        GRACE_PERIOD = "GRACE_PERIOD", "Délai de grâce"
        EXPIRED = "EXPIRED", "Expiré"
        ALERT = "ALERT", "Alerte"
        NOT_APPLICABLE = "NOT_APPLICABLE", "Non applicable"
        MISSING = "MISSING", "Manquant"

    BLOCKING_ADMIN_STATUSES = (
        AdminStatus.OPPOSITION,
        AdminStatus.STOLEN,
        AdminStatus.SUSPENDED,
    )

    vehicle = models.ForeignKey(
        SyntheticVehicle, on_delete=models.CASCADE, related_name="documents"
    )
    doc_type = models.CharField(max_length=32, choices=DocType.choices)
    reference_number = models.CharField(max_length=80, blank=True, default="")
    issuer = models.CharField(max_length=120, blank=True, default="")
    issued_at = models.DateField(null=True, blank=True)
    expires_at = models.DateField(null=True, blank=True)
    admin_status = models.CharField(
        max_length=24,
        choices=AdminStatus.choices,
        default=AdminStatus.ACTIVE,
    )
    grace_days = models.PositiveSmallIntegerField(default=7)
    source_system = models.CharField(max_length=80, default="FVA-MALI-SIMULE")
    synced_at = models.DateTimeField(default=timezone.now)
    is_synthetic = models.BooleanField(default=True, editable=False)
    notes = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Document véhicule fictif"
        verbose_name_plural = "Documents véhicules fictifs"
        ordering = ["doc_type"]
        constraints = [
            models.UniqueConstraint(
                fields=["vehicle", "doc_type"],
                name="uniq_vehicle_document_type",
            )
        ]

    def save(self, *args, **kwargs):
        self.is_synthetic = True
        super().save(*args, **kwargs)

    def days_remaining(self, ref_date: date | None = None) -> int | None:
        if self.expires_at is None or self.admin_status == self.AdminStatus.NOT_APPLICABLE:
            return None
        today = ref_date or timezone.localdate()
        return (self.expires_at - today).days

    def compute_compliance(self, ref_date: date | None = None) -> str:
        if self.admin_status == self.AdminStatus.NOT_APPLICABLE:
            return self.ComplianceStatus.NOT_APPLICABLE
        if self.admin_status in self.BLOCKING_ADMIN_STATUSES:
            return self.ComplianceStatus.ALERT
        if self.expires_at is None:
            if self.doc_type == self.DocType.REGISTRATION_CARD:
                return self.ComplianceStatus.VALID
            return self.ComplianceStatus.MISSING
        today = ref_date or timezone.localdate()
        if today > self.expires_at + timedelta(days=self.grace_days):
            return self.ComplianceStatus.EXPIRED
        if today > self.expires_at:
            return self.ComplianceStatus.GRACE_PERIOD
        if (self.expires_at - today).days <= 30:
            return self.ComplianceStatus.EXPIRING_SOON
        return self.ComplianceStatus.VALID

    def compliance_label(self, ref_date: date | None = None) -> str:
        status = self.compute_compliance(ref_date)
        if status == self.ComplianceStatus.ALERT:
            return f"Alerte ({self.get_admin_status_display()})"
        return dict(self.ComplianceStatus.choices).get(status, status)

    def __str__(self) -> str:
        return f"{self.vehicle.plate_number} — {self.get_doc_type_display()} [FICTIF]"


def compute_vehicle_compliance_summary(
    vehicle: SyntheticVehicle, ref_date: date | None = None
) -> dict:
    docs = list(vehicle.documents.all())
    present_types = {doc.doc_type for doc in docs}
    alert_count = 0
    expired_count = 0
    warning_count = 0
    missing_types = [t for t in VehicleDocument.DocType.values if t not in present_types]

    for doc in docs:
        status = doc.compute_compliance(ref_date)
        if status == VehicleDocument.ComplianceStatus.ALERT:
            alert_count += 1
        elif status == VehicleDocument.ComplianceStatus.EXPIRED:
            expired_count += 1
        elif status in (
            VehicleDocument.ComplianceStatus.EXPIRING_SOON,
            VehicleDocument.ComplianceStatus.GRACE_PERIOD,
        ):
            warning_count += 1
        elif status == VehicleDocument.ComplianceStatus.MISSING:
            if doc.doc_type not in missing_types:
                missing_types.append(doc.doc_type)

    if alert_count > 0:
        overall_status = "ALERT"
    elif expired_count > 0:
        overall_status = "NON_COMPLIANT"
    elif warning_count > 0 or len(missing_types) > 0:
        overall_status = "WARNING"
    else:
        overall_status = "COMPLIANT"

    return {
        "overall_status": overall_status,
        "expired_count": expired_count,
        "warning_count": warning_count,
        "alert_count": alert_count,
        "missing_types": missing_types,
    }
