"""Red-light and wrong-way setup: the worker looks at the camera, proposes the zones, or tries them out."""

from __future__ import annotations

import time
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, IsWorkerToken, RequirePermission

from .models import Camera, CameraCalibration
from .serializers import CameraSerializer

STREAM = "stream"
MAX_VIDEOS = 5
# The worker was restarted, or a long video took the models: the person can ask again.
STALE_AFTER = timedelta(minutes=10)


def _reference_path(camera: Camera) -> Path:
    return Path(settings.DATA_DIR) / "live" / f"{camera.code}.calibration.jpg"


def _videos(camera: Camera) -> list:
    """Latest analysed videos of this camera that are still on disk."""
    found, seen = [], set()
    for job in camera.video_jobs.exclude(video_path="").order_by("-created_at")[:40]:
        if job.video_path not in seen and Path(job.video_path).is_file():
            seen.add(job.video_path)
            found.append(job)
            if len(found) == MAX_VIDEOS:
                break
    return found


def _image_url(request, camera: Camera) -> str | None:
    path = _reference_path(camera)
    if not path.is_file():
        return None
    from dossiers.serializers import MEDIA_SIGNER_SALT, MEDIA_WINDOW_SECONDS

    exp = ((int(time.time()) // MEDIA_WINDOW_SECONDS) + 2) * MEDIA_WINDOW_SECONDS
    token = signing.Signer(salt=MEDIA_SIGNER_SALT).sign(f"{camera.id}.camera_calibration.{exp}")
    url = request.build_absolute_uri(f"/api/cameras/{camera.id}/calibration-image/")
    return f"{url}?sig={token}&v={int(path.stat().st_mtime)}"


def _serialize(calibration: CameraCalibration | None) -> dict | None:
    if calibration is None:
        return None
    return {
        "id": str(calibration.id),
        "mode": calibration.mode,
        "status": calibration.status,
        "source_label": calibration.source_label,
        "result": calibration.result,
        "error": calibration.error,
        "created_at": calibration.created_at,
    }


def _expire_stale() -> None:
    CameraCalibration.objects.filter(
        status=CameraCalibration.Status.RUNNING, started_at__lt=timezone.now() - STALE_AFTER
    ).update(
        status=CameraCalibration.Status.FAILED,
        error="L'analyse a été interrompue. Relancez-la.",
    )


class CameraCalibrationView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("cameras:manage")]

    def _state(self, request, camera: Camera) -> dict:
        _expire_stale()
        sources = [{"value": STREAM, "label": "Flux de la caméra"}] if camera.stream_url else []
        sources += [{"value": str(job.id), "label": f"Vidéo : {job.source_filename}"} for job in _videos(camera)]
        return {
            "sources": sources,
            "image_url": _image_url(request, camera),
            "calibration": _serialize(camera.calibrations.first()),
        }

    def get(self, request, camera_id):
        return Response(self._state(request, get_object_or_404(Camera, pk=camera_id)))

    def post(self, request, camera_id):
        camera = get_object_or_404(Camera, pk=camera_id)
        mode = request.data.get("mode")
        if mode not in CameraCalibration.Mode.values:
            return Response({"detail": "Mode inconnu."}, status=status.HTTP_400_BAD_REQUEST)

        roi_config = {}
        if mode == CameraCalibration.Mode.TEST:
            roi_config = CameraSerializer().validate_roi_config(request.data.get("roi_config"))
            if not (roi_config.get("stop_line") or roi_config.get("wrong_way_line")):
                return Response({"detail": "Tracez d'abord la ligne."}, status=status.HTTP_400_BAD_REQUEST)

        videos = _videos(camera)
        wanted = request.data.get("source") or (STREAM if camera.stream_url else str(videos[0].id) if videos else "")
        if wanted == STREAM and camera.stream_url:
            source, label = camera.stream_url, "Flux de la caméra"
        else:
            job = next((item for item in videos if str(item.id) == wanted), None)
            if job is None:
                return Response(
                    {
                        "detail": (
                            "Rien à regarder : ajoutez l'adresse du flux de cette caméra, "
                            "ou analysez d'abord une de ses vidéos."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            source, label = job.video_path, f"Vidéo : {job.source_filename}"

        with transaction.atomic():
            # Only the last request matters. A worker still busy with an older one gets a 404.
            camera.calibrations.all().delete()
            CameraCalibration.objects.create(
                camera=camera,
                mode=mode,
                source=source,
                source_label=label[:255],
                roi_config=roi_config,
                created_by=request.user,
            )
        return Response(self._state(request, camera), status=status.HTTP_201_CREATED)


class CameraCalibrationImageView(APIView):
    """Plain picture of the camera, behind a signed link like the other media."""

    permission_classes = [AllowAny]

    def get(self, request, camera_id):
        from dossiers.serializers import verify_signed_evidence_token

        try:
            scope = verify_signed_evidence_token(request.query_params.get("sig", ""), str(camera_id))
        except signing.BadSignature:
            return Response({"detail": "Lien invalide ou expiré."}, status=status.HTTP_403_FORBIDDEN)
        if scope != "camera_calibration":
            return Response({"detail": "Portée de signature invalide."}, status=status.HTTP_403_FORBIDDEN)
        path = _reference_path(get_object_or_404(Camera, pk=camera_id))
        if not path.is_file():
            return HttpResponse(status=404)
        resp = HttpResponse(path.read_bytes(), content_type="image/jpeg")
        resp["Cache-Control"] = "private, no-store"
        return resp


class InternalCalibrationClaimView(APIView):
    permission_classes = [IsWorkerToken]

    def post(self, request):
        _expire_stale()
        with transaction.atomic():
            calibration = (
                CameraCalibration.objects.select_for_update(skip_locked=True, of=("self",))
                .select_related("camera")
                .filter(status=CameraCalibration.Status.PENDING)
                .order_by("created_at")
                .first()
            )
            if calibration is None:
                return Response({"calibration": None})
            calibration.status = CameraCalibration.Status.RUNNING
            calibration.started_at = timezone.now()
            calibration.save(update_fields=["status", "started_at"])
        return Response(
            {
                "calibration": {
                    "id": str(calibration.id),
                    "mode": calibration.mode,
                    "source": calibration.source,
                    "roi_config": calibration.roi_config,
                    "camera_code": calibration.camera.code,
                }
            }
        )


class InternalCalibrationResultView(APIView):
    permission_classes = [IsWorkerToken]

    def patch(self, request, calibration_id):
        result, error = request.data.get("result"), str(request.data.get("error") or "")
        if not error and not isinstance(result, dict):
            return Response({"detail": "Résultat attendu."}, status=status.HTTP_400_BAD_REQUEST)
        updated = CameraCalibration.objects.filter(
            pk=calibration_id, status=CameraCalibration.Status.RUNNING
        ).update(
            status=CameraCalibration.Status.FAILED if error else CameraCalibration.Status.DONE,
            result={} if error else result,
            error=error[:255],
        )
        return Response({"ok": bool(updated)}, status=status.HTTP_200_OK if updated else status.HTTP_404_NOT_FOUND)
