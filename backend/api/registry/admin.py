from django.contrib import admin

from .models import SyntheticOwner, SyntheticVehicle, VehicleDocument


@admin.register(SyntheticOwner)
class SyntheticOwnerAdmin(admin.ModelAdmin):
    list_display = ("full_name", "commune", "phone_synthetic", "is_synthetic")
    search_fields = ("full_name", "commune", "address")


@admin.register(SyntheticVehicle)
class SyntheticVehicleAdmin(admin.ModelAdmin):
    list_display = (
        "plate_number",
        "plate_format",
        "brand_model",
        "color",
        "registration_region",
        "owner",
        "is_synthetic",
    )
    list_filter = ("plate_format", "registration_region", "vehicle_type")
    search_fields = ("plate_number", "plate_normalized", "owner__full_name", "brand_model")


@admin.register(VehicleDocument)
class VehicleDocumentAdmin(admin.ModelAdmin):
    list_display = (
        "vehicle",
        "doc_type",
        "reference_number",
        "issuer",
        "expires_at",
        "admin_status",
        "grace_days",
        "source_system",
        "is_synthetic",
    )
    list_filter = ("doc_type", "admin_status", "source_system")
    search_fields = ("vehicle__plate_number", "reference_number", "issuer")
