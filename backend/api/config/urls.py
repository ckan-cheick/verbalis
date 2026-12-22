from django.conf import settings
from django.contrib import admin
from django.db import connection
from django.urls import include, path
from django.utils import timezone
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(["GET"])
@permission_classes([AllowAny])
def health_view(request):
    db_ok = True
    postgis_version = None
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT PostGIS_Version();")
            row = cursor.fetchone()
            postgis_version = row[0] if row else None
    except Exception:
        db_ok = False

    minio_ok = False
    if not getattr(settings, "TESTING", False):
        try:
            from dossiers.minio_client import get_s3_client

            get_s3_client().head_bucket(Bucket=settings.MINIO_BUCKET)
            minio_ok = True
        except Exception:
            minio_ok = False

    cameras_health = {"total": 0, "online": 0, "stale": 0, "error": 0, "idle": 0}
    if db_ok:
        try:
            from cameras.models import Camera

            now = timezone.now()
            for cam in Camera.objects.all().only(
                "live_monitoring_enabled", "stream_status", "last_frame_at"
            ):
                cameras_health["total"] += 1
                if not cam.live_monitoring_enabled:
                    cameras_health["idle"] += 1
                elif cam.stream_status == Camera.StreamStatus.ERROR:
                    cameras_health["error"] += 1
                elif cam.last_frame_at and (now - cam.last_frame_at).total_seconds() <= 20:
                    cameras_health["online"] += 1
                elif cam.stream_status == Camera.StreamStatus.CONNECTING and cam.last_frame_at is None:
                    cameras_health["online"] += 1
                else:
                    cameras_health["stale"] += 1
        except Exception:
            pass

    return Response(
        {
            "status": "ok" if db_ok else "degraded",
            "service": "surveillance-routiere-api",
            "database_ok": db_ok,
            "minio_ok": minio_ok,
            "postgis_version": postgis_version,
            "cameras_health": cameras_health,
            "notice": "L'IA signale, l'agent décide — aucune sanction automatique.",
        },
        status=200 if db_ok else 503,
    )


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_view, name="health"),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path("api/auth/", include("accounts.urls")),
    path("api/", include("cameras.urls")),
    path("api/", include("registry.urls")),
    path("api/", include("audit.urls")),
    path("api/", include("dossiers.urls")),
]
