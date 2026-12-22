from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

from .models import UserSession


class SessionAwareJWTAuthentication(JWTAuthentication):
    """JWT authentication that immediately rejects tokens whose server-side session was revoked."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        session_id = validated_token.get("session_id")
        if session_id:
            session = (
                UserSession.objects.filter(pk=session_id, user_id=user.pk)
                .only("id", "revoked_at", "expires_at")
                .first()
            )
            if session is None or session.revoked_at is not None or session.expires_at <= timezone.now():
                raise AuthenticationFailed(
                    "Cette session a été révoquée ou a expiré. Veuillez vous reconnecter.",
                    code="session_revoked",
                )
        return user
