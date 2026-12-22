from django.contrib.gis import admin

from .models import Camera, Zone


@admin.register(Zone)
class ZoneAdmin(admin.GISModelAdmin):
    list_display = ("code", "name", "city")
    search_fields = ("code", "name")


@admin.register(Camera)
class CameraAdmin(admin.GISModelAdmin):
    list_display = ("code", "name", "zone", "address_label", "fps_nominal", "is_active")
    list_filter = ("zone", "is_active")
    search_fields = ("code", "name", "address_label")
