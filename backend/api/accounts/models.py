import uuid
from datetime import timedelta

import pyotp
from django.conf import settings
from django.contrib.auth.models import AbstractUser, UserManager as BaseUserManager
from django.db import models
from django.utils import timezone

from .rbac import DEFAULT_ROLE_MAP, get_user_permissions


def _generate_totp_secret() -> str:
    return pyotp.random_base32()


class Permission(models.Model):
    code = models.CharField(max_length=64, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    category = models.CharField(max_length=80, db_index=True)
    description = models.TextField(blank=True, default="")

    class Meta:
        verbose_name = "Permission"
        verbose_name_plural = "Permissions"
        ordering = ["category", "code"]

    def __str__(self) -> str:
        return f"{self.code} — {self.name}"


class Role(models.Model):
    code = models.CharField(max_length=40, unique=True, db_index=True)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    is_system = models.BooleanField(default=False)
    permissions = models.ManyToManyField(Permission, blank=True, related_name="roles")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Rôle"
        verbose_name_plural = "Rôles"
        ordering = ["-is_system", "name"]

    def __str__(self) -> str:
        return f"{self.name} ({self.code})"


class UserManager(BaseUserManager):
    def create_superuser(self, username, email=None, password=None, **extra_fields):
        """`createsuperuser` opens the first administrator account of a new installation."""
        extra_fields.setdefault("role", User.Role.ADMIN)
        return super().create_superuser(username, email, password, **extra_fields)


class User(AbstractUser):
    class Role(models.TextChoices):
        AGENT = "AGENT", "Agent vérificateur"
        SUPERVISOR = "SUPERVISOR", "Superviseur"
        ADMIN = "ADMIN", "Administrateur"

    role = models.CharField(
        max_length=40,
        default=Role.AGENT,
        db_index=True,
    )
    role_ref = models.ForeignKey(
        "accounts.Role",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="users",
    )
    badge_number = models.CharField(max_length=40, blank=True, default="")
    totp_secret = models.CharField(max_length=64, default=_generate_totp_secret)
    totp_confirmed = models.BooleanField(default=False)
    failed_login_attempts = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    last_login_ip = models.GenericIPAddressField(null=True, blank=True)

    objects = UserManager()

    class Meta:
        verbose_name = "Utilisateur"
        verbose_name_plural = "Utilisateurs"
        ordering = ["username"]

    def save(self, *args, **kwargs):
        # Keep role string and role_ref FK in sync regardless of which field callers updated.
        if self.role_ref_id and (not self.role or self.role_ref.code != self.role):
            if self.pk is None or not self.role:
                self.role = self.role_ref.code
            else:
                matched = Role.objects.filter(code=self.role).first()
                if matched is not None:
                    self.role_ref = matched
                else:
                    self.role = self.role_ref.code
        elif self.role and not self.role_ref_id:
            self.role_ref = Role.objects.filter(code=self.role).first()
        if hasattr(self, "_rbac_perm_cache"):
            delattr(self, "_rbac_perm_cache")
        super().save(*args, **kwargs)

    def get_role_display(self) -> str:
        if self.role_ref_id and self.role_ref is not None and self.role_ref.code == self.role:
            return self.role_ref.name
        role_obj = Role.objects.filter(code=self.role).only("name").first()
        if role_obj is not None:
            return role_obj.name
        if self.role in DEFAULT_ROLE_MAP:
            return DEFAULT_ROLE_MAP[self.role]["name"]
        return self.role

    def get_permission_codes(self) -> list[str]:
        return sorted(get_user_permissions(self))

    def get_totp_uri(self) -> str:
        return pyotp.TOTP(self.totp_secret).provisioning_uri(
            name=f"{self.username}@surveillance-routiere.ml",
            issuer_name="Surveillance Routiere ML (MVP)",
        )

    def verify_totp(self, code: str) -> bool:
        cleaned = (code or "").strip().replace(" ", "")
        if len(cleaned) != 6 or not cleaned.isdigit():
            return False
        return bool(pyotp.TOTP(self.totp_secret).verify(cleaned, valid_window=1))

    @property
    def is_locked(self) -> bool:
        return bool(self.locked_until and self.locked_until > timezone.now())

    def record_failed_attempt(self, max_attempts: int = 5, lock_minutes: int = 15) -> bool:
        """Increment failure counter and lock the account when the threshold is reached."""
        if self.locked_until and self.locked_until <= timezone.now():
            self.failed_login_attempts = 0
            self.locked_until = None
        self.failed_login_attempts += 1
        triggered_lock = False
        if self.failed_login_attempts >= max_attempts:
            self.locked_until = timezone.now() + timedelta(minutes=lock_minutes)
            triggered_lock = True
        self.save(update_fields=["failed_login_attempts", "locked_until"])
        return triggered_lock

    def reset_lockout(self) -> None:
        if self.failed_login_attempts or self.locked_until is not None:
            self.failed_login_attempts = 0
            self.locked_until = None
            self.save(update_fields=["failed_login_attempts", "locked_until"])

    def __str__(self) -> str:
        return f"{self.username} ({self.get_role_display()})"


class UserSession(models.Model):
    """Server-side tracking for authenticated MFA JWT sessions with immediate revocation."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sessions")
    refresh_jti = models.CharField(max_length=128, db_index=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="revoked_sessions",
    )
    revoke_reason = models.CharField(max_length=160, blank=True, default="")

    class Meta:
        verbose_name = "Session utilisateur"
        verbose_name_plural = "Sessions utilisateurs"
        ordering = ["-last_seen_at", "-created_at"]

    @property
    def is_active(self) -> bool:
        return self.revoked_at is None and self.expires_at > timezone.now()

    def __str__(self) -> str:
        state = "active" if self.is_active else "révoquée/expirée"
        return f"{self.user.username} ({state})"
