import json
import re
from pathlib import Path

from django.conf import settings
from django.contrib.gis.db.models import MultiPolygonField
from django.contrib.gis.db.models.functions import AsGeoJSON
from django.contrib.gis.geos import Point
from django.core import signing
from django.db import transaction
from django.db.models import Count, F, Func, ProtectedError
from django.http import FileResponse, HttpResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, IsWorkerToken, RequirePermission
from audit.services import diff_changes, get_client_ip, record_audit

from .ai_status import active_infractions, watched_codes
from .models import AdminDivision, Camera, InfractionType, Region, Site, Zone
from .serializers import (
    CameraSerializer,
    InfractionTypeSerializer,
    InfractionTypeWriteSerializer,
    SiteSerializer,
    ZoneSerializer,
)


class ZoneListView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "sites:manage", any_of=True),
    ]

    def get(self, request):
        zones = Zone.objects.all().order_by("code")
        return Response(ZoneSerializer(zones, many=True).data)


class RegionGeoListView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "sites:manage", any_of=True),
    ]

    def get(self, request):
        from dossiers.models import Dossier

        sites_by_region = dict(
            Site.objects.values("region_id").annotate(c=Count("id")).values_list("region_id", "c")
        )
        cameras_by_region = dict(
            Camera.objects.filter(site__isnull=False)
            .values("site__region_id")
            .annotate(c=Count("id"))
            .values_list("site__region_id", "c")
        )
        dossiers_by_region = dict(
            Dossier.objects.filter(camera__site__isnull=False)
            .values("camera__site__region_id")
            .annotate(c=Count("id"))
            .values_list("camera__site__region_id", "c")
        )

        regions = (
            Region.objects.annotate(
                simplified_geojson=AsGeoJSON(
                    Func(
                        F("geom"),
                        0.005,
                        function="ST_SimplifyPreserveTopology",
                        output_field=MultiPolygonField(srid=4326),
                    ),
                    precision=5,
                )
            )
            .all()
            .order_by("pcode")
        )

        features = []
        total_pop = 0
        for reg in regions:
            pop = int(reg.population_2022 or 0)
            total_pop += pop
            centroid = [float(reg.centroid.x), float(reg.centroid.y)] if reg.centroid else None
            features.append(
                {
                    "type": "Feature",
                    "id": reg.pcode,
                    "properties": {
                        "id": reg.id,
                        "pcode": reg.pcode,
                        "name": reg.name,
                        "is_district": reg.is_district,
                        "population_2022": reg.population_2022,
                        "cercles_count": reg.cercles_count,
                        "arrondissements_count": reg.arrondissements_count,
                        "communes_count": reg.communes_count,
                        "centroid": centroid,
                        "sites_count": sites_by_region.get(reg.id, 0),
                        "cameras_count": cameras_by_region.get(reg.id, 0),
                        "dossiers_count": dossiers_by_region.get(reg.id, 0),
                    },
                    "geometry": json.loads(reg.simplified_geojson),
                }
            )

        return Response(
            {
                "summary": {
                    "regions_count": len(features),
                    "total_population": total_pop,
                    "sites_count": Site.objects.count(),
                    "cameras_count": Camera.objects.count(),
                    "dossiers_count": Dossier.objects.count(),
                    "infraction_types_total": InfractionType.objects.count(),
                    "infraction_types_active": active_infractions().count(),
                },
                "geojson": {
                    "type": "FeatureCollection",
                    "features": features,
                },
            }
        )


