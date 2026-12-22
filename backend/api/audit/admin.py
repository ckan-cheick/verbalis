from django.contrib import admin

from .models import AuditLog


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = (
        "sequence_number",
        "timestamp",
        "actor_username",
        "actor_role",
        "action",
        "target_type",
        "target_id",
    )
    list_filter = ("action", "actor_role", "target_type")
    search_fields = ("actor_username", "action", "target_id", "reason", "entry_hash")
    readonly_fields = [f.name for f in AuditLog._meta.fields]

    def has_add_permission(self, request) -> bool:
        return False

    def has_change_permission(self, request, obj=None) -> bool:
        return False

    def has_delete_permission(self, request, obj=None) -> bool:
        return False
