import time
from pathlib import Path
from urllib.parse import urlparse

from django.conf import settings
from django.contrib.gis.geos import Point
from django.core import signing
from django.utils.text import slugify
from rest_framework import serializers

from .ai_status import TO_TRAIN, codes_to_train
from .models import AdminDivision, Camera, InfractionType, Region, Site, Zone

BLOCKED_STREAM_HOSTS = {"minio", "postgres", "sr-minio", "sr-postgres", "169.254.169.254", "metadata.google.internal"}
# FORWARD / BACKWARD: side of the stop line the vehicles drive to, whatever its angle.
ALLOWED_DIRECTIONS = ("FORWARD", "BACKWARD")
CROSSING_DIRECTIONS = ("ANY", "TOP_TO_BOTTOM", "BOTTOM_TO_TOP", "FORWARD", "BACKWARD")
ALLOWED_STREAM_SCHEMES = {"rtsp", "rtsps", "http", "https", "loop"}


class ZoneSerializer(serializers.ModelSerializer):
    coordinates = serializers.SerializerMethodField()
    camera_count = serializers.IntegerField(source="cameras.count", read_only=True)

    class Meta:
        model = Zone
        fields = ["id", "code", "name", "city", "description", "coordinates", "camera_count"]

    def get_coordinates(self, obj):
        if obj.area is None:
            return []
        return [[float(lon), float(lat)] for lon, lat in obj.area.coords[0]]


class PipelineStatusField(serializers.CharField):
    """The catalogue's status, except for detections whose model is not proven yet."""

    def __init__(self, **kwargs):
        super().__init__(source="*", read_only=True, **kwargs)

    def to_representation(self, infraction):
        active = infraction.pipeline_status == InfractionType.PipelineStatus.ACTIVE_MVP
        return TO_TRAIN if active and infraction.code in codes_to_train() else infraction.pipeline_status


class InfractionTypeMiniSerializer(serializers.ModelSerializer):
    pipeline_status = PipelineStatusField()

    class Meta:
        model = InfractionType
        fields = ["id", "code", "short_label", "pipeline_status"]


class InfractionTypeSerializer(serializers.ModelSerializer):
    category_group_display = serializers.CharField(source="get_category_group_display", read_only=True)
    pipeline_status = PipelineStatusField()
    is_builtin = serializers.BooleanField(read_only=True)
    cameras_count = serializers.IntegerField(read_only=True)
    dossiers_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = InfractionType
        fields = [
            "id",
            "code",
            "label",
            "short_label",
            "category_group",
            "category_group_display",
            "target_vehicles",
            "legal_reference",
            "fine_amount_fcfa",
            "required_evidence_kinds",
            "pipeline_status",
            "requires_roi",
            "default_supervision_threshold",
            "is_active",
            "is_builtin",
            "cameras_count",
            "dossiers_count",
        ]


class InfractionTypeWriteSerializer(serializers.ModelSerializer):
    """Only what an administrator may set; the code and pipeline status belong to the AI worker."""

    default_supervision_threshold = serializers.FloatField(min_value=0, max_value=1, required=False)

    class Meta:
        model = InfractionType
        fields = [
            "label",
            "short_label",
            "category_group",
            "target_vehicles",
            "legal_reference",
            "fine_amount_fcfa",
            "default_supervision_threshold",
            "is_active",
        ]

    def validate_label(self, value):
        same = InfractionType.objects.filter(label__iexact=value)
        if self.instance:
            same = same.exclude(pk=self.instance.pk)
        if same.exists():
            raise serializers.ValidationError("Une infraction porte déjà cet intitulé.")
        return value

    def create(self, validated_data):
        base = slugify(validated_data["short_label"]).replace("-", "_").upper()[:34] or "INFRACTION"
        code, number = base, 1
        while InfractionType.objects.filter(code=code).exists():
            number += 1
            code = f"{base}_{number}"
        return InfractionType.objects.create(code=code, **validated_data)


