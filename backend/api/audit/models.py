from django.conf import settings
from django.core.exceptions import PermissionDenied
from django.db import models


class AuditLog(models.Model):
    """
    Append-only cryptographic hash-chained audit trail.
    Protected at both Django ORM layer and PostgreSQL trigger level.
    """

    sequence_number = models.BigIntegerField(unique=True, db_index=True)
    timestamp = models.DateTimeField(db_index=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_logs",
    )
    actor_username = models.CharField(max_length=150, db_index=True)
    actor_role = models.CharField(max_length=32, default="SYSTEM")
    action = models.CharField(max_length=64, db_index=True)
    target_type = models.CharField(max_length=40, blank=True, default="", db_index=True)
    target_id = models.CharField(max_length=128, blank=True, default="", db_index=True)
    reason = models.TextField(blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    prev_hash = models.CharField(max_length=64)
    entry_hash = models.CharField(max_length=64, unique=True)

    class Meta:
        verbose_name = "Entrée d'audit"
        verbose_name_plural = "Journal d'audit (immuable)"
        ordering = ["-sequence_number"]

    def save(self, *args, **kwargs):
        if self.pk is not None and not kwargs.get("force_insert", False):
            raise PermissionDenied("AuditLog is append-only and cannot be updated.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionDenied("AuditLog is append-only and cannot be deleted.")

    def __str__(self) -> str:
        return f"#{self.sequence_number} {self.action} by {self.actor_username}"
