"""Real-time Server-Sent Events (SSE) for the /direct video wall."""

from __future__ import annotations

import hashlib
import json
import time
from datetime import datetime, timezone as dt_timezone

from django.core import signing
from django.db import close_old_connections
from django.http import JsonResponse, StreamingHttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission
from cameras.models import Camera

from .models import Dossier

LIVE_SSE_SALT = "verbalis.live.sse.v1"
LIVE_TICKET_MAX_AGE = 300
SSE_STREAM_DURATION_SECONDS = 50
SSE_POLL_INTERVAL_SECONDS = 2.0


def compute_camera_health(cam: Camera, now=None) -> tuple[str, str]:
    now = now or timezone.now()
    if not cam.live_monitoring_enabled:
        return "IDLE", "Inactif"
    if cam.stream_status == Camera.StreamStatus.ERROR:
        return "ERROR", "Erreur"
    if cam.last_frame_at and (now - cam.last_frame_at).total_seconds() <= 20:
        return "ONLINE", "En ligne"
    if cam.stream_status == Camera.StreamStatus.CONNECTING and cam.last_frame_at is None:
        return "ONLINE", "Connexion…"
    return "STALE", "Signal perdu"


def _camera_snapshot() -> list[dict]:
    now = timezone.now()
    items = []
    for cam in Camera.objects.all().order_by("code").only(
        "id",
        "code",
        "live_monitoring_enabled",
        "stream_status",
        "live_fps",
        "last_frame_at",
        "last_stream_error",
    ):
        health_state, health_label = compute_camera_health(cam, now)
        items.append(
            {
                "id": cam.id,
                "code": cam.code,
                "live_monitoring_enabled": cam.live_monitoring_enabled,
                "stream_status": cam.stream_status,
                "live_fps": cam.live_fps,
                "last_frame_at": cam.last_frame_at.isoformat() if cam.last_frame_at else None,
                "last_stream_error": cam.last_stream_error,
                "health_state": health_state,
                "health_label": health_label,
            }
        )
    return items


def _sse_frame(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


class LiveStreamTokenView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("cameras:view")]

    def post(self, request):
        ticket = signing.dumps(
            {"uid": request.user.pk, "username": request.user.username},
            salt=LIVE_SSE_SALT,
        )
        return Response({"ticket": ticket, "expires_in": LIVE_TICKET_MAX_AGE})


def live_events_sse_view(request):
    if request.method != "GET":
        return JsonResponse({"detail": "Méthode non autorisée."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
    ticket = (request.GET.get("ticket") or "").strip()
    if not ticket:
        return JsonResponse({"detail": "Ticket SSE requis."}, status=status.HTTP_401_UNAUTHORIZED)
    try:
        signing.loads(ticket, salt=LIVE_SSE_SALT, max_age=LIVE_TICKET_MAX_AGE)
    except signing.SignatureExpired:
        return JsonResponse({"detail": "Ticket SSE expiré."}, status=status.HTTP_401_UNAUTHORIZED)
    except signing.BadSignature:
        return JsonResponse({"detail": "Ticket SSE invalide."}, status=status.HTTP_401_UNAUTHORIZED)

    since_raw = request.GET.get("since")
    last_seen = parse_datetime(since_raw) if since_raw else None
    if last_seen is None:
        last_seen = timezone.now()
    elif last_seen.tzinfo is None:
        last_seen = last_seen.replace(tzinfo=dt_timezone.utc)

    def stream():
        nonlocal last_seen
        start_ts = time.monotonic()
        last_hb = start_ts
        prev_digest = ""

        try:
            close_old_connections()
            cams = _camera_snapshot()
            prev_digest = hashlib.sha1(json.dumps(cams, sort_keys=True).encode()).hexdigest()
            yield _sse_frame(
                "connected",
                {"server_time": timezone.now().isoformat(), "cameras": cams},
            )

            while (time.monotonic() - start_ts) < SSE_STREAM_DURATION_SECONDS:
                time.sleep(SSE_POLL_INTERVAL_SECONDS)
                close_old_connections()

                cams = _camera_snapshot()
                digest = hashlib.sha1(json.dumps(cams, sort_keys=True).encode()).hexdigest()
                if digest != prev_digest:
                    prev_digest = digest
                    yield _sse_frame(
                        "camera_update",
                        {"server_time": timezone.now().isoformat(), "cameras": cams},
                    )

                new_dossiers = list(
                    Dossier.objects.select_related("camera", "infraction_type")
                    .filter(created_at__gt=last_seen)
                    .order_by("created_at")[:10]
                )
                for d in new_dossiers:
                    last_seen = d.created_at
                    yield _sse_frame(
                        "new_dossier",
                        {
                            "id": str(d.id),
                            "reference": d.reference,
                            "camera_code": d.camera.code,
                            "camera_name": d.camera.name,
                            "display_plate": d.display_plate,
                            "category_display": d.infraction_type.short_label if d.infraction_type else d.get_category_display(),
                            "helmet_no_helmet_score": d.helmet_no_helmet_score,
                            "status": d.status,
                            "created_at": d.created_at.isoformat(),
                        },
                    )

                now_mono = time.monotonic()
                if (now_mono - last_hb) >= 10.0:
                    last_hb = now_mono
                    yield _sse_frame("heartbeat", {"server_time": timezone.now().isoformat()})

            yield _sse_frame("reconnect", {"since": last_seen.isoformat()})
        finally:
            close_old_connections()

    resp = StreamingHttpResponse(stream(), content_type="text/event-stream; charset=utf-8")
    resp["Cache-Control"] = "no-cache"
    resp["X-Accel-Buffering"] = "no"
    return resp