class CameraSerializer(serializers.ModelSerializer):
    zone_code = serializers.SerializerMethodField()
    zone_name = serializers.SerializerMethodField()
    site_code = serializers.CharField(source="site.code", read_only=True, default=None)
    site_name = serializers.CharField(source="site.name", read_only=True, default=None)
    region_pcode = serializers.CharField(source="site.region.pcode", read_only=True, default=None)
    region_name = serializers.CharField(source="site.region.name", read_only=True, default=None)
    circonscription_name = serializers.SerializerMethodField()
    locality_label = serializers.CharField(source="site.locality_label", read_only=True, default="")
    camera_role_display = serializers.CharField(source="get_camera_role_display", read_only=True)
    stream_status_display = serializers.CharField(source="get_stream_status_display", read_only=True)
    health_state = serializers.SerializerMethodField()
    health_label = serializers.SerializerMethodField()
    has_stream_url = serializers.SerializerMethodField()
    live_frame_url = serializers.SerializerMethodField()
    infraction_types = InfractionTypeMiniSerializer(many=True, read_only=True)
    infraction_type_codes = serializers.ListField(
        child=serializers.CharField(), write_only=True, required=False
    )
    latitude = serializers.SerializerMethodField()
    longitude = serializers.SerializerMethodField()
    lat = serializers.FloatField(write_only=True, required=False)
    lon = serializers.FloatField(write_only=True, required=False)

    class Meta:
        model = Camera
        fields = [
            "id",
            "code",
            "name",
            "zone",
            "zone_code",
            "zone_name",
            "site",
            "site_code",
            "site_name",
            "region_pcode",
            "region_name",
            "circonscription_name",
            "locality_label",
            "camera_role",
            "camera_role_display",
            "infraction_types",
            "infraction_type_codes",
            "roi_config",
            "stream_url",
            "has_stream_url",
            "live_monitoring_enabled",
            "stream_status",
            "stream_status_display",
            "health_state",
            "health_label",
            "live_fps",
            "last_frame_at",
            "last_stream_error",
            "live_dossiers_count",
            "live_frame_url",
            "address_label",
            "direction",
            "fps_nominal",
            "is_active",
            "latitude",
            "longitude",
            "lat",
            "lon",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "zone_code",
            "zone_name",
            "site_code",
            "site_name",
            "region_pcode",
            "region_name",
            "circonscription_name",
            "locality_label",
            "camera_role_display",
            "infraction_types",
            "has_stream_url",
            "stream_status",
            "stream_status_display",
            "health_state",
            "health_label",
            "live_fps",
            "last_frame_at",
            "last_stream_error",
            "live_dossiers_count",
            "live_frame_url",
            "latitude",
            "longitude",
        ]

    def validate_stream_url(self, value: str) -> str:
        val = (value or "").strip()
        if not val:
            return ""
        parsed = urlparse(val)
        scheme = (parsed.scheme or "").lower()
        if scheme not in ALLOWED_STREAM_SCHEMES:
            raise serializers.ValidationError(
                "Schéma non autorisé. Utilisez rtsp://, rtsps://, http://, https:// ou loop://."
            )
        if scheme == "loop":
            filename = (parsed.netloc + parsed.path).lstrip("/")
            if not filename or "/" in filename or "\\" in filename or ".." in filename:
                raise serializers.ValidationError(
                    "Format loop:// invalide. Exemple : loop://01_bamako_sans_casque_nominal.mp4"
                )
            return f"loop://{filename}"
        host = (parsed.hostname or "").lower()
        if not host:
            raise serializers.ValidationError("Hôte manquant dans l'URL du flux caméra.")
        if host in BLOCKED_STREAM_HOSTS:
            raise serializers.ValidationError("Cet hôte interne n'est pas autorisé comme source caméra.")
        return val

    def validate_roi_config(self, value):
        if value in (None, ""):
            return {}
        if not isinstance(value, dict):
            raise serializers.ValidationError("roi_config doit être un objet JSON.")
        tl = value.get("traffic_light_box")
        if tl is not None:
            if (
                not isinstance(tl, list)
                or len(tl) != 4
                or not all(isinstance(v, (int, float)) and 0.0 <= float(v) <= 1.0 for v in tl)
            ):
                raise serializers.ValidationError(
                    "traffic_light_box doit contenir 4 nombres normalisés [x1, y1, x2, y2] entre 0 et 1."
                )
        for key in ("stop_line", "wrong_way_line"):
            line = value.get(key)
            if line is not None and (
                not isinstance(line, list)
                or len(line) != 2
                or not all(
                    isinstance(pt, list)
                    and len(pt) == 2
                    and all(isinstance(v, (int, float)) and 0.0 <= float(v) <= 1.0 for v in pt)
                    for pt in line
                )
            ):
                raise serializers.ValidationError(
                    f"{key} doit contenir 2 points normalisés [[x1, y1], [x2, y2]] entre 0 et 1."
                )
        direction = value.get("crossing_direction")
        if direction is not None and direction not in CROSSING_DIRECTIONS:
            raise serializers.ValidationError(
                f"crossing_direction doit valoir {', '.join(CROSSING_DIRECTIONS)}."
            )
        # Without it, nobody could tell who drives the wrong way.
        allowed = value.get("allowed_direction")
        if (allowed is not None or value.get("wrong_way_line")) and allowed not in ALLOWED_DIRECTIONS:
            raise serializers.ValidationError(
                f"allowed_direction doit valoir {' ou '.join(ALLOWED_DIRECTIONS)}."
            )
        return value

    def get_health_state(self, obj):
        from dossiers.live_events import compute_camera_health

        return compute_camera_health(obj)[0]

    def get_health_label(self, obj):
        from dossiers.live_events import compute_camera_health

        return compute_camera_health(obj)[1]

    def get_has_stream_url(self, obj):
        return bool(obj.stream_url)

    def get_live_frame_url(self, obj):
        live_path = Path(settings.DATA_DIR) / "live" / f"{obj.code}.jpg"
        if not obj.live_monitoring_enabled and not live_path.is_file():
            return None
        from dossiers.serializers import MEDIA_SIGNER_SALT, MEDIA_WINDOW_SECONDS

        exp = ((int(time.time()) // MEDIA_WINDOW_SECONDS) + 2) * MEDIA_WINDOW_SECONDS
        token = signing.Signer(salt=MEDIA_SIGNER_SALT).sign(f"{obj.id}.camera_live.{exp}")
        request = self.context.get("request")
        rel = f"/api/cameras/{obj.id}/live-frame/"
        base = request.build_absolute_uri(rel) if request else rel
        return f"{base}?sig={token}"

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request")
        user = getattr(request, "user", None)
        is_admin = bool(user and getattr(user, "is_authenticated", False) and getattr(user, "role", "") == "ADMIN")
        if not is_admin:
            data["stream_url"] = ""
        return data

    def get_zone_code(self, obj):
        return obj.zone.code if obj.zone else None

    def get_zone_name(self, obj):
        return obj.zone.name if obj.zone else None

    def get_circonscription_name(self, obj):
        if obj.site and obj.site.circonscription:
            return obj.site.circonscription.name
        return None

    def get_latitude(self, obj):
        return obj.latitude

    def get_longitude(self, obj):
        return obj.longitude

    def create(self, validated_data):
        codes = validated_data.pop("infraction_type_codes", None)
        lat = validated_data.pop("lat", None)
        lon = validated_data.pop("lon", None)
        site = validated_data.get("site")
        if lat is not None and lon is not None:
            validated_data["location"] = Point(lon, lat, srid=4326)
        elif site is not None:
            validated_data["location"] = Point(site.longitude, site.latitude, srid=4326)
        else:
            validated_data["location"] = Point(-8.0029, 12.6392, srid=4326)
        if not validated_data.get("address_label") and site is not None:
            validated_data["address_label"] = site.address_label
        cam = super().create(validated_data)
        if codes is not None:
            cam.infraction_types.set(InfractionType.objects.filter(code__in=codes))
        return cam

    def update(self, instance, validated_data):
        codes = validated_data.pop("infraction_type_codes", None)
        lat = validated_data.pop("lat", None)
        lon = validated_data.pop("lon", None)
        if lat is not None and lon is not None:
            validated_data["location"] = Point(lon, lat, srid=4326)
        elif validated_data.get("site") and validated_data["site"].pk != instance.site_id:
            # A camera moved to another site stands there until someone places it precisely.
            site = validated_data["site"]
            validated_data["location"] = Point(site.longitude, site.latitude, srid=4326)
        cam = super().update(instance, validated_data)
        if codes is not None:
            cam.infraction_types.set(InfractionType.objects.filter(code__in=codes))
        return cam


class SiteSerializer(serializers.ModelSerializer):
    site_type_display = serializers.CharField(source="get_site_type_display", read_only=True)
    region = serializers.PrimaryKeyRelatedField(
        queryset=Region.objects.all(), required=False, allow_null=True
    )
    region_pcode = serializers.CharField(source="region.pcode", read_only=True)
    region_name = serializers.CharField(source="region.name", read_only=True)
    region_is_district = serializers.BooleanField(source="region.is_district", read_only=True)
    circonscription_name = serializers.SerializerMethodField()
    circonscription_pcode = serializers.SerializerMethodField()
    latitude = serializers.SerializerMethodField()
    longitude = serializers.SerializerMethodField()
    lat = serializers.FloatField(write_only=True, required=True)
    lon = serializers.FloatField(write_only=True, required=True)
    cameras_count = serializers.IntegerField(source="cameras.count", read_only=True)
    infraction_codes = serializers.SerializerMethodField()

    class Meta:
        model = Site
        fields = [
            "id",
            "code",
            "name",
            "site_type",
            "site_type_display",
            "region",
            "region_pcode",
            "region_name",
            "region_is_district",
            "circonscription",
            "circonscription_name",
            "circonscription_pcode",
            "locality_label",
            "address_label",
            "latitude",
            "longitude",
            "lat",
            "lon",
            "cameras_count",
            "infraction_codes",
            "is_active",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "site_type_display",
            "region_pcode",
            "region_name",
            "region_is_district",
            "circonscription_name",
            "circonscription_pcode",
            "latitude",
            "longitude",
            "cameras_count",
            "infraction_codes",
            "created_at",
        ]

    def get_circonscription_name(self, obj):
        return obj.circonscription.name if obj.circonscription else None

    def get_circonscription_pcode(self, obj):
        return obj.circonscription.pcode if obj.circonscription else None

    def get_latitude(self, obj):
        return obj.latitude

    def get_longitude(self, obj):
        return obj.longitude

    def get_infraction_codes(self, obj):
        codes = set()
        for cam in obj.cameras.all():
            for inf in cam.infraction_types.all():
                codes.add(inf.code)
        return sorted(codes)

    def validate(self, attrs):
        lat = attrs.get("lat")
        lon = attrs.get("lon")
        region = attrs.get("region")
        if lat is not None and lon is not None:
            point = Point(lon, lat, srid=4326)
            detected = Region.objects.filter(geom__contains=point).first()
            if region is None:
                if detected is None:
                    raise serializers.ValidationError(
                        {"lat": "Les coordonnées pointées se trouvent hors des frontières officielles du Mali (20 régions)."}
                    )
                attrs["region"] = detected
        elif region is None and self.instance is None:
            raise serializers.ValidationError({"region": "Fournissez une région ou des coordonnées GPS valides."})

        final_region = attrs.get("region") or getattr(self.instance, "region", None)
        if attrs.get("circonscription") is not None:
            if attrs["circonscription"].region_id != final_region.id:
                raise serializers.ValidationError(
                    {"circonscription": f"Cette circonscription n'appartient pas à : {final_region.name}."}
                )
        elif self.instance is not None and final_region.id != self.instance.region_id:
            # The site moved to another region: its former district no longer applies.
            attrs["circonscription"] = None
        return attrs

    def create(self, validated_data):
        lat = validated_data.pop("lat")
        lon = validated_data.pop("lon")
        validated_data["location"] = Point(lon, lat, srid=4326)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        lat = validated_data.pop("lat", None)
        lon = validated_data.pop("lon", None)
        if lat is not None and lon is not None:
            validated_data["location"] = Point(lon, lat, srid=4326)
        return super().update(instance, validated_data)
