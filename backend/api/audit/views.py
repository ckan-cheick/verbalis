import csv
import io

from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission

from .models import AuditLog
from .serializers import AuditLogSerializer
from .services import get_client_ip, record_audit, verify_audit_chain


class AuditLogListView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("audit:view")]

    def get(self, request):
        qs = AuditLog.objects.all().order_by("-sequence_number")
        action = (request.query_params.get("action") or "").strip()
        actor = (request.query_params.get("actor") or "").strip()
        target_id = (request.query_params.get("target_id") or "").strip()
        q = (request.query_params.get("q") or "").strip()

        if action:
            qs = qs.filter(action=action)
        if actor:
            qs = qs.filter(actor_username__icontains=actor)
        if target_id:
            qs = qs.filter(target_id=target_id)
        if q:
            qs = qs.filter(
                Q(actor_username__icontains=q)
                | Q(action__icontains=q)
                | Q(reason__icontains=q)
                | Q(target_id__icontains=q)
            )

        limit = min(int(request.query_params.get("limit", 200)), 500)
        items = qs[:limit]
        actions = list(
            AuditLog.objects.values_list("action", flat=True).distinct().order_by("action")
        )
        return Response(
            {
                "count": qs.count(),
                "actions": actions,
                "results": AuditLogSerializer(items, many=True).data,
            }
        )


class AuditVerifyChainView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("audit:view")]

    def get(self, request):
        return Response(verify_audit_chain())


class AuditExportCSVView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("audit:view")]

    def get(self, request):
        qs = AuditLog.objects.all().order_by("-sequence_number")
        action = (request.query_params.get("action") or "").strip()
        actor = (request.query_params.get("actor") or "").strip()
        target_id = (request.query_params.get("target_id") or "").strip()
        q = (request.query_params.get("q") or "").strip()
        if action:
            qs = qs.filter(action=action)
        if actor:
            qs = qs.filter(actor_username__icontains=actor)
        if target_id:
            qs = qs.filter(target_id=target_id)
        if q:
            qs = qs.filter(
                Q(actor_username__icontains=q)
                | Q(action__icontains=q)
                | Q(reason__icontains=q)
                | Q(target_id__icontains=q)
            )
        items = list(qs[:5000])
        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf, delimiter=";")
        writer.writerow(
            [
                "Séquence",
                "Horodatage",
                "Action",
                "Acteur",
                "Rôle",
                "Cible",
                "ID Cible",
                "Adresse IP",
                "Détail",
                "Hash précédent",
                "Hash entrée",
            ]
        )
        for row in items:
            writer.writerow(
                [
                    row.sequence_number,
                    timezone.localtime(row.timestamp).strftime("%d/%m/%Y %H:%M:%S"),
                    row.action,
                    row.actor_username,
                    row.actor_role,
                    row.target_type,
                    row.target_id,
                    row.ip_address or "",
                    row.reason or "",
                    row.prev_hash,
                    row.entry_hash,
                ]
            )
        record_audit(
            action="AUDIT_EXPORTED_CSV",
            actor=request.user,
            target_type="AUDIT",
            target_id="EXPORT",
            reason=f"Export CSV de {len(items)} entrée(s) du journal d'audit",
            metadata={"exported_count": len(items)},
            ip_address=get_client_ip(request),
        )
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="verbalis-audit.csv"'
        return resp
