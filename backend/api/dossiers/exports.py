"""Probationary PDF dossier export and UTF-8-SIG CSV export."""

from __future__ import annotations

import csv
import io
from xml.sax.saxutils import escape

from django.conf import settings
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image as RLImage, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from accounts.permissions import IsMFAVerified, RequirePermission
from audit.services import get_client_ip, record_audit
from registry.models import VehicleDocument

from .minio_client import get_s3_client
from .models import Dossier
from .serializers import OCR_GUARDRAIL_MESSAGE

EMERALD = colors.HexColor("#146C43")
SLATE_DARK = colors.HexColor("#0F172A")
SLATE_MUTED = colors.HexColor("#475569")
BORDER_LIGHT = colors.HexColor("#CBD5E1")
BG_SUBTLE = colors.HexColor("#F8FAFC")
AMBER_BG = colors.HexColor("#FFFBEB")
AMBER_BORDER = colors.HexColor("#D97706")
AMBER_TEXT = colors.HexColor("#92400E")
DANGER_TEXT = colors.HexColor("#B91C1C")
MALI_GREEN = colors.HexColor("#14B53A")
MALI_GOLD = colors.HexColor("#FCD116")
MALI_RED = colors.HexColor("#CE1126")


def _pdf_text(value: object) -> str:
    """Normalize glyphs unavailable in ReportLab Helvetica (Latin-1) and escape XML."""
    text = str(value if value is not None else "-")
    replacements = {
        "\u2014": "-",
        "\u2013": "-",
        "\u2019": "'",
        "\u2018": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u0153": "oe",
        "\u0152": "OE",
        "\u2022": "-",
        "\u00a0": " ",
        "\u202f": " ",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    cleaned = text.encode("latin-1", "replace").decode("latin-1")
    return escape(cleaned)


def _fmt_dt(dt) -> str:
    if not dt:
        return "-"
    return timezone.localtime(dt).strftime("%d/%m/%Y %H:%M:%S")


def _fmt_date(d) -> str:
    if not d:
        return "Permanente"
    return d.strftime("%d/%m/%Y")


def _fmt_bytes(size: int) -> str:
    if size < 1024:
        return f"{size} o"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} Ko"
    return f"{size / (1024 * 1024):.2f} Mo"


def _fetch_evidence_bytes(evidence_file) -> bytes | None:
    if getattr(settings, "TESTING", False):
        return None
    try:
        resp = get_s3_client().get_object(Bucket=evidence_file.bucket, Key=evidence_file.object_key)
        return resp["Body"].read()
    except Exception:
        return None


def _build_image_flowable(data: bytes | None, max_w_mm: float, max_h_mm: float):
    if not data:
        return None
    try:
        from PIL import Image as PILImage

        buf = io.BytesIO(data)
        with PILImage.open(buf) as pil_img:
            w, h = pil_img.size
        if w <= 0 or h <= 0:
            return None
        scale = min((max_w_mm * mm) / w, (max_h_mm * mm) / h)
        return RLImage(io.BytesIO(data), width=w * scale, height=h * scale)
    except Exception:
        return None


