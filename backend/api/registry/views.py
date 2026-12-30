import csv
import io

from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission
from audit.services import diff_changes, get_client_ip, record_audit

from .models import (
    SyntheticVehicle,
    VehicleDocument,
    compute_vehicle_compliance_summary,
    normalize_plate,
)
from .serializers import SyntheticVehicleSerializer, VehicleDocumentSerializer
from .services import lookup_plate

DISCLAIMER = "DONNÉES FICTIVES UNIQUEMENT — BASE SYNTHÉTIQUE DE DÉMONSTRATION"
VALID_COMPLIANCE_FILTERS = {"COMPLIANT", "WARNING", "NON_COMPLIANT", "ALERT"}


def _vehicle_snapshot(vehicle: SyntheticVehicle) -> dict:
    data = SyntheticVehicleSerializer(vehicle).data
    owner = data.pop("owner")
    data.pop("id")
    data.pop("documents", None)
    data.pop("compliance_summary", None)
    for field in ("full_name", "address", "commune", "phone_synthetic", "email"):
        data[f"owner_{field}"] = owner[field]
    return data


def _doc_snapshot(doc: VehicleDocument) -> dict:
    return {
        "doc_type": doc.doc_type,
        "reference_number": doc.reference_number,
        "issuer": doc.issuer,
        "issued_at": doc.issued_at.isoformat() if doc.issued_at else None,
        "expires_at": doc.expires_at.isoformat() if doc.expires_at else None,
        "admin_status": doc.admin_status,
        "grace_days": doc.grace_days,
        "source_system": doc.source_system,
        "synced_at": doc.synced_at.isoformat() if doc.synced_at else None,
        "notes": doc.notes,
    }


class SyntheticVehicleListView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("vehicles:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission(
                "vehicles:view",
                "vehicles:manage",
                "vehicle_docs:manage",
                "dossiers:view",
                any_of=True,
            )(),
        ]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        compliance_filter = (request.query_params.get("compliance") or "").strip().upper()
        qs = (
            SyntheticVehicle.objects.select_related("owner")
            .prefetch_related("documents")
            .all()
            .order_by("plate_number")
        )
        if q:
            norm = normalize_plate(q)
            qs = qs.filter(
                Q(plate_number__icontains=q)
                | Q(plate_normalized__icontains=norm)
                | Q(owner__full_name__icontains=q)
                | Q(brand_model__icontains=q)
                | Q(registration_region__icontains=q)
            )
        vehicles = list(qs)
        if compliance_filter in VALID_COMPLIANCE_FILTERS:
            vehicles = [
                v
                for v in vehicles
                if compute_vehicle_compliance_summary(v)["overall_status"] == compliance_filter
            ]
        return Response(
            {
                "disclaimer": DISCLAIMER,
                "count": len(vehicles),
                "results": SyntheticVehicleSerializer(vehicles, many=True).data,
            }
        )


    def post(self, request):
        serializer = SyntheticVehicleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            vehicle = serializer.save()
            record_audit(
                action="VEHICLE_CREATED",
                actor=request.user,
                target_type="VEHICLE",
                target_id=str(vehicle.id),
                reason=f"Ajout du véhicule fictif {vehicle.plate_number}",
                metadata={"plate_number": vehicle.plate_number, "brand_model": vehicle.brand_model},
                ip_address=get_client_ip(request),
            )
        return Response(SyntheticVehicleSerializer(vehicle).data, status=status.HTTP_201_CREATED)


class SyntheticVehicleDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("vehicles:manage")]

    def patch(self, request, vehicle_id):
        with transaction.atomic():
            vehicle = get_object_or_404(
                SyntheticVehicle.objects.select_related("owner").prefetch_related("documents"),
                pk=vehicle_id,
            )
            before = _vehicle_snapshot(vehicle)
            owner_data = request.data.get("owner")
            data = request.data.copy()
            if isinstance(owner_data, dict):
                current = SyntheticVehicleSerializer(vehicle).data["owner"]
                data["owner"] = {**current, **owner_data}
            serializer = SyntheticVehicleSerializer(vehicle, data=data, partial=True)
            serializer.is_valid(raise_exception=True)
            vehicle = serializer.save()
            changes = diff_changes(before, _vehicle_snapshot(vehicle))
            if changes:
                record_audit(
                    action="VEHICLE_UPDATED",
                    actor=request.user,
                    target_type="VEHICLE",
                    target_id=str(vehicle.id),
                    reason=f"Modification du véhicule fictif {vehicle.plate_number} ({', '.join(changes)})",
                    metadata={"plate_number": vehicle.plate_number, "changes": changes},
                    ip_address=get_client_ip(request),
                )
        return Response(SyntheticVehicleSerializer(vehicle).data)

    def delete(self, request, vehicle_id):
        with transaction.atomic():
            vehicle = get_object_or_404(
                SyntheticVehicle.objects.select_related("owner").prefetch_related("documents"),
                pk=vehicle_id,
            )
            if vehicle.dossiers.exists():
                return Response(
                    {"detail": "Des dossiers sont liés à ce véhicule : la fiche doit être conservée."},
                    status=status.HTTP_409_CONFLICT,
                )
            snapshot = _vehicle_snapshot(vehicle)
            owner = vehicle.owner
            vehicle.delete()
            if not owner.vehicles.exists():
                owner.delete()
            record_audit(
                action="VEHICLE_DELETED",
                actor=request.user,
                target_type="VEHICLE",
                target_id=str(vehicle_id),
                reason=f"Suppression du véhicule fictif {snapshot['plate_number']}",
                metadata=snapshot,
                ip_address=get_client_ip(request),
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class VehicleDocumentListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAuthenticated(), IsMFAVerified(), RequirePermission("vehicle_docs:manage")()]
        return [
            IsAuthenticated(),
            IsMFAVerified(),
            RequirePermission(
                "vehicles:view",
                "vehicles:manage",
                "vehicle_docs:manage",
                "dossiers:view",
                any_of=True,
            )(),
        ]

    def get(self, request, vehicle_id):
        vehicle = get_object_or_404(
            SyntheticVehicle.objects.prefetch_related("documents"), pk=vehicle_id
        )
        return Response(
            {
                "disclaimer": DISCLAIMER,
                "vehicle_id": vehicle.id,
                "plate_number": vehicle.plate_number,
                "compliance_summary": compute_vehicle_compliance_summary(vehicle),
                "results": VehicleDocumentSerializer(vehicle.documents.all(), many=True).data,
            }
        )

    def post(self, request, vehicle_id):
        vehicle = get_object_or_404(SyntheticVehicle, pk=vehicle_id)
        serializer = VehicleDocumentSerializer(data=request.data, context={"vehicle": vehicle})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            doc = serializer.save(vehicle=vehicle)
            record_audit(
                action="VEHICLE_DOC_CREATED",
                actor=request.user,
                target_type="VEHICLE_DOCUMENT",
                target_id=str(doc.id),
                reason=f"Ajout du document {doc.get_doc_type_display()} pour {vehicle.plate_number}",
                metadata={
                    "vehicle_id": vehicle.id,
                    "plate_number": vehicle.plate_number,
                    **_doc_snapshot(doc),
                },
                ip_address=get_client_ip(request),
            )
        return Response(VehicleDocumentSerializer(doc).data, status=status.HTTP_201_CREATED)


class VehicleDocumentDetailView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("vehicle_docs:manage")]

    def patch(self, request, vehicle_id, doc_id):
        with transaction.atomic():
            doc = get_object_or_404(
                VehicleDocument.objects.select_related("vehicle"),
                pk=doc_id,
                vehicle_id=vehicle_id,
            )
            before = _doc_snapshot(doc)
            serializer = VehicleDocumentSerializer(
                doc, data=request.data, partial=True, context={"vehicle": doc.vehicle}
            )
            serializer.is_valid(raise_exception=True)
            doc = serializer.save()
            changes = diff_changes(before, _doc_snapshot(doc))
            if changes:
                record_audit(
                    action="VEHICLE_DOC_UPDATED",
                    actor=request.user,
                    target_type="VEHICLE_DOCUMENT",
                    target_id=str(doc.id),
                    reason=(
                        f"Modification du document {doc.get_doc_type_display()} "
                        f"pour {doc.vehicle.plate_number} ({', '.join(changes)})"
                    ),
                    metadata={
                        "vehicle_id": doc.vehicle_id,
                        "plate_number": doc.vehicle.plate_number,
                        "doc_type": doc.doc_type,
                        "changes": changes,
                    },
                    ip_address=get_client_ip(request),
                )
        return Response(VehicleDocumentSerializer(doc).data)

    def delete(self, request, vehicle_id, doc_id):
        with transaction.atomic():
            doc = get_object_or_404(
                VehicleDocument.objects.select_related("vehicle"),
                pk=doc_id,
                vehicle_id=vehicle_id,
            )
            plate_number = doc.vehicle.plate_number
            doc_label = doc.get_doc_type_display()
            snapshot = _doc_snapshot(doc)
            snapshot["vehicle_id"] = doc.vehicle_id
            snapshot["plate_number"] = plate_number
            doc.delete()
            record_audit(
                action="VEHICLE_DOC_DELETED",
                actor=request.user,
                target_type="VEHICLE_DOCUMENT",
                target_id=str(doc_id),
                reason=f"Suppression du document {doc_label} pour {plate_number}",
                metadata=snapshot,
                ip_address=get_client_ip(request),
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlateLookupView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission(
            "vehicles:view",
            "vehicles:manage",
            "vehicle_docs:manage",
            "dossiers:view",
            any_of=True,
        ),
    ]

    def get(self, request):
        plate = (request.query_params.get("plate") or "").strip()
        match_status, vehicle, distance = lookup_plate(plate)
        return Response(
            {
                "disclaimer": DISCLAIMER,
                "query": plate,
                "match_status": match_status,
                "edit_distance": distance,
                "vehicle": SyntheticVehicleSerializer(vehicle).data if vehicle else None,
            }
        )


