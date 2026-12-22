from rest_framework import serializers

from .models import AuditLog


class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = [
            "id",
            "sequence_number",
            "timestamp",
            "actor_username",
            "actor_role",
            "action",
            "target_type",
            "target_id",
            "reason",
            "metadata",
            "ip_address",
            "prev_hash",
            "entry_hash",
        ]
