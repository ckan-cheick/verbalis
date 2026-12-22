from django.conf import settings
from rest_framework.permissions import BasePermission

from .rbac import user_has_any_permission, user_has_permission


def RequirePermission(*codes: str, any_of: bool = False):
    """Build a DRF permission class enforcing one or more dynamic RBAC permission codes."""
    required = tuple(codes)

    class _DynamicPermission(BasePermission):
        message = (
            f"Permission requise : {' ou '.join(required)}."
            if any_of
            else f"Permission requise : {', '.join(required)}."
        )

        def has_permission(self, request, view) -> bool:
            user = request.user
            if not user or not user.is_authenticated:
                return False
            if any_of:
                return user_has_any_permission(user, required)
            return all(user_has_permission(user, code) for code in required)

    return _DynamicPermission


class IsMFAVerified(BasePermission):
    message = "Authentification à deux facteurs (2FA TOTP) requise."

    def has_permission(self, request, view) -> bool:
        if not request.user or not request.user.is_authenticated:
            return False
        token = getattr(request, "auth", None)
        if token is None:
            return False
        return bool(token.get("mfa_verified", False))


class IsSupervisorOrAdmin(BasePermission):
    message = "Action réservée aux comptes disposant du droit de supervision."

    def has_permission(self, request, view) -> bool:
        return bool(
            request.user
            and request.user.is_authenticated
            and user_has_permission(request.user, "dossiers:supervise")
        )


class IsAdminRole(BasePermission):
    message = "Action réservée aux comptes d'administration."

    def has_permission(self, request, view) -> bool:
        return bool(
            request.user
            and request.user.is_authenticated
            and user_has_any_permission(request.user, ("users:manage", "roles:manage"))
        )


class IsWorkerToken(BasePermission):
    message = "Jeton worker interne invalide."

    def has_permission(self, request, view) -> bool:
        provided = request.headers.get("X-Worker-Token", "")
        expected = getattr(settings, "WORKER_API_TOKEN", "")
        return bool(expected and provided and provided == expected)