class SyntheticVehicleExportCSVView(APIView):
    permission_classes = [
        IsAuthenticated,
        IsMFAVerified,
        RequirePermission(
            "vehicles:view",
            "vehicles:manage",
            "vehicle_docs:manage",
            any_of=True,
        ),
    ]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        compliance_filter = (request.query_params.get("compliance") or "").strip().upper()
        qs = (
            SyntheticVehicle.objects.select_related("owner")
            .prefetch_related("documents")
            .all()
            .order_by("plate_number")
        )
        if q:
            norm = normalize_plate(q)
            qs = qs.filter(
                Q(plate_number__icontains=q)
                | Q(plate_normalized__icontains=norm)
                | Q(owner__full_name__icontains=q)
                | Q(brand_model__icontains=q)
                | Q(registration_region__icontains=q)
            )
        vehicles = list(qs)
        if compliance_filter in VALID_COMPLIANCE_FILTERS:
            vehicles = [
                v
                for v in vehicles
                if compute_vehicle_compliance_summary(v)["overall_status"] == compliance_filter
            ]

        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf, delimiter=";")
        writer.writerow(
            [
                "Plaque",
                "Type",
                "Marque / Modèle",
                "Couleur",
                "Région",
                "Titulaire [FICTIF]",
                "Conformité globale",
                "Assurance RC",
                "Visite technique",
                "Vignette fiscale",
                "Carte grise",
            ]
        )
        overall_labels = {
            "COMPLIANT": "En règle",
            "WARNING": "À surveiller",
            "NON_COMPLIANT": "Expiré",
            "ALERT": "Alerte",
        }
        for v in vehicles:
            summary = compute_vehicle_compliance_summary(v)
            docs = {d.doc_type: d for d in v.documents.all()}

            def _cell(dt: str) -> str:
                doc = docs.get(dt)
                if not doc:
                    return "Manquant"
                exp = doc.expires_at.strftime("%d/%m/%Y") if doc.expires_at else "Permanente"
                return f"{doc.compliance_label()} ({exp})"

            writer.writerow(
                [
                    v.plate_number,
                    v.vehicle_type,
                    v.brand_model,
                    v.color,
                    v.registration_region,
                    v.owner.full_name,
                    overall_labels.get(summary["overall_status"], summary["overall_status"]),
                    _cell(VehicleDocument.DocType.INSURANCE),
                    _cell(VehicleDocument.DocType.TECHNICAL_INSPECTION),
                    _cell(VehicleDocument.DocType.VIGNETTE),
                    _cell(VehicleDocument.DocType.REGISTRATION_CARD),
                ]
            )

        record_audit(
            action="VEHICLES_EXPORTED_CSV",
            actor=request.user,
            target_type="VEHICLE",
            target_id="EXPORT",
            reason=f"Export CSV de {len(vehicles)} véhicule(s) fictif(s)",
            metadata={"exported_count": len(vehicles)},
            ip_address=get_client_ip(request),
        )
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="verbalis-vehicules-fictifs.csv"'
        return resp