class RegionHierarchyView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "sites:manage", any_of=True),
    ]

    def get(self, request, pcode):
        region = Region.objects.filter(pcode=pcode.upper()).first()
        if not region:
            return Response({"detail": "Région introuvable."}, status=status.HTTP_404_NOT_FOUND)

        divisions = list(AdminDivision.objects.filter(region=region).order_by("level", "pcode"))
        by_parent: dict[int, list[AdminDivision]] = {}
        for d in divisions:
            if d.parent_id is not None:
                by_parent.setdefault(d.parent_id, []).append(d)

        if region.is_district:
            level2_items = []
            for arr in [d for d in divisions if d.level == AdminDivision.Level.ARRONDISSEMENT]:
                quartiers = [
                    {"id": q.id, "pcode": q.pcode, "name": q.name, "level": q.level}
                    for q in by_parent.get(arr.id, [])
                ]
                level2_items.append(
                    {
                        "id": arr.id,
                        "pcode": arr.pcode,
                        "name": arr.name,
                        "level": arr.level,
                        "children": quartiers,
                    }
                )
            return Response(
                {
                    "region": {
                        "id": region.id,
                        "pcode": region.pcode,
                        "name": region.name,
                        "is_district": True,
                        "population_2022": region.population_2022,
                    },
                    "level2_label": "Arrondissements",
                    "level3_label": "Quartiers",
                    "divisions": level2_items,
                }
            )

        # Standard region: Cercle -> Arrondissements -> Communes
        level2_items = []
        for cercle in [d for d in divisions if d.level == AdminDivision.Level.CERCLE]:
            arr_list = by_parent.get(cercle.id, [])
            communes_flat = []
            arrs_nested = []
            for arr in arr_list:
                communes = [
                    {"id": cm.id, "pcode": cm.pcode, "name": cm.name, "level": cm.level}
                    for cm in by_parent.get(arr.id, [])
                ]
                communes_flat.extend(communes)
                arrs_nested.append(
                    {
                        "id": arr.id,
                        "pcode": arr.pcode,
                        "name": arr.name,
                        "level": arr.level,
                        "communes": communes,
                    }
                )
            level2_items.append(
                {
                    "id": cercle.id,
                    "pcode": cercle.pcode,
                    "name": cercle.name,
                    "level": cercle.level,
                    "arrondissements": arrs_nested,
                    "children": communes_flat,
                }
            )
        return Response(
            {
                "region": {
                    "id": region.id,
                    "pcode": region.pcode,
                    "name": region.name,
                    "is_district": False,
                    "population_2022": region.population_2022,
                },
                "level2_label": "Cercles",
                "level3_label": "Communes",
                "divisions": level2_items,
            }
        )


