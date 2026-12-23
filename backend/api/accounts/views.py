import base64
import io
import math
from datetime import datetime, timedelta, timezone as dt_timezone

import pyotp
import qrcode
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.core import signing
from django.db import transaction
from django.db.models import Count
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from audit.models import AuditLog
from audit.services import diff_changes, get_client_ip, record_audit

from .models import Permission, Role, UserSession
from .permissions import IsMFAVerified, RequirePermission
from .rbac import ADMIN_LOCKED_PERMISSIONS, user_has_permission
from .serializers import (
    ChangePasswordSerializer,
    LoginSerializer,
    PasswordResetSerializer,
    PermissionSerializer,
    RoleSerializer,
    UserCreateSerializer,
    UserSerializer,
    UserSessionSerializer,
    UserUpdateSerializer,
    Verify2FASerializer,
)
from .throttles import LoginRateThrottle, Verify2FARateThrottle

User = get_user_model()
MFA_CHALLENGE_SALT = "surveillance.mfa.challenge.v1"


def _make_qr_data_url(uri: str) -> str:
    img = qrcode.make(uri)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _issue_mfa_tokens(user: User, request=None) -> dict[str, str]:
    refresh = RefreshToken.for_user(user)
    exp_ts = refresh.get("exp")
    expires_at = (
        datetime.fromtimestamp(exp_ts, tz=dt_timezone.utc)
        if exp_ts
        else timezone.now() + settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"]
    )
    user_agent = ((request.META.get("HTTP_USER_AGENT", "") if request else "") or "")[:255]
    ip = get_client_ip(request) if request else None
    session = UserSession.objects.create(
        user=user,
        refresh_jti=str(refresh.get("jti", "")),
        ip_address=ip,
        user_agent=user_agent,
        expires_at=expires_at,
    )
    refresh["role"] = user.role
    refresh["username"] = user.username
    refresh["mfa_verified"] = True
    refresh["session_id"] = str(session.id)
    access = refresh.access_token
    access["role"] = user.role
    access["username"] = user.username
    access["mfa_verified"] = True
    access["session_id"] = str(session.id)
    return {
        "access": str(access),
        "refresh": str(refresh),
        "session_id": str(session.id),
    }


def _current_session_id(request) -> str | None:
    token = request.auth
    return token.get("session_id") if token is not None and hasattr(token, "get") else None


def _password_mark(user: User) -> str:
    """Ties a 2FA challenge to the password that opened it."""
    return user.get_session_auth_hash()[:16]


def _revoke_sessions(user: User, *, by: User, reason: str, keep: str | None = None) -> int:
    sessions = UserSession.objects.filter(
        user=user, revoked_at__isnull=True, expires_at__gt=timezone.now()
    )
    if keep:
        sessions = sessions.exclude(pk=keep)
    return sessions.update(revoked_at=timezone.now(), revoked_by=by, revoke_reason=reason)


def _locked_response(user: User) -> Response:
    remaining_s = max(1, int((user.locked_until - timezone.now()).total_seconds())) if user.locked_until else 60
    remaining_min = max(1, math.ceil(remaining_s / 60))
    return Response(
        {
            "detail": (
                f"Compte temporairement verrouillé suite à plusieurs tentatives échouées. "
                f"Réessayez dans environ {remaining_min} min ou contactez un administrateur."
            ),
            "locked_until": user.locked_until.isoformat() if user.locked_until else None,
        },
        status=status.HTTP_423_LOCKED,
    )


def _role_snapshot(role: Role) -> dict:
    return {
        "code": role.code,
        "name": role.name,
        "description": role.description,
        "is_system": role.is_system,
        "permissions": sorted(role.permissions.values_list("code", flat=True)),
    }


