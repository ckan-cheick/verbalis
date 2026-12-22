from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import Permission, Role, User


@admin.register(Permission)
class PermissionAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "category")
    list_filter = ("category",)
    search_fields = ("code", "name", "description")


@admin.register(Role)
class RoleAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "is_system", "updated_at")
    list_filter = ("is_system",)
    search_fields = ("code", "name", "description")
    filter_horizontal = ("permissions",)


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    list_display = ("username", "role", "role_ref", "badge_number", "totp_confirmed", "is_active")
    list_filter = ("role", "totp_confirmed", "is_active")
    fieldsets = BaseUserAdmin.fieldsets + (
        ("Surveillance Routière (Rôle & 2FA)", {"fields": ("role", "role_ref", "badge_number", "totp_secret", "totp_confirmed")}),
    )
    add_fieldsets = BaseUserAdmin.add_fieldsets + (
        ("Surveillance Routière", {"fields": ("role", "role_ref", "badge_number")}),
    )
