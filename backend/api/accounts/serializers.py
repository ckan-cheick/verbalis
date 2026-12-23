from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import Permission, Role, UserSession
from .rbac import normalize_role_code

User = get_user_model()


class PermissionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Permission
        fields = ["id", "code", "name", "category", "description"]


class RoleSerializer(serializers.ModelSerializer):
    code = serializers.CharField(max_length=40, required=False, allow_blank=True)
    permissions = serializers.ListField(
        child=serializers.CharField(max_length=64),
        required=False,
        default=list,
        write_only=True,
    )
    permissions_count = serializers.SerializerMethodField()
    users_count = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = [
            "id",
            "code",
            "name",
            "description",
            "is_system",
            "permissions",
            "permissions_count",
            "users_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "is_system", "permissions_count", "users_count", "created_at", "updated_at"]

    def to_representation(self, instance: Role):
        rep = super().to_representation(instance)
        rep["permissions"] = sorted(p.code for p in instance.permissions.all())
        return rep

    def get_permissions_count(self, obj: Role) -> int:
        return obj.permissions.count()

    def get_users_count(self, obj: Role) -> int:
        if hasattr(obj, "annotated_users_count"):
            return int(obj.annotated_users_count)
        return obj.users.count()

    def validate_name(self, value: str) -> str:
        cleaned = (value or "").strip()
        if len(cleaned) < 2:
            raise serializers.ValidationError("Le nom du rôle doit contenir au moins 2 caractères.")
        return cleaned

    def validate_permissions(self, value: list[str]) -> list[str]:
        unique_codes = list(dict.fromkeys((c or "").strip() for c in value if (c or "").strip()))
        existing = set(Permission.objects.filter(code__in=unique_codes).values_list("code", flat=True))
        unknown = [c for c in unique_codes if c not in existing]
        if unknown:
            raise serializers.ValidationError(f"Permission(s) inconnue(s) : {', '.join(unknown)}.")
        return unique_codes

    def validate(self, attrs):
        if self.instance is None:
            raw_code = attrs.get("code") or attrs.get("name", "")
            code = normalize_role_code(raw_code)
            if len(code) < 2:
                raise serializers.ValidationError({"code": "Le code du rôle doit contenir au moins 2 caractères."})
            if Role.objects.filter(code=code).exists():
                raise serializers.ValidationError({"code": "Un rôle porte déjà ce code."})
            attrs["code"] = code
        else:
            if "code" in attrs:
                next_code = normalize_role_code(attrs["code"])
                if self.instance.is_system and next_code != self.instance.code:
                    raise serializers.ValidationError(
                        {"code": "Le code d'un rôle système ne peut pas être modifié."}
                    )
                if next_code != self.instance.code:
                    if len(next_code) < 2:
                        raise serializers.ValidationError({"code": "Code invalide."})
                    if Role.objects.filter(code=next_code).exclude(pk=self.instance.pk).exists():
                        raise serializers.ValidationError({"code": "Un rôle porte déjà ce code."})
                attrs["code"] = next_code
        return attrs

    def create(self, validated_data):
        perm_codes = validated_data.pop("permissions", [])
        role = Role.objects.create(**validated_data, is_system=False)
        if perm_codes:
            role.permissions.set(Permission.objects.filter(code__in=perm_codes))
        return role

    def update(self, instance: Role, validated_data):
        perm_codes = validated_data.pop("permissions", None)
        old_code = instance.code
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save()
        if instance.code != old_code:
            User.objects.filter(role_ref=instance).update(role=instance.code)
        if perm_codes is not None:
            instance.permissions.set(Permission.objects.filter(code__in=perm_codes))
        return instance


class UserSerializer(serializers.ModelSerializer):
    role_display = serializers.SerializerMethodField()
    role_id = serializers.IntegerField(source="role_ref_id", read_only=True)
    permissions = serializers.SerializerMethodField()
    is_locked = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "first_name",
            "last_name",
            "email",
            "role",
            "role_id",
            "role_display",
            "permissions",
            "badge_number",
            "totp_confirmed",
            "is_active",
            "is_locked",
            "locked_until",
            "failed_login_attempts",
            "last_login_ip",
            "date_joined",
        ]
        read_only_fields = [
            "id",
            "totp_confirmed",
            "is_locked",
            "locked_until",
            "failed_login_attempts",
            "last_login_ip",
            "date_joined",
            "role_display",
            "role_id",
            "permissions",
        ]

    def get_role_display(self, obj) -> str:
        return obj.get_role_display()

    def get_permissions(self, obj) -> list[str]:
        return obj.get_permission_codes()


class UserSessionSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)
    role_display = serializers.SerializerMethodField()
    is_active = serializers.BooleanField(read_only=True)
    is_current = serializers.SerializerMethodField()
    revoked_by_username = serializers.CharField(source="revoked_by.username", read_only=True, default=None)

    class Meta:
        model = UserSession
        fields = [
            "id",
            "user",
            "username",
            "role_display",
            "ip_address",
            "user_agent",
            "created_at",
            "last_seen_at",
            "expires_at",
            "revoked_at",
            "revoked_by_username",
            "revoke_reason",
            "is_active",
            "is_current",
        ]

    def get_role_display(self, obj: UserSession) -> str:
        return obj.user.get_role_display()

    def get_is_current(self, obj: UserSession) -> bool:
        current_id = self.context.get("current_session_id")
        return bool(current_id and str(obj.id) == str(current_id))


def _resolve_role_obj(code: str) -> Role:
    cleaned = (code or "").strip().upper()
    role_obj = Role.objects.filter(code=cleaned).first()
    if role_obj is None:
        raise serializers.ValidationError("Rôle inconnu.")
    return role_obj


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=8)
    role = serializers.CharField(max_length=40, default="AGENT")

    class Meta:
        model = User
        fields = [
            "username",
            "password",
            "first_name",
            "last_name",
            "email",
            "role",
            "badge_number",
        ]

    def validate_role(self, value: str) -> str:
        role_obj = _resolve_role_obj(value)
        self._resolved_role = role_obj
        return role_obj.code

    def create(self, validated_data):
        password = validated_data.pop("password")
        role_obj = getattr(self, "_resolved_role", None) or Role.objects.filter(code=validated_data.get("role", "AGENT")).first()
        user = User(**validated_data, role_ref=role_obj)
        user.set_password(password)
        user.save()
        return user


class UserUpdateSerializer(serializers.ModelSerializer):
    role = serializers.CharField(max_length=40, required=False)

    class Meta:
        model = User
        fields = ["first_name", "last_name", "email", "role", "badge_number", "is_active"]

    def validate_role(self, value: str) -> str:
        role_obj = _resolve_role_obj(value)
        self._resolved_role = role_obj
        return role_obj.code

    def update(self, instance, validated_data):
        if "role" in validated_data and hasattr(self, "_resolved_role"):
            instance.role_ref = self._resolved_role
        return super().update(instance, validated_data)


class PasswordResetSerializer(serializers.Serializer):
    password = serializers.CharField(write_only=True, min_length=8)

    def validate_password(self, value):
        try:
            validate_password(value, user=self.context.get("user"))
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages)) from exc
        return value


class ChangePasswordSerializer(PasswordResetSerializer):
    current_password = serializers.CharField(write_only=True)

    def validate(self, attrs):
        if attrs["password"] == attrs["current_password"]:
            raise serializers.ValidationError(
                {"password": "Choisissez un mot de passe différent de l'actuel."}
            )
        return attrs


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True)


class Verify2FASerializer(serializers.Serializer):
    mfa_challenge_token = serializers.CharField()
    totp_code = serializers.CharField(min_length=6, max_length=10)