class LoginView(APIView):
    # An old token left in the browser must not prevent its owner from signing in again.
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LoginRateThrottle]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        username = serializer.validated_data["username"].strip()
        password = serializer.validated_data["password"]
        ip = get_client_ip(request)

        existing = User.objects.filter(username=username).first()
        if existing is not None and existing.is_locked:
            record_audit(
                action="LOGIN_LOCKED_BLOCKED",
                actor=existing,
                target_type="USER",
                target_id=str(existing.pk),
                reason="Tentative de connexion sur un compte temporairement verrouillé",
                ip_address=ip,
            )
            return _locked_response(existing)

        user = authenticate(request=request, username=username, password=password)
        if user is None or not user.is_active:
            if existing is not None and existing.is_active:
                locked_now = existing.record_failed_attempt(
                    max_attempts=settings.LOGIN_MAX_FAILED_ATTEMPTS,
                    lock_minutes=settings.LOGIN_LOCKOUT_MINUTES,
                )
                if locked_now:
                    record_audit(
                        action="ACCOUNT_LOCKED",
                        actor=existing,
                        target_type="USER",
                        target_id=str(existing.pk),
                        reason=(
                            f"Compte verrouillé {settings.LOGIN_LOCKOUT_MINUTES} min après "
                            f"{settings.LOGIN_MAX_FAILED_ATTEMPTS} échecs consécutifs"
                        ),
                        ip_address=ip,
                    )
                    return _locked_response(existing)
            record_audit(
                action="LOGIN_FAILED",
                actor=None,
                actor_username_override=username,
                actor_role_override="UNKNOWN",
                target_type="USER",
                target_id=username,
                reason="Identifiants invalides ou compte inactif",
                ip_address=ip,
            )
            return Response(
                {"detail": "Nom d'utilisateur ou mot de passe incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        challenge = signing.dumps(
            {"uid": user.pk, "username": user.username, "pwd": _password_mark(user)},
            salt=MFA_CHALLENGE_SALT,
        )
        record_audit(
            action="LOGIN_PASSWORD_OK",
            actor=user,
            target_type="USER",
            target_id=str(user.pk),
            reason="Mot de passe vérifié (Argon2) — en attente de validation 2FA TOTP",
            ip_address=ip,
        )

        payload = {
            "mfa_required": True,
            "mfa_challenge_token": challenge,
            "totp_confirmed": user.totp_confirmed,
            "user": {
                "id": user.pk,
                "username": user.username,
                "role": user.role,
                "role_display": user.get_role_display(),
            },
        }
        if not user.totp_confirmed or settings.DEMO_SHOW_TOTP_HELPER:
            uri = user.get_totp_uri()
            payload["otpauth_uri"] = uri
            payload["qr_code_data_url"] = _make_qr_data_url(uri)
            if settings.DEMO_MODE and settings.DEMO_SHOW_TOTP_HELPER:
                payload["demo_totp_secret"] = user.totp_secret
        return Response(payload)


class Verify2FAView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [Verify2FARateThrottle]

    def post(self, request):
        serializer = Verify2FASerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        token_raw = serializer.validated_data["mfa_challenge_token"]
        code = serializer.validated_data["totp_code"]
        ip = get_client_ip(request)

        try:
            data = signing.loads(token_raw, salt=MFA_CHALLENGE_SALT, max_age=300)
        except signing.SignatureExpired:
            return Response(
                {"detail": "Le défi 2FA a expiré. Veuillez vous reconnecter."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        except signing.BadSignature:
            return Response(
                {"detail": "Jeton de défi 2FA invalide."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        user = (
            User.objects.select_related("role_ref")
            .prefetch_related("role_ref__permissions")
            .filter(pk=data.get("uid"), is_active=True)
            .first()
        )
        if user is None:
            return Response(
                {"detail": "Utilisateur introuvable ou inactif."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        if data.get("pwd") != _password_mark(user):
            return Response(
                {"detail": "Le mot de passe a changé. Veuillez vous reconnecter."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if user.is_locked:
            record_audit(
                action="LOGIN_LOCKED_BLOCKED",
                actor=user,
                target_type="USER",
                target_id=str(user.pk),
                reason="Tentative 2FA sur un compte temporairement verrouillé",
                ip_address=ip,
            )
            return _locked_response(user)

        if not user.verify_totp(code):
            locked_now = user.record_failed_attempt(
                max_attempts=settings.LOGIN_MAX_FAILED_ATTEMPTS,
                lock_minutes=settings.LOGIN_LOCKOUT_MINUTES,
            )
            if locked_now:
                record_audit(
                    action="ACCOUNT_LOCKED",
                    actor=user,
                    target_type="USER",
                    target_id=str(user.pk),
                    reason=(
                        f"Compte verrouillé {settings.LOGIN_LOCKOUT_MINUTES} min après "
                        f"{settings.LOGIN_MAX_FAILED_ATTEMPTS} échecs consécutifs (2FA)"
                    ),
                    ip_address=ip,
                )
                return _locked_response(user)
            record_audit(
                action="LOGIN_2FA_FAILED",
                actor=user,
                target_type="USER",
                target_id=str(user.pk),
                reason="Code TOTP 6 chiffres invalide",
                ip_address=ip,
            )
            return Response(
                {"detail": "Code 2FA (TOTP) invalide."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        user.reset_lockout()
        update_fields = []
        if not user.totp_confirmed:
            user.totp_confirmed = True
            update_fields.append("totp_confirmed")
        if ip and user.last_login_ip != ip:
            user.last_login_ip = ip
            update_fields.append("last_login_ip")
        if update_fields:
            user.save(update_fields=update_fields)

        tokens = _issue_mfa_tokens(user, request=request)
        record_audit(
            action="LOGIN_2FA_VERIFIED",
            actor=user,
            target_type="USER",
            target_id=str(user.pk),
            reason="Session agent ouverte après validation 2FA TOTP",
            ip_address=ip,
        )
        return Response(
            {
                **tokens,
                "user": UserSerializer(user).data,
            }
        )


class RefreshView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        refresh_str = request.data.get("refresh", "")
        if not refresh_str:
            return Response({"detail": "Token refresh requis."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            refresh = RefreshToken(refresh_str)
            if not refresh.get("mfa_verified", False):
                return Response(
                    {"detail": "Refresh token sans validation 2FA."},
                    status=status.HTTP_401_UNAUTHORIZED,
                )
            user_id = refresh.get("user_id")
            user = User.objects.filter(pk=user_id, is_active=True).first()
            if not user:
                return Response({"detail": "Utilisateur introuvable."}, status=status.HTTP_401_UNAUTHORIZED)
            session_id = refresh.get("session_id")
            if session_id:
                session = UserSession.objects.filter(pk=session_id, user=user).first()
                if session is None or not session.is_active:
                    return Response(
                        {"detail": "Cette session a été révoquée. Veuillez vous reconnecter."},
                        status=status.HTTP_401_UNAUTHORIZED,
                    )
                session.last_seen_at = timezone.now()
                session.save(update_fields=["last_seen_at"])
            access = refresh.access_token
            access["role"] = user.role
            access["username"] = user.username
            access["mfa_verified"] = True
            if session_id:
                access["session_id"] = str(session_id)
            return Response({"access": str(access)})
        except TokenError:
            return Response({"detail": "Token refresh invalide ou expiré."}, status=status.HTTP_401_UNAUTHORIZED)


class LogoutView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified]

    def post(self, request):
        token = request.auth
        session_id = token.get("session_id") if token is not None and hasattr(token, "get") else None
        if session_id:
            UserSession.objects.filter(
                pk=session_id, user=request.user, revoked_at__isnull=True
            ).update(
                revoked_at=timezone.now(),
                revoked_by=request.user,
                revoke_reason="Déconnexion explicite de l'utilisateur",
            )
        record_audit(
            action="LOGOUT",
            actor=request.user,
            target_type="USER",
            target_id=str(request.user.pk),
            reason="Déconnexion explicite de l'utilisateur",
            ip_address=get_client_ip(request),
        )
        return Response({"detail": "Déconnecté."})


class MeView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified]

    def get(self, request):
        user = (
            User.objects.select_related("role_ref")
            .prefetch_related("role_ref__permissions")
            .get(pk=request.user.pk)
        )
        return Response(UserSerializer(user).data)


class ChangePasswordView(APIView):
    """A user changes their own password; their other sessions are closed."""

    permission_classes = [IsAuthenticated, IsMFAVerified]

    def post(self, request):
        ip = get_client_ip(request)
        with transaction.atomic():
            user = User.objects.select_for_update().get(pk=request.user.pk)
            if user.is_locked:
                return _locked_response(user)
            serializer = ChangePasswordSerializer(data=request.data, context={"user": user})
            serializer.is_valid(raise_exception=True)

            # An unattended session must not allow guessing the password without limit.
            if not user.check_password(serializer.validated_data["current_password"]):
                locked_now = user.record_failed_attempt(
                    max_attempts=settings.LOGIN_MAX_FAILED_ATTEMPTS,
                    lock_minutes=settings.LOGIN_LOCKOUT_MINUTES,
                )
                record_audit(
                    action="ACCOUNT_LOCKED" if locked_now else "USER_PASSWORD_CHANGE_FAILED",
                    actor=user,
                    target_type="USER",
                    target_id=str(user.pk),
                    reason="Changement de mot de passe refusé : mot de passe actuel incorrect",
                    ip_address=ip,
                )
                if locked_now:
                    return _locked_response(user)
                return Response(
                    {"current_password": ["Le mot de passe actuel est incorrect."]},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            user.set_password(serializer.validated_data["password"])
            user.save(update_fields=["password"])
            user.reset_lockout()
            closed = _revoke_sessions(
                user, by=user, reason="Changement du mot de passe", keep=_current_session_id(request)
            )
            record_audit(
                action="USER_PASSWORD_CHANGED",
                actor=user,
                target_type="USER",
                target_id=str(user.pk),
                reason=f"{user.username} a changé son mot de passe",
                metadata={"username": user.username, "sessions_closed": closed},
                ip_address=ip,
            )
        return Response({"detail": "Mot de passe changé.", "sessions_closed": closed})


class PermissionListView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("roles:manage")]

    def get(self, request):
        perms = Permission.objects.all().order_by("category", "code")
        return Response(PermissionSerializer(perms, many=True).data)


class RoleListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("roles:manage")()]
        return [IsAuthenticated(), IsMFAVerified()]

    def get(self, request):
        roles = (
            Role.objects.prefetch_related("permissions")
            .annotate(annotated_users_count=Count("users"))
            .order_by("-is_system", "name")
        )
        return Response(RoleSerializer(roles, many=True).data)

    def post(self, request):
        serializer = RoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            role = serializer.save()
            snapshot = _role_snapshot(role)
            record_audit(
                action="ROLE_CREATED",
                actor=request.user,
                target_type="ROLE",
                target_id=str(role.id),
                reason=f"Création du rôle {role.name} ({role.code})",
                metadata=snapshot,
                ip_address=get_client_ip(request),
            )
        role = Role.objects.prefetch_related("permissions").annotate(annotated_users_count=Count("users")).get(pk=role.pk)
        return Response(RoleSerializer(role).data, status=status.HTTP_201_CREATED)


class RoleDetailView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [
                IsAuthenticated(),
                IsMFAVerified(),
                RequirePermission("roles:manage", "users:manage", any_of=True)(),
            ]
        return [IsAuthenticated(), IsMFAVerified(), RequirePermission("roles:manage")()]

    def get(self, request, role_id):
        role = get_object_or_404(
            Role.objects.prefetch_related("permissions").annotate(annotated_users_count=Count("users")),
            pk=role_id,
        )
        return Response(RoleSerializer(role).data)

    def patch(self, request, role_id):
        with transaction.atomic():
            role = get_object_or_404(Role.objects.prefetch_related("permissions"), pk=role_id)
            before = _role_snapshot(role)
            serializer = RoleSerializer(role, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)

            next_perms = serializer.validated_data.get("permissions")
            if next_perms is not None:
                next_set = set(next_perms)
                if role.code == User.Role.ADMIN:
                    missing_locked = ADMIN_LOCKED_PERMISSIONS - next_set
                    if missing_locked:
                        return Response(
                            {
                                "detail": (
                                    "Le rôle Administrateur doit conserver les permissions "
                                    f"{', '.join(sorted(missing_locked))}."
                                )
                            },
                            status=status.HTTP_409_CONFLICT,
                        )
                if (
                    request.user.role == role.code
                    and "roles:manage" not in next_set
                ):
                    return Response(
                        {"detail": "Vous ne pouvez pas retirer la gestion des rôles de votre propre rôle."},
                        status=status.HTTP_409_CONFLICT,
                    )

            role = serializer.save()
            role = Role.objects.prefetch_related("permissions").annotate(annotated_users_count=Count("users")).get(pk=role.pk)
            after = _role_snapshot(role)
            changes = diff_changes(before, after)
            if changes:
                record_audit(
                    action="ROLE_UPDATED",
                    actor=request.user,
                    target_type="ROLE",
                    target_id=str(role.id),
                    reason=f"Modification du rôle {role.name} ({', '.join(changes)})",
                    metadata={"code": role.code, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(RoleSerializer(role).data)

    def delete(self, request, role_id):
        with transaction.atomic():
            role = get_object_or_404(Role.objects.prefetch_related("permissions"), pk=role_id)
            if role.is_system:
                return Response(
                    {"detail": "Les rôles système ne peuvent pas être supprimés."},
                    status=status.HTTP_409_CONFLICT,
                )
            if role.users.exists():
                return Response(
                    {"detail": "Des utilisateurs utilisent encore ce rôle : réassignez-les avant suppression."},
                    status=status.HTTP_409_CONFLICT,
                )
            snapshot = _role_snapshot(role)
            role.delete()
            record_audit(
                action="ROLE_DELETED",
                actor=request.user,
                target_type="ROLE",
                target_id=str(role_id),
                reason=f"Suppression du rôle {snapshot['name']} ({snapshot['code']})",
                metadata=snapshot,
                ip_address=get_client_ip(request),
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserListCreateView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("users:manage")]

    def get(self, request):
        users = (
            User.objects.select_related("role_ref")
            .prefetch_related("role_ref__permissions")
            .all()
            .order_by("username")
        )
        return Response(UserSerializer(users, many=True).data)

    def post(self, request):
        serializer = UserCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        record_audit(
            action="USER_CREATED",
            actor=request.user,
            target_type="USER",
            target_id=str(user.pk),
            reason=f"Création du compte {user.username} ({user.role})",
            metadata={"username": user.username, "role": user.role},
            ip_address=get_client_ip(request),
        )
        data = UserSerializer(user).data
        data["otpauth_uri"] = user.get_totp_uri()
        data["qr_code_data_url"] = _make_qr_data_url(data["otpauth_uri"])
        return Response(data, status=status.HTTP_201_CREATED)


class UserDetailView(APIView):
    """
    Modification d'un compte. Il n'y a volontairement pas de suppression : un compte
    ayant agi doit rester identifiable dans le journal d'audit, on le désactive.
    """

    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("users:manage")]

    def patch(self, request, user_id):
        with transaction.atomic():
            user = get_object_or_404(User.objects.select_for_update(), pk=user_id)
            serializer = UserUpdateSerializer(user, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            new = serializer.validated_data

            # An admin can never lock themselves out, so one active admin always remains.
            if user.pk == request.user.pk:
                if new.get("is_active") is False:
                    return Response(
                        {"detail": "Vous ne pouvez pas désactiver votre propre compte."},
                        status=status.HTTP_409_CONFLICT,
                    )
                if new.get("role", user.role) != user.role:
                    return Response(
                        {"detail": "Vous ne pouvez pas modifier votre propre rôle."},
                        status=status.HTTP_409_CONFLICT,
                    )

            before = {field: getattr(user, field) for field in new}
            leaves_admin = user.role == User.Role.ADMIN and new.get("role", user.role) != User.Role.ADMIN
            user = serializer.save()
            if leaves_admin and (user.is_staff or user.is_superuser):
                user.is_staff = False
                user.is_superuser = False
                user.save(update_fields=["is_staff", "is_superuser"])

            changes = diff_changes(before, {field: getattr(user, field) for field in new})
            if changes:
                if "is_active" in changes:
                    action = "USER_ACTIVATED" if user.is_active else "USER_DEACTIVATED"
                else:
                    action = "USER_UPDATED"
                record_audit(
                    action=action,
                    actor=request.user,
                    target_type="USER",
                    target_id=str(user.pk),
                    reason=f"Modification du compte {user.username} ({', '.join(changes)})",
                    metadata={"username": user.username, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(UserSerializer(user).data)


class UserResetPasswordView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("users:manage")]

    def post(self, request, user_id):
        user = get_object_or_404(User, pk=user_id)
        serializer = PasswordResetSerializer(data=request.data, context={"user": user})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            user.set_password(serializer.validated_data["password"])
            user.save(update_fields=["password"])
            closed = _revoke_sessions(
                user,
                by=request.user,
                reason="Réinitialisation du mot de passe",
                keep=_current_session_id(request) if user.pk == request.user.pk else None,
            )
            record_audit(
                action="USER_PASSWORD_RESET",
                actor=request.user,
                target_type="USER",
                target_id=str(user.pk),
                reason=f"Réinitialisation du mot de passe de {user.username}",
                metadata={"username": user.username, "sessions_closed": closed},
                ip_address=get_client_ip(request),
            )
        return Response(UserSerializer(user).data)


class UserReset2FAView(APIView):
    """New TOTP secret: the user enrols again from the QR code shown at their next login."""

    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("users:manage")]

    def post(self, request, user_id):
        user = get_object_or_404(User, pk=user_id)
        if user.pk == request.user.pk:
            return Response(
                {"detail": "Un autre administrateur doit réinitialiser votre double authentification."},
                status=status.HTTP_409_CONFLICT,
            )
        with transaction.atomic():
            user.totp_secret = pyotp.random_base32()
            user.totp_confirmed = False
            user.save(update_fields=["totp_secret", "totp_confirmed"])
            closed = _revoke_sessions(
                user, by=request.user, reason="Réinitialisation de la double authentification"
            )
            record_audit(
                action="USER_2FA_RESET",
                actor=request.user,
                target_type="USER",
                target_id=str(user.pk),
                reason=f"Réinitialisation de la 2FA de {user.username}",
                metadata={"username": user.username, "sessions_closed": closed},
                ip_address=get_client_ip(request),
            )
        return Response(UserSerializer(user).data)


class UserUnlockView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("users:manage")]

    def post(self, request, user_id):
        user = get_object_or_404(User, pk=user_id)
        user.reset_lockout()
        record_audit(
            action="ACCOUNT_UNLOCKED",
            actor=request.user,
            target_type="USER",
            target_id=str(user.pk),
            reason=f"Déverrouillage manuel du compte {user.username}",
            metadata={"username": user.username},
            ip_address=get_client_ip(request),
        )
        return Response(UserSerializer(user).data)


class SessionListView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified]

    def get(self, request):
        want_all = request.query_params.get("all", "").lower() in ("1", "true", "yes")
        include_revoked = request.query_params.get("include_revoked", "").lower() in ("1", "true", "yes")
        can_manage_all = user_has_permission(request.user, "users:manage")
        qs = UserSession.objects.select_related("user", "user__role_ref", "revoked_by")
        if want_all and can_manage_all:
            pass
        else:
            qs = qs.filter(user=request.user)
        if not include_revoked:
            qs = qs.filter(revoked_at__isnull=True, expires_at__gt=timezone.now())
        current_session_id = (
            request.auth.get("session_id")
            if request.auth is not None and hasattr(request.auth, "get")
            else None
        )
        sessions = qs.order_by("-last_seen_at", "-created_at")[:100]
        return Response(
            UserSessionSerializer(
                sessions, many=True, context={"current_session_id": current_session_id}
            ).data
        )


class SessionRevokeView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified]

    def post(self, request, session_id):
        session = get_object_or_404(UserSession.objects.select_related("user"), pk=session_id)
        can_manage_all = user_has_permission(request.user, "users:manage")
        if session.user_id != request.user.pk and not can_manage_all:
            return Response(
                {"detail": "Vous ne pouvez pas révoquer la session d'un autre utilisateur."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if session.revoked_at is None:
            session.revoked_at = timezone.now()
            session.revoked_by = request.user
            session.revoke_reason = (
                "Révocation par l'administrateur"
                if session.user_id != request.user.pk
                else "Révocation par l'utilisateur"
            )
            session.save(update_fields=["revoked_at", "revoked_by", "revoke_reason"])
            record_audit(
                action="SESSION_REVOKED",
                actor=request.user,
                target_type="SESSION",
                target_id=str(session.id),
                reason=f"{session.revoke_reason} ({session.user.username})",
                metadata={"session_username": session.user.username, "ip_address": session.ip_address},
                ip_address=get_client_ip(request),
            )
        current_session_id = (
            request.auth.get("session_id")
            if request.auth is not None and hasattr(request.auth, "get")
            else None
        )
        return Response(
            UserSessionSerializer(
                session, context={"current_session_id": current_session_id}
            ).data
        )


class SecurityStatusView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("stats:overview")]

    def get(self, request):
        now = timezone.now()
        since_24h = now - timedelta(hours=24)
        active_sessions = UserSession.objects.filter(revoked_at__isnull=True, expires_at__gt=now).count()
        locked_users = User.objects.filter(locked_until__gt=now).count()
        failed_24h = AuditLog.objects.filter(
            timestamp__gte=since_24h,
            action__in=["LOGIN_FAILED", "LOGIN_2FA_FAILED", "LOGIN_LOCKED_BLOCKED"],
        ).count()
        return Response(
            {
                "password_hasher": "Argon2id",
                "mfa_enforced": True,
                "worm_storage_mode": "GOVERNANCE (Object Lock)",
                "audit_chain_algorithm": "SHA-256",
                "throttle_rates": settings.REST_FRAMEWORK.get("DEFAULT_THROTTLE_RATES", {}),
                "lockout_max_attempts": settings.LOGIN_MAX_FAILED_ATTEMPTS,
                "lockout_minutes": settings.LOGIN_LOCKOUT_MINUTES,
                "debug_mode": bool(settings.DEBUG),
                "demo_mode": bool(settings.DEMO_MODE),
                "active_sessions_count": active_sessions,
                "locked_users_count": locked_users,
                "failed_logins_24h": failed_24h,
                "security_headers": {
                    "x_frame_options": settings.X_FRAME_OPTIONS,
                    "nosniff": settings.SECURE_CONTENT_TYPE_NOSNIFF,
                    "referrer_policy": settings.REFERRER_POLICY,
                },
            }
        )