def _kv_table(rows: list[tuple[str, str]], styles, content_width: float) -> Table:
    data = [
        [
            Paragraph(f"<b>{_pdf_text(k)}</b>", styles["cell_label"]),
            Paragraph(_pdf_text(v), styles["cell"]),
        ]
        for k, v in rows
    ]
    tbl = Table(data, colWidths=[52 * mm, content_width - 52 * mm], repeatRows=0)
    tbl.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (0, -1), BG_SUBTLE),
                ("GRID", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    return tbl


def build_dossier_pdf(dossier: Dossier, actor_username: str) -> bytes:
    buf = io.BytesIO()
    margin = 14 * mm
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=margin,
        rightMargin=margin,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title=f"Dossier probatoire {dossier.reference}",
        author="Verbalis — Surveillance Routière Intelligente (Mali)",
    )
    content_width = A4[0] - 2 * margin

    base = getSampleStyleSheet()
    styles = {
        "title": ParagraphStyle(
            "title", parent=base["Heading1"], fontName="Helvetica-Bold", fontSize=14, leading=17, textColor=SLATE_DARK
        ),
        "subtitle": ParagraphStyle(
            "subtitle", parent=base["Normal"], fontName="Helvetica", fontSize=9, leading=12, textColor=SLATE_MUTED
        ),
        "h2": ParagraphStyle(
            "h2",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=10.5,
            leading=13,
            textColor=EMERALD,
            spaceBefore=8,
            spaceAfter=4,
        ),
        "cell": ParagraphStyle(
            "cell", parent=base["Normal"], fontName="Helvetica", fontSize=8.5, leading=11, textColor=SLATE_DARK
        ),
        "cell_label": ParagraphStyle(
            "cell_label", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=8.3, leading=11, textColor=SLATE_MUTED
        ),
        "mono": ParagraphStyle(
            "mono", parent=base["Normal"], fontName="Courier", fontSize=6.7, leading=8.5, textColor=SLATE_DARK
        ),
        "notice": ParagraphStyle(
            "notice", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=8.5, leading=11.5, textColor=AMBER_TEXT
        ),
        "danger": ParagraphStyle(
            "danger", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=8.3, leading=11, textColor=DANGER_TEXT
        ),
        "caption": ParagraphStyle(
            "caption", parent=base["Normal"], fontName="Helvetica", fontSize=7.5, leading=9.5, textColor=SLATE_MUTED, alignment=1
        ),
    }

    story = []

    # Mali tricolor header stripe
    flag = Table([["", "", ""]], colWidths=[content_width / 3] * 3, rowHeights=[3 * mm])
    flag.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, 0), MALI_GREEN),
                ("BACKGROUND", (1, 0), (1, 0), MALI_GOLD),
                ("BACKGROUND", (2, 0), (2, 0), MALI_RED),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    story.append(flag)
    story.append(Spacer(1, 5 * mm))

    story.append(Paragraph(_pdf_text("DOSSIER PROBATOIRE DE SIGNALEMENT ROUTIER"), styles["title"]))
    story.append(
        Paragraph(
            _pdf_text(
                f"VERBALIS (Mali) | Référence : {dossier.reference} | Statut : {dossier.get_status_display()} "
                f"| Exporté le {_fmt_dt(timezone.now())} par {actor_username}"
            ),
            styles["subtitle"],
        )
    )
    story.append(Spacer(1, 3.5 * mm))

    # Principle & synthetic data disclaimer
    notice_tbl = Table(
        [
            [
                Paragraph(
                    _pdf_text(
                        "DONNÉES FICTIVES UNIQUEMENT — PRINCIPE FONDAMENTAL : "
                        "L'IA signale, l'agent décide : aucune sanction automatique. "
                        "Ce document est une pièce d'examen humain à valeur démonstrative."
                    ),
                    styles["notice"],
                )
            ]
        ],
        colWidths=[content_width],
    )
    notice_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), AMBER_BG),
                ("BOX", (0, 0), (-1, -1), 0.75, AMBER_BORDER),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(notice_tbl)

    # Section 1: Event Metadata
    story.append(Paragraph(_pdf_text("1. Identification de l'événement"), styles["h2"]))
    site = dossier.camera.site if dossier.camera else None
    region = site.region if site and site.region_id else None
    location_parts = [p for p in [region.name if region else "", site.name if site else ""] if p]
    meta_rows = [
        ("Référence dossier", dossier.reference),
        ("Infraction signalée", dossier.infraction_type.label if dossier.infraction_type else dossier.get_category_display()),
        ("Statut actuel", dossier.get_status_display()),
        ("Date & heure (Bamako)", _fmt_dt(dossier.event_timestamp)),
        ("Lieu / Site", " - ".join(location_parts) or "-"),
        ("Caméra", f"{dossier.camera.code} - {dossier.camera.name}"),
        ("Adresse", dossier.camera.address_label or "-"),
        ("Source vidéo", dossier.video_job.source_filename if dossier.video_job else "-"),
        ("Suivi & image", f"Track #{dossier.track_id} | Frame {dossier.event_frame_index}"),
        ("Seconde validation requise", f"Oui ({dossier.supervision_reason or 'QA'})" if dossier.requires_supervision else "Non"),
        ("Conservation WORM jusqu'au", _fmt_dt(dossier.expires_at)),
    ]
    story.append(_kv_table(meta_rows, styles, content_width))

    # Section 2: AI Scores & Plate OCR
    story.append(Paragraph(_pdf_text("2. Indicateurs IA et lecture de plaque (OCR)"), styles["h2"]))
    ai_rows = [
        ("Score détection infraction IA", f"{round(dossier.helmet_no_helmet_score * 100)} % ({dossier.helmet_no_helmet_score:.3f})"),
        ("Score détection véhicule", f"{round(dossier.vehicle_det_score * 100)} %"),
        ("Plaque lue (OCR brut)", dossier.plate_raw_ocr or "-"),
        ("Plaque retenue / corrigée", dossier.display_plate),
        ("Score confiance OCR", f"{round(dossier.plate_ocr_score * 100)} %"),
        ("Correspondance registre fictif", dossier.get_plate_match_status_display()),
    ]
    story.append(_kv_table(ai_rows, styles, content_width))

    # Section 3: Visual Evidence
    evidence_list = list(dossier.evidence_files.all())
    by_kind = {e.kind: e for e in evidence_list}
    snap_ev = by_kind.get("SNAPSHOT_ANNOTATED") or by_kind.get("SNAPSHOT_RAW")
    plate_ev = by_kind.get("PLATE_CROP")
    rider_ev = by_kind.get("RIDER_CROP")

    snap_img = _build_image_flowable(_fetch_evidence_bytes(snap_ev), 108, 62) if snap_ev else None
    plate_img = _build_image_flowable(_fetch_evidence_bytes(plate_ev), 64, 26) if plate_ev else None
    rider_img = _build_image_flowable(_fetch_evidence_bytes(rider_ev), 64, 34) if rider_ev else None

    if snap_img or plate_img or rider_img:
        story.append(Paragraph(_pdf_text("3. Extraits visuels horodatés"), styles["h2"]))
        right_stack = []
        if rider_img:
            right_stack.append(rider_img)
            right_stack.append(Paragraph(_pdf_text("Recadrage conducteur / véhicule"), styles["caption"]))
            right_stack.append(Spacer(1, 2 * mm))
        if plate_img:
            right_stack.append(plate_img)
            right_stack.append(Paragraph(_pdf_text("Recadrage plaque"), styles["caption"]))

        cells = [
            [
                [snap_img, Paragraph(_pdf_text("Capture annotée IA"), styles["caption"])]
                if snap_img
                else Paragraph(_pdf_text("Capture non disponible"), styles["cell"]),
                right_stack if right_stack else Paragraph(_pdf_text("Aucun recadrage disponible"), styles["cell"]),
            ]
        ]
        ev_grid = Table(cells, colWidths=[112 * mm, content_width - 112 * mm])
        ev_grid.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("BOX", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                    ("INNERGRID", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(ev_grid)

    # Section 4: Synthetic Vehicle & Mandatory Documents (respecting OCR guardrail)
    story.append(Paragraph(_pdf_text("4. Véhicule et documents obligatoires (Base fictive)"), styles["h2"]))
    if dossier.plate_match_status == Dossier.MatchStatus.FUZZY:
        story.append(Paragraph(_pdf_text(f"GARDE-FOU OCR : {OCR_GUARDRAIL_MESSAGE}"), styles["danger"]))
    elif dossier.matched_vehicle and dossier.plate_match_status == Dossier.MatchStatus.EXACT:
        veh = dossier.matched_vehicle
        story.append(
            _kv_table(
                [
                    ("Plaque (registre fictif)", veh.plate_number),
                    ("Véhicule", f"{veh.brand_model} ({veh.vehicle_type}) - {veh.color}"),
                    ("Titulaire [FICTIF]", f"{veh.owner.full_name} ({veh.owner.commune})"),
                    ("Note juridique", "Une plaque identifie un véhicule, pas la personne qui conduit."),
                ],
                styles,
                content_width,
            )
        )
        story.append(Spacer(1, 2.5 * mm))
        doc_header = [
            Paragraph(_pdf_text("<b>Document</b>"), styles["cell_label"]),
            Paragraph(_pdf_text("<b>Référence</b>"), styles["cell_label"]),
            Paragraph(_pdf_text("<b>Émetteur [FICTIF]</b>"), styles["cell_label"]),
            Paragraph(_pdf_text("<b>Expiration</b>"), styles["cell_label"]),
            Paragraph(_pdf_text("<b>Conformité</b>"), styles["cell_label"]),
        ]
        doc_rows = [doc_header]
        docs_by_type = {d.doc_type: d for d in veh.documents.all()}
        for doc_type, label in VehicleDocument.DocType.choices:
            vd = docs_by_type.get(doc_type)
            if vd is None:
                doc_rows.append(
                    [
                        Paragraph(_pdf_text(label), styles["cell"]),
                        Paragraph("-", styles["cell"]),
                        Paragraph("-", styles["cell"]),
                        Paragraph("-", styles["cell"]),
                        Paragraph(_pdf_text("Manquant"), styles["danger"]),
                    ]
                )
            else:
                comp_status = vd.compute_compliance()
                comp_label = vd.compliance_label()
                st_style = styles["danger"] if comp_status in ("EXPIRED", "ALERT") else styles["cell"]
                doc_rows.append(
                    [
                        Paragraph(_pdf_text(label), styles["cell"]),
                        Paragraph(_pdf_text(vd.reference_number or "-"), styles["cell"]),
                        Paragraph(_pdf_text(vd.issuer or "-"), styles["cell"]),
                        Paragraph(_pdf_text(_fmt_date(vd.expires_at)), styles["cell"]),
                        Paragraph(_pdf_text(comp_label), st_style),
                    ]
                )
        dtbl = Table(doc_rows, colWidths=[36 * mm, 32 * mm, 46 * mm, 26 * mm, content_width - 140 * mm], repeatRows=1)
        dtbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), BG_SUBTLE),
                    ("GRID", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(dtbl)
    else:
        story.append(
            Paragraph(
                _pdf_text("Aucun véhicule du registre fictif ne correspond exactement à cette plaque."),
                styles["cell"],
            )
        )

    # Section 5: Human Decision History
    story.append(Paragraph(_pdf_text("5. Historique des décisions humaines"), styles["h2"]))
    decisions = list(dossier.decisions.select_related("decided_by").all())
    if decisions:
        dec_rows = [
            [
                Paragraph(_pdf_text("<b>Date</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Étape</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Décision</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Décideur</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Motif / Détails</b>"), styles["cell_label"]),
            ]
        ]
        for dec in decisions:
            detail_txt = dec.get_reason_code_display()
            if dec.reason_detail:
                detail_txt += f" - {dec.reason_detail}"
            if dec.plate_correction:
                detail_txt += f" (Plaque corrigée : {dec.plate_correction})"
            dec_rows.append(
                [
                    Paragraph(_pdf_text(_fmt_dt(dec.created_at)), styles["cell"]),
                    Paragraph(_pdf_text(dec.get_stage_display()), styles["cell"]),
                    Paragraph(_pdf_text(dec.get_outcome_display()), styles["cell"]),
                    Paragraph(_pdf_text(f"{dec.decided_by.username} ({dec.decided_by.get_role_display()})"), styles["cell"]),
                    Paragraph(_pdf_text(detail_txt), styles["cell"]),
                ]
            )
        dec_tbl = Table(dec_rows, colWidths=[30 * mm, 28 * mm, 26 * mm, 36 * mm, content_width - 120 * mm], repeatRows=1)
        dec_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), BG_SUBTLE),
                    ("GRID", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(dec_tbl)
    else:
        story.append(Paragraph(_pdf_text("Aucune décision humaine enregistrée pour le moment."), styles["cell"]))

    # Section 6: Cryptographic Integrity Proof (SHA-256 + WORM)
    story.append(Paragraph(_pdf_text("6. Preuves cryptographiques et conservation WORM (SHA-256)"), styles["h2"]))
    if evidence_list:
        ev_rows = [
            [
                Paragraph(_pdf_text("<b>Type de preuve</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Taille</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Verrou WORM</b>"), styles["cell_label"]),
                Paragraph(_pdf_text("<b>Empreinte SHA-256</b>"), styles["cell_label"]),
            ]
        ]
        for item in evidence_list:
            ev_rows.append(
                [
                    Paragraph(_pdf_text(item.get_kind_display()), styles["cell"]),
                    Paragraph(_pdf_text(_fmt_bytes(item.size_bytes)), styles["cell"]),
                    Paragraph(_pdf_text(item.object_lock_mode), styles["cell"]),
                    Paragraph(_pdf_text(item.sha256), styles["mono"]),
                ]
            )
        hash_tbl = Table(ev_rows, colWidths=[38 * mm, 20 * mm, 25 * mm, content_width - 83 * mm], repeatRows=1)
        hash_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), BG_SUBTLE),
                    ("GRID", (0, 0), (-1, -1), 0.4, BORDER_LIGHT),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(hash_tbl)
    else:
        story.append(Paragraph(_pdf_text("Aucun fichier de preuve rattaché."), styles["cell"]))

    doc.build(story)
    return buf.getvalue()


