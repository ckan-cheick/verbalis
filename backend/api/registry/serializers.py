from rest_framework import serializers

from .models import (
    SyntheticOwner,
    SyntheticVehicle,
    VehicleDocument,
    compute_vehicle_compliance_summary,
    normalize_plate,
)

FICTIVE_PREFIX = "[FICTIF]"


class SyntheticOwnerSerializer(serializers.ModelSerializer):
    class Meta:
        model = SyntheticOwner
        fields = ["id", "full_name", "address", "commune", "phone_synthetic", "email", "is_synthetic"]

    def validate_full_name(self, value):
        """Every owner stays visibly fictitious, whoever typed the record."""
        return value if value.startswith(FICTIVE_PREFIX) else f"{FICTIVE_PREFIX} {value}"


class VehicleDocumentSerializer(serializers.ModelSerializer):
    doc_type_display = serializers.CharField(source="get_doc_type_display", read_only=True)
    admin_status_display = serializers.CharField(source="get_admin_status_display", read_only=True)
    compliance_status = serializers.SerializerMethodField()
    compliance_label = serializers.SerializerMethodField()
    days_remaining = serializers.SerializerMethodField()

    class Meta:
        model = VehicleDocument
        fields = [
            "id",
            "vehicle",
            "doc_type",
            "doc_type_display",
            "reference_number",
            "issuer",
            "issued_at",
            "expires_at",
            "admin_status",
            "admin_status_display",
            "grace_days",
            "source_system",
            "synced_at",
            "is_synthetic",
            "notes",
            "compliance_status",
            "compliance_label",
            "days_remaining",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "vehicle", "is_synthetic", "created_at", "updated_at"]

    def get_compliance_status(self, obj: VehicleDocument) -> str:
        return obj.compute_compliance()

    def get_compliance_label(self, obj: VehicleDocument) -> str:
        return obj.compliance_label()

    def get_days_remaining(self, obj: VehicleDocument) -> int | None:
        return obj.days_remaining()

    def validate_issuer(self, value: str) -> str:
        cleaned = (value or "").strip()
        if cleaned and not cleaned.startswith(FICTIVE_PREFIX):
            return f"{FICTIVE_PREFIX} {cleaned}"
        return cleaned

    def validate(self, attrs):
        vehicle = self.context.get("vehicle") or getattr(self.instance, "vehicle", None)
        doc_type = attrs.get("doc_type", getattr(self.instance, "doc_type", None))
        admin_status = attrs.get(
            "admin_status",
            getattr(self.instance, "admin_status", VehicleDocument.AdminStatus.ACTIVE),
        )
        issued_at = attrs.get("issued_at", getattr(self.instance, "issued_at", None))
        expires_at = attrs.get("expires_at", getattr(self.instance, "expires_at", None))

        if vehicle is not None and doc_type:
            clash = VehicleDocument.objects.filter(vehicle=vehicle, doc_type=doc_type)
            if self.instance is not None:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError(
                    {"doc_type": "Ce type de document existe déjà pour ce véhicule."}
                )

        if (
            doc_type != VehicleDocument.DocType.REGISTRATION_CARD
            and admin_status
            not in (
                VehicleDocument.AdminStatus.NOT_APPLICABLE,
                *VehicleDocument.BLOCKING_ADMIN_STATUSES,
            )
            and expires_at is None
        ):
            raise serializers.ValidationError(
                {"expires_at": "La date d'expiration est obligatoire pour ce type de document."}
            )

        if issued_at is not None and expires_at is not None and expires_at < issued_at:
            raise serializers.ValidationError(
                {"expires_at": "La date d'expiration doit être postérieure à la date d'émission."}
            )

        return attrs


class SyntheticVehicleSerializer(serializers.ModelSerializer):
    owner = SyntheticOwnerSerializer()
    plate_format_display = serializers.CharField(
        source="get_plate_format_display", read_only=True
    )
    documents = VehicleDocumentSerializer(many=True, read_only=True)
    compliance_summary = serializers.SerializerMethodField()

    class Meta:
        model = SyntheticVehicle
        fields = [
            "id",
            "plate_number",
            "plate_normalized",
            "plate_format",
            "plate_format_display",
            "vehicle_type",
            "brand_model",
            "color",
            "year",
            "registration_region",
            "is_synthetic",
            "notes",
            "owner",
            "documents",
            "compliance_summary",
        ]
        read_only_fields = ["plate_normalized", "is_synthetic", "documents", "compliance_summary"]

    def get_compliance_summary(self, obj: SyntheticVehicle) -> dict:
        return compute_vehicle_compliance_summary(obj)

    def validate_plate_number(self, value):
        normalized = normalize_plate(value)
        if len(normalized) < 4:
            raise serializers.ValidationError("La plaque doit contenir au moins 4 lettres ou chiffres.")
        clash = SyntheticVehicle.objects.filter(plate_normalized=normalized)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("Cette plaque existe déjà dans le registre.")
        return value.strip().upper()

    def create(self, validated_data):
        owner = SyntheticOwner.objects.create(**validated_data.pop("owner"))
        return SyntheticVehicle.objects.create(owner=owner, **validated_data)

    def update(self, instance, validated_data):
        for field, value in (validated_data.pop("owner", None) or {}).items():
            setattr(instance.owner, field, value)
        instance.owner.save()
        return super().update(instance, validated_data)