class GeoLocateView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "sites:manage", any_of=True),
    ]

    def get(self, request):
        raw_lat = request.query_params.get("lat")
        raw_lon = request.query_params.get("lon")
        try:
            lat = float(raw_lat)
            lon = float(raw_lon)
        except (TypeError, ValueError):
            return Response(
                {"detail": "Paramètres 'lat' et 'lon' numériques requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        point = Point(lon, lat, srid=4326)
        region = Region.objects.filter(geom__contains=point).first()
        if not region:
            return Response(
                {"found": False, "lat": lat, "lon": lon, "region": None},
                status=status.HTTP_200_OK,
            )
        return Response(
            {
                "found": True,
                "lat": lat,
                "lon": lon,
                "region": {
                    "id": region.id,
                    "pcode": region.pcode,
                    "name": region.name,
                    "is_district": region.is_district,
                    "population_2022": region.population_2022,
                },
            }
        )


class SiteListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("sites:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission("cameras:view", "dossiers:view", "sites:manage", "cameras:manage", any_of=True)(),
        ]

    def get(self, request):
        qs = (
            Site.objects.select_related("region", "circonscription")
            .prefetch_related("cameras", "cameras__infraction_types")
            .all()
            .order_by("code")
        )
        region_pcode = (request.query_params.get("region") or "").strip()
        circonscription_id = (request.query_params.get("circonscription") or "").strip()
        site_type = (request.query_params.get("site_type") or "").strip()

        if region_pcode and region_pcode != "ALL":
            qs = qs.filter(region__pcode=region_pcode.upper())
        if circonscription_id and circonscription_id.isdigit():
            qs = qs.filter(circonscription_id=int(circonscription_id))
        if site_type and site_type != "ALL":
            qs = qs.filter(site_type=site_type)

        return Response(SiteSerializer(qs, many=True).data)

    def post(self, request):
        serializer = SiteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        site = serializer.save()
        record_audit(
            action="SITE_CREATED",
            actor=request.user,
            target_type="SITE",
            target_id=str(site.id),
            reason=f"Création du site {site.code} — {site.name} ({site.region.name})",
            metadata={
                "code": site.code,
                "region_pcode": site.region.pcode,
                "site_type": site.site_type,
                "lat": site.latitude,
                "lon": site.longitude,
            },
            ip_address=get_client_ip(request),
        )
        return Response(SiteSerializer(site).data, status=status.HTTP_201_CREATED)


SITE_AUDIT_FIELDS = (
    "code", "name", "site_type", "region_pcode", "circonscription_pcode",
    "locality_label", "address_label", "latitude", "longitude", "is_active",
)
CAMERA_AUDIT_FIELDS = (
    "code", "name", "site_code", "camera_role", "stream_url", "live_monitoring_enabled",
    "address_label", "direction", "fps_nominal", "latitude", "longitude", "is_active",
)


def _site_snapshot(site: Site) -> dict:
    data = SiteSerializer(site).data
    return {field: data[field] for field in SITE_AUDIT_FIELDS}


def _camera_snapshot(camera: Camera) -> dict:
    data = CameraSerializer(camera).data
    snapshot = {field: data[field] for field in CAMERA_AUDIT_FIELDS}
    snapshot["infraction_types"] = sorted(item["code"] for item in data["infraction_types"])
    return snapshot


class SiteDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("sites:manage")]

    def patch(self, request, site_id):
        with transaction.atomic():
            site = get_object_or_404(Site, pk=site_id)
            before = _site_snapshot(site)
            serializer = SiteSerializer(site, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            site = Site.objects.select_related("region", "circonscription").get(pk=site_id)
            changes = diff_changes(before, _site_snapshot(site))
            if changes:
                record_audit(
                    action="SITE_UPDATED",
                    actor=request.user,
                    target_type="SITE",
                    target_id=str(site.id),
                    reason=f"Modification du site {site.code} ({', '.join(changes)})",
                    metadata={"code": site.code, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(SiteSerializer(site).data)

    def delete(self, request, site_id):
        site = get_object_or_404(Site, pk=site_id)
        snapshot = _site_snapshot(site)
        try:
            with transaction.atomic():
                site.delete()
                record_audit(
                    action="SITE_DELETED",
                    actor=request.user,
                    target_type="SITE",
                    target_id=str(site_id),
                    reason=f"Suppression du site {snapshot['code']} — {snapshot['name']}",
                    metadata=snapshot,
                    ip_address=get_client_ip(request),
                )
        except ProtectedError:
            return Response(
                {
                    "detail": (
                        "Des caméras sont rattachées à ce site. Déplacez-les ou supprimez-les "
                        "d'abord, ou désactivez simplement le site."
                    )
                },
                status=status.HTTP_409_CONFLICT,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class InfractionTypeDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("infractions:manage")]

    def patch(self, request, type_id):
        with transaction.atomic():
            infraction = get_object_or_404(InfractionType, pk=type_id)
            serializer = InfractionTypeWriteSerializer(infraction, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            before = {field: getattr(infraction, field) for field in serializer.validated_data}
            infraction = serializer.save()
            changes = diff_changes(before, {field: getattr(infraction, field) for field in before})
            if changes:
                record_audit(
                    action="INFRACTION_TYPE_UPDATED",
                    actor=request.user,
                    target_type="INFRACTION_TYPE",
                    target_id=str(infraction.id),
                    reason=f"Modification de l'infraction {infraction.code} ({', '.join(changes)})",
                    metadata={"code": infraction.code, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(InfractionTypeWriteSerializer(infraction).data)

    def delete(self, request, type_id):
        infraction = get_object_or_404(InfractionType, pk=type_id)
        if infraction.is_builtin:
            return Response(
                {"detail": "Cette infraction fait partie du moteur de détection. Désactivez-la plutôt."},
                status=status.HTTP_409_CONFLICT,
            )
        try:
            with transaction.atomic():
                infraction.delete()
                record_audit(
                    action="INFRACTION_TYPE_DELETED",
                    actor=request.user,
                    target_type="INFRACTION_TYPE",
                    target_id=str(type_id),
                    reason=f"Suppression de l'infraction {infraction.code} — {infraction.label}",
                    metadata={"code": infraction.code, "label": infraction.label},
                    ip_address=get_client_ip(request),
                )
        except ProtectedError:
            return Response(
                {"detail": "Des dossiers utilisent cette infraction. Désactivez-la plutôt."},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class InfractionTypeListView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("infractions:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission("cameras:view", "dossiers:view", "infractions:manage", "cameras:manage", any_of=True)(),
        ]

    def get(self, request):
        qs = (
            InfractionType.objects.annotate(
                cameras_count=Count("cameras", distinct=True),
                dossiers_count=Count("dossiers", distinct=True),
            )
            .all()
            .order_by("-pipeline_status", "code")
        )
        return Response(InfractionTypeSerializer(qs, many=True).data)

    @transaction.atomic
    def post(self, request):
        serializer = InfractionTypeWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        infraction = serializer.save()
        record_audit(
            action="INFRACTION_TYPE_CREATED",
            actor=request.user,
            target_type="INFRACTION_TYPE",
            target_id=str(infraction.id),
            reason=f"Création de l'infraction {infraction.code} — {infraction.label}",
            metadata={"code": infraction.code, "label": infraction.label},
            ip_address=get_client_ip(request),
        )
        return Response(InfractionTypeSerializer(infraction).data, status=status.HTTP_201_CREATED)


class CameraListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("cameras:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "cameras:stream", any_of=True)(),
        ]

    def get(self, request):
        qs = (
            Camera.objects.select_related("zone", "site", "site__region", "site__circonscription")
            .prefetch_related("infraction_types")
            .all()
            .order_by("code")
        )
        zone_code = (request.query_params.get("zone") or "").strip()
        region_pcode = (request.query_params.get("region") or "").strip()
        site_code = (request.query_params.get("site") or "").strip()
        inf_code = (request.query_params.get("infraction_type") or "").strip()

        if zone_code and zone_code != "ALL":
            qs = qs.filter(zone__code=zone_code)
        if region_pcode and region_pcode != "ALL":
            qs = qs.filter(site__region__pcode=region_pcode.upper())
        if site_code and site_code != "ALL":
            qs = qs.filter(site__code=site_code) if not site_code.isdigit() else qs.filter(site_id=int(site_code))
        if inf_code and inf_code != "ALL":
            qs = qs.filter(infraction_types__code=inf_code).distinct()

        return Response(CameraSerializer(qs, many=True, context={"request": request}).data)

    def post(self, request):
        serializer = CameraSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        camera = serializer.save()
        record_audit(
            action="CAMERA_CREATED",
            actor=request.user,
            target_type="CAMERA",
            target_id=str(camera.id),
            reason=f"Ajout de la caméra {camera.code} — {camera.name}",
            metadata={
                "code": camera.code,
                "site": camera.site.code if camera.site else None,
                "camera_role": camera.camera_role,
                "infraction_types": list(camera.infraction_types.values_list("code", flat=True)),
            },
            ip_address=get_client_ip(request),
        )
        return Response(
            CameraSerializer(camera, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class CameraDetailView(APIView):
    def get_permissions(self):
        if self.request.method in ("PATCH", "PUT"):
            keys = set(self.request.data.keys()) if hasattr(self.request, "data") and isinstance(self.request.data, dict) else set()
            if keys and keys <= {"stream_url", "live_monitoring_enabled"}:
                return [
                    IsAuthenticated(),
                    IsMFAVerified(),
                    RequirePermission("cameras:stream", "cameras:manage", any_of=True)(),
                ]
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("cameras:manage")()]
        if self.request.method == "DELETE":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("cameras:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission("cameras:view", "dossiers:view", "cameras:manage", "cameras:stream", any_of=True)(),
        ]

    def get(self, request, camera_id):
        camera = get_object_or_404(
            Camera.objects.select_related("zone", "site", "site__region", "site__circonscription").prefetch_related(
                "infraction_types"
            ),
            pk=camera_id,
        )
        return Response(CameraSerializer(camera, context={"request": request}).data)

    def patch(self, request, camera_id):
        with transaction.atomic():
            camera = get_object_or_404(Camera, pk=camera_id)
            was_enabled = camera.live_monitoring_enabled
            before = _camera_snapshot(camera)
            serializer = CameraSerializer(camera, data=request.data, partial=True, context={"request": request})
            serializer.is_valid(raise_exception=True)

            next_enabled = serializer.validated_data.get("live_monitoring_enabled", camera.live_monitoring_enabled)
            next_url = serializer.validated_data.get("stream_url", camera.stream_url)
            if next_enabled and not (next_url or "").strip():
                return Response(
                    {"detail": "Saisissez d'abord une adresse de flux caméra (HTTP MJPEG, RTSP ou loop://)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            camera = serializer.save()
            update_fields = []
            if camera.live_monitoring_enabled and not was_enabled:
                camera.stream_status = Camera.StreamStatus.CONNECTING
                camera.last_stream_error = ""
                update_fields.extend(["stream_status", "last_stream_error"])
            elif not camera.live_monitoring_enabled and was_enabled:
                camera.stream_status = Camera.StreamStatus.IDLE
                camera.live_fps = 0.0
                camera.last_stream_error = ""
                update_fields.extend(["stream_status", "live_fps", "last_stream_error"])
            elif camera.live_monitoring_enabled and "stream_url" in serializer.validated_data:
                camera.stream_status = Camera.StreamStatus.CONNECTING
                camera.last_stream_error = ""
                update_fields.extend(["stream_status", "last_stream_error"])
            if update_fields:
                camera.save(update_fields=update_fields)

            camera = Camera.objects.select_related("zone", "site", "site__region", "site__circonscription").prefetch_related(
                "infraction_types"
            ).get(pk=camera_id)
            changes = diff_changes(before, _camera_snapshot(camera))
            if changes:
                record_audit(
                    action="CAMERA_UPDATED",
                    actor=request.user,
                    target_type="CAMERA",
                    target_id=str(camera.id),
                    reason=f"Modification de la caméra {camera.code} ({', '.join(changes)})",
                    metadata={"code": camera.code, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(CameraSerializer(camera, context={"request": request}).data)

    def delete(self, request, camera_id):
        camera = get_object_or_404(Camera, pk=camera_id)
        snapshot = _camera_snapshot(camera)
        try:
            with transaction.atomic():
                camera.delete()
                record_audit(
                    action="CAMERA_DELETED",
                    actor=request.user,
                    target_type="CAMERA",
                    target_id=str(camera_id),
                    reason=f"Suppression de la caméra {snapshot['code']} — {snapshot['name']}",
                    metadata=snapshot,
                    ip_address=get_client_ip(request),
                )
        except ProtectedError:
            return Response(
                {
                    "detail": (
                        "Des vidéos ou des dossiers proviennent de cette caméra : elle doit être "
                        "conservée comme preuve. Désactivez-la plutôt."
                    )
                },
                status=status.HTTP_409_CONFLICT,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class CameraLiveFrameView(APIView):
    """Sert le dernier cliché annoté écrit atomiquement par le worker live."""

    permission_classes = [AllowAny]

    def get(self, request, camera_id):
        sig = request.query_params.get("sig", "")
        if not sig:
            return Response({"detail": "Signature requise."}, status=status.HTTP_403_FORBIDDEN)
        from dossiers.serializers import verify_signed_evidence_token

        try:
            scope = verify_signed_evidence_token(sig, str(camera_id))
        except signing.SignatureExpired:
            return Response({"detail": "Lien signé expiré."}, status=status.HTTP_403_FORBIDDEN)
        except signing.BadSignature:
            return Response({"detail": "Signature invalide."}, status=status.HTTP_403_FORBIDDEN)
        if scope != "camera_live":
            return Response({"detail": "Portée de signature invalide."}, status=status.HTTP_403_FORBIDDEN)

        camera = Camera.objects.filter(id=camera_id).first()
        if not camera:
            return HttpResponse(status=404)

        frame_path = Path(settings.DATA_DIR) / "live" / f"{camera.code}.jpg"
        if not frame_path.is_file():
            frame_path = Path("/data/live") / f"{camera.code}.jpg"
        if not frame_path.is_file():
            return HttpResponse(status=404)

        resp = HttpResponse(frame_path.read_bytes(), content_type="image/jpeg")
        resp["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        return resp


class InternalLiveCamerasView(APIView):
    permission_classes = [IsWorkerToken]

    def get(self, request):
        cams = (
            Camera.objects.prefetch_related("infraction_types")
            .filter(is_active=True, live_monitoring_enabled=True)
            .exclude(stream_url="")
            .order_by("code")
        )
        data = [
            {
                "id": c.id,
                "code": c.code,
                "name": c.name,
                "stream_url": c.stream_url,
                "infraction_types": watched_codes(c),
                "roi_config": c.roi_config,
            }
            for c in cams
        ]
        return Response({"cameras": data})


class InternalCameraStatusView(APIView):
    permission_classes = [IsWorkerToken]

    @transaction.atomic
    def patch(self, request, camera_id):
        camera = Camera.objects.select_for_update().filter(id=camera_id).first()
        if not camera:
            return Response({"detail": "Caméra introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if not camera.live_monitoring_enabled:
            # The worker notices a stop a few seconds later: its last reports must not
            # bring the camera back "online".
            return Response({"ok": True, "stream_status": camera.stream_status, "live_fps": camera.live_fps})

        update_fields = []
        status_val = request.data.get("stream_status")
        if status_val in dict(Camera.StreamStatus.choices):
            camera.stream_status = status_val
            update_fields.append("stream_status")
        if "live_fps" in request.data:
            try:
                camera.live_fps = float(request.data["live_fps"])
                update_fields.append("live_fps")
            except (TypeError, ValueError):
                pass
        if request.data.get("frame_captured"):
            camera.last_frame_at = timezone.now()
            update_fields.append("last_frame_at")
        if "last_stream_error" in request.data:
            camera.last_stream_error = str(request.data["last_stream_error"] or "")[:255]
            update_fields.append("last_stream_error")
        if update_fields:
            camera.save(update_fields=update_fields)
        return Response({"ok": True, "stream_status": camera.stream_status, "live_fps": camera.live_fps})


def _locate_pmtiles_path() -> Path | None:
    candidates = [
        Path(settings.DATA_DIR) / "geo" / "mali.pmtiles",
        Path("/data/geo/mali.pmtiles"),
    ]
    for p in candidates:
        if p.is_file():
            return p
    return None


def _pmtiles_range_iter(path: Path, start: int, length: int, chunk_size: int = 65536):
    with path.open("rb") as f:
        f.seek(start)
        remaining = length
        while remaining > 0:
            chunk = f.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


class BasemapPMTilesView(APIView):
    """
    Sert l'archive vectorielle souveraine Protomaps `mali.pmtiles` avec support HTTP 206 Range.
    """

    permission_classes = [AllowAny]

    def _build_headers(self, response: HttpResponse, total_size: int, etag: str) -> HttpResponse:
        response["Accept-Ranges"] = "bytes"
        response["ETag"] = etag
        response["Cache-Control"] = "public, max-age=86400"
        return response

    def head(self, request):
        path = _locate_pmtiles_path()
        if not path:
            return HttpResponse(status=404)
        st = path.stat()
        etag = f'"{st.st_size:x}-{st.st_mtime_ns:x}"'
        resp = HttpResponse(status=200, content_type="application/octet-stream")
        resp["Content-Length"] = str(st.st_size)
        return self._build_headers(resp, st.st_size, etag)

    def get(self, request):
        path = _locate_pmtiles_path()
        if not path:
            return Response({"detail": "Archive PMTiles introuvable."}, status=status.HTTP_404_NOT_FOUND)
        st = path.stat()
        total_size = st.st_size
        etag = f'"{total_size:x}-{st.st_mtime_ns:x}"'

        range_header = request.headers.get("Range") or request.META.get("HTTP_RANGE", "")
        if range_header:
            m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
            if m:
                start_s, end_s = m.group(1), m.group(2)
                if start_s == "" and end_s == "":
                    return HttpResponse(status=416, headers={"Content-Range": f"bytes */{total_size}"})
                if start_s == "":
                    suffix = int(end_s)
                    start = max(0, total_size - suffix)
                    end = total_size - 1
                else:
                    start = int(start_s)
                    end = int(end_s) if end_s else total_size - 1
                if start >= total_size or start > end:
                    return HttpResponse(status=416, headers={"Content-Range": f"bytes */{total_size}"})
                end = min(end, total_size - 1)
                length = end - start + 1
                resp = StreamingHttpResponse(
                    _pmtiles_range_iter(path, start, length),
                    status=206,
                    content_type="application/octet-stream",
                )
                resp["Content-Range"] = f"bytes {start}-{end}/{total_size}"
                resp["Content-Length"] = str(length)
                return self._build_headers(resp, total_size, etag)

        resp = FileResponse(path.open("rb"), status=200, content_type="application/octet-stream")
        resp["Content-Length"] = str(total_size)
        return self._build_headers(resp, total_size, etag)