class DossierExportPDFView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:view")]

    def get(self, request, dossier_id):
        dossier = get_object_or_404(
            Dossier.objects.select_related(
                "camera",
                "camera__site",
                "camera__site__region",
                "infraction_type",
                "video_job",
                "matched_vehicle",
                "matched_vehicle__owner",
            ).prefetch_related(
                "evidence_files",
                "decisions",
                "decisions__decided_by",
                "matched_vehicle__documents",
            ),
            pk=dossier_id,
        )
        pdf_bytes = build_dossier_pdf(dossier, request.user.username)
        record_audit(
            action="DOSSIER_EXPORTED_PDF",
            actor=request.user,
            target_type="DOSSIER",
            target_id=str(dossier.id),
            reason=f"Export PDF probatoire du dossier {dossier.reference}",
            metadata={"reference": dossier.reference, "size_bytes": len(pdf_bytes)},
            ip_address=get_client_ip(request),
        )
        resp = HttpResponse(pdf_bytes, content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="dossier-{dossier.reference}.pdf"'
        return resp


class DossierExportCSVView(APIView):
    permission_classes = [IsAuthenticated, IsMFAVerified, RequirePermission("dossiers:view")]

    def get(self, request):
        from .views import filter_dossiers_queryset

        qs = filter_dossiers_queryset(request)[:5000]
        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf, delimiter=";")
        writer.writerow(
            [
                "Référence",
                "Date (Bamako)",
                "Statut",
                "Infraction",
                "Plaque",
                "Correspondance",
                "Score IA",
                "Score OCR",
                "Caméra",
                "Site",
                "Région",
                "Supervision requise",
                "Statut conformité docs",
                "Expire le",
            ]
        )
        count = 0
        for d in qs:
            site = d.camera.site if d.camera else None
            region = site.region if site and site.region_id else None
            doc_status = "En attente OCR" if d.plate_match_status == Dossier.MatchStatus.FUZZY else "-"
            if d.plate_match_status == Dossier.MatchStatus.EXACT and d.matched_vehicle:
                from registry.models import compute_vehicle_compliance_summary

                ov = compute_vehicle_compliance_summary(d.matched_vehicle)["overall_status"]
                doc_status = {
                    "COMPLIANT": "En règle",
                    "WARNING": "À surveiller",
                    "NON_COMPLIANT": "Expiré",
                    "ALERT": "Alerte",
                }.get(ov, ov)
            writer.writerow(
                [
                    d.reference,
                    _fmt_dt(d.event_timestamp),
                    d.get_status_display(),
                    d.infraction_type.short_label if d.infraction_type else d.get_category_display(),
                    d.display_plate,
                    d.get_plate_match_status_display(),
                    f"{round(d.helmet_no_helmet_score * 100)}%",
                    f"{round(d.plate_ocr_score * 100)}%",
                    d.camera.code if d.camera else "",
                    site.name if site else "",
                    region.name if region else "",
                    "Oui" if d.requires_supervision else "Non",
                    doc_status,
                    _fmt_dt(d.expires_at),
                ]
            )
            count += 1

        record_audit(
            action="DOSSIERS_EXPORTED_CSV",
            actor=request.user,
            target_type="DOSSIER",
            target_id="EXPORT",
            reason=f"Export CSV de {count} dossier(s)",
            metadata={"exported_count": count},
            ip_address=get_client_ip(request),
        )
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="verbalis-dossiers.csv"'
        return resp
