"""The notice of infringement: one page to read, one page of evidence."""

from __future__ import annotations

import io
from typing import TYPE_CHECKING, Optional
from xml.sax.saxutils import escape

from django.conf import settings
from django.utils import timezone
from PIL import Image
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

if TYPE_CHECKING:
    from .models import Citation

INK, MUTED, LINE, SOFT = HexColor("#111827"), HexColor("#6B7280"), HexColor("#E5E7EB"), HexColor("#F6F7F9")
FLAG = (HexColor("#14B53A"), HexColor("#FCD116"), HexColor("#CE1126"))
WIDTH, HEIGHT = A4
LEFT, RIGHT = 18 * mm, WIDTH - 18 * mm
CONTENT = RIGHT - LEFT
# Letters of the Malian languages that the standard PDF fonts do not have.
LETTERS = str.maketrans({"ɛ": "è", "Ɛ": "È", "ɔ": "ò", "Ɔ": "Ò", "ɲ": "ny", "Ɲ": "Ny", "ŋ": "ng", "Ŋ": "Ng", "\u202f": "\u00a0"})


def _plain(value: object) -> str:
    return str(value or "").translate(LETTERS).encode("cp1252", "replace").decode("cp1252")


def _amount(value: Optional[int]) -> str:
    return f"{value:,} FCFA".replace(",", "\u00a0") if value is not None else ""


class _Page:
    """Writes from the top of the page to the bottom."""

    def __init__(self, canvas: Canvas):
        self.canvas = canvas

    def text(self, x, y, value, size=9.5, bold=False, color=INK, align="left"):
        self.canvas.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        self.canvas.setFillColor(color)
        draw = {"left": self.canvas.drawString, "right": self.canvas.drawRightString}[align]
        draw(x, y, _plain(value))

    def block(self, x, top, width, value, size=9.5, bold=False, color=INK, leading=None) -> float:
        """A paragraph from `top` down; returns where it ends."""
        style = ParagraphStyle(
            "p",
            fontName="Helvetica-Bold" if bold else "Helvetica",
            fontSize=size,
            leading=leading or size * 1.42,
            textColor=color,
            splitLongWords=1,
        )
        paragraph = Paragraph(escape(_plain(value)), style)
        _, height = paragraph.wrap(width, HEIGHT)
        paragraph.drawOn(self.canvas, x, top - height)
        return top - height

    def field(self, x, top, width, label, value) -> float:
        self.text(x, top - 7, label, size=7.5, color=MUTED)
        return self.block(x, top - 11, width, value, size=10, bold=True)

    def rule(self, y):
        self.canvas.setStrokeColor(LINE)
        self.canvas.setLineWidth(0.6)
        self.canvas.line(LEFT, y, RIGHT, y)

    def picture(self, data: Optional[bytes], x, top, width, height, caption) -> float:
        """The whole picture, never stretched, on a soft background; returns where the caption ends."""
        c = self.canvas
        c.setFillColor(SOFT)
        c.roundRect(x, top - height, width, height, 5, stroke=0, fill=1)
        try:
            with Image.open(io.BytesIO(data or b"")) as image:
                w, h = image.size
            scale = min(width / w, height / h)
            w, h = w * scale, h * scale
            c.saveState()
            clip = c.beginPath()
            clip.roundRect(x, top - height, width, height, 5)
            c.clipPath(clip, stroke=0, fill=0)
            c.drawImage(ImageReader(io.BytesIO(data)), x + (width - w) / 2, top - height + (height - h) / 2, w, h)
            c.restoreState()
        except (OSError, ZeroDivisionError):
            self.text(x + 8, top - height / 2, "Image non disponible", size=8, color=MUTED)
        self.text(x, top - height - 10, caption, size=7.5, color=MUTED)
        return top - height - 14


def build_citation_pdf(citation: "Citation") -> bytes:
    from .exports import _fetch_evidence_bytes

    dossier = citation.dossier
    vehicle, infraction, camera = dossier.matched_vehicle, dossier.infraction_type, dossier.camera
    label = infraction.label if infraction else dossier.get_category_display()
    seen_at, issued_at = timezone.localtime(dossier.event_timestamp), timezone.localtime(citation.issued_at)
    name = citation.recipient_name.removeprefix("[FICTIF]").strip()
    files = list(dossier.evidence_files.all())
    by_kind = {file.kind: file for file in files}

    def photo(*kinds: str) -> Optional[bytes]:
        found = next((by_kind[kind] for kind in kinds if kind in by_kind), None)
        return _fetch_evidence_bytes(found) if found else None

    buffer = io.BytesIO()
    canvas = Canvas(buffer, pagesize=A4, pageCompression=1)
    canvas.setTitle(f"Avis de contravention {citation.number}")
    canvas.setAuthor(_plain(settings.CITATION_ISSUER))
    canvas.setSubject(_plain(f"{label} - {citation.plate_number}"))
    page = _Page(canvas)

    def frame(number: int) -> None:
        for i, color in enumerate(FLAG):
            canvas.setFillColor(color)
            canvas.rect(LEFT + i * 7 * mm, HEIGHT - 19 * mm, 7 * mm, 1.3 * mm, stroke=0, fill=1)
        page.text(LEFT, HEIGHT - 16 * mm, settings.CITATION_ISSUER, size=10, bold=True)
        page.text(RIGHT, HEIGHT - 16 * mm, citation.number, size=10, bold=True, align="right")
        page.rule(17 * mm)
        if vehicle.is_synthetic:
            page.text(LEFT, 12.5 * mm, "DÉMONSTRATION : données fictives, sans valeur légale.", size=7.5, bold=True)
        page.text(RIGHT, 12.5 * mm, f"Dossier {dossier.reference}  |  Page {number} sur 2", size=7.5, color=MUTED, align="right")

    # --- Page 1: the notice ---
    frame(1)
    page.text(LEFT, HEIGHT - 38 * mm, "Avis de contravention", size=23, bold=True)
    page.text(LEFT, HEIGHT - 45 * mm, f"Émis le {issued_at:%d/%m/%Y}", size=9.5, color=MUTED)

    top = page.field(118 * mm, HEIGHT - 50 * mm, RIGHT - 118 * mm, "Propriétaire du véhicule", name)
    page.block(118 * mm, top - 1, RIGHT - 118 * mm, citation.recipient_address)

    top = page.block(
        LEFT, HEIGHT - 80 * mm, CONTENT, "Une infraction a été constatée avec le véhicule enregistré à votre nom.", size=10.5
    )

    # The facts, in one box.
    column = (CONTENT - 16 * mm) / 3
    x = [LEFT + 5 * mm + i * (column + 3 * mm) for i in range(3)]
    box_top, box_height = top - 4 * mm, 54 * mm
    canvas.setFillColor(SOFT)
    canvas.roundRect(LEFT, box_top - box_height, CONTENT, box_height, 7, stroke=0, fill=1)
    page.text(x[0], box_top - 8 * mm, "Infraction", size=7.5, color=MUTED)
    page.block(x[0], box_top - 9 * mm, CONTENT - 10 * mm, label, size=14, bold=True)
    row = box_top - 21 * mm
    page.field(x[0], row, column, "Date et heure", f"{seen_at:%d/%m/%Y à %H:%M}")
    page.field(x[1], row, column * 2, "Lieu", camera.address_label)
    row -= 16 * mm
    page.field(x[0], row, column, "Plaque", citation.plate_number)
    page.field(x[1], row, column, "Véhicule", f"{vehicle.brand_model}, {vehicle.color.lower()}")
    amount = _amount(citation.amount_fcfa) or "À fixer"
    page.field(x[2], row, column, "Montant de l'amende", amount)

    # What the camera saw.
    top = box_top - box_height - 7 * mm
    main_width, side = 116 * mm, CONTENT - 120 * mm
    end = page.picture(photo("SNAPSHOT_ANNOTATED", "SNAPSHOT_RAW"), LEFT, top, main_width, 66 * mm, "Le véhicule au moment des faits")
    side_x = LEFT + main_width + 4 * mm
    page.picture(photo("RIDER_CROP"), side_x, top, side, 40 * mm, "Détail")
    page.picture(photo("PLATE_CROP"), side_x, top - 46 * mm, side, 20 * mm, "Plaque")

    top = end - 5 * mm
    half = (CONTENT - 8 * mm) / 2
    contact = f" Contact : {settings.CITATION_CONTACT}." if settings.CITATION_CONTACT else ""
    for i, (title, body) in enumerate(
        (
            (
                "Vous contestez ?",
                "Vous avez le droit de contester cet avis. Écrivez au service qui l'a émis en rappelant "
                f"le numéro {citation.number}.{contact}",
            ),
            (
                "Vous ne conduisiez pas ?",
                "Une plaque identifie un véhicule, pas la personne qui conduit. Signalez-le au même service, "
                "ainsi que la vente ou le vol du véhicule.",
            ),
        )
    ):
        left = LEFT + i * (half + 8 * mm)
        page.text(left, top - 10, title, size=10, bold=True)
        page.block(left, top - 14, half, body, size=8.8, color=HexColor("#374151"))
    canvas.showPage()

    # --- Page 2: the evidence ---
    frame(2)
    page.text(LEFT, HEIGHT - 38 * mm, "Preuves", size=23, bold=True)
    top = page.picture(
        photo("SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED"), LEFT, HEIGHT - 45 * mm, CONTENT, 98 * mm, "Image d'origine, sans modification"
    )

    top -= 6 * mm
    page.text(LEFT, top, "Contrôle humain", size=11, bold=True)
    decisions = [d for d in dossier.decisions.select_related("decided_by").all() if d.outcome != "REJECTED"]
    top -= 3 * mm
    top = page.block(
        LEFT, top, CONTENT, "Un logiciel a signalé les faits. Une personne habilitée a regardé les preuves et a décidé.", size=8.8,
        color=HexColor("#374151"),
    )
    top -= 2 * mm
    for decision in decisions:
        done_at = timezone.localtime(decision.created_at)
        who = "Superviseur" if decision.stage == "SUPERVISOR_REVIEW" else "Agent"
        top -= 5 * mm
        page.text(LEFT, top, f"{done_at:%d/%m/%Y à %H:%M}", size=8.8)
        page.text(LEFT + 36 * mm, top, f"{who} n° {decision.decided_by_id}", size=8.8, bold=True)
        page.text(LEFT + 68 * mm, top, decision.get_reason_code_display(), size=8.8)

    top -= 11 * mm
    page.text(LEFT, top, "Fichiers conservés", size=11, bold=True)
    top -= 3 * mm
    top = page.block(
        LEFT,
        top,
        CONTENT,
        f"Ils sont verrouillés jusqu'au {timezone.localtime(dossier.expires_at):%d/%m/%Y}. L'empreinte SHA-256 "
        "permet de prouver qu'un fichier n'a pas été modifié.",
        size=8.8,
        color=HexColor("#374151"),
    )
    top -= 3 * mm
    for file in files:
        page.rule(top)
        top -= 5 * mm
        page.text(LEFT, top, file.get_kind_display(), size=8.5, bold=True)
        canvas.setFont("Courier", 7.2)
        canvas.setFillColor(MUTED)
        canvas.drawRightString(RIGHT, top, file.sha256)
        top -= 2.4 * mm
    page.rule(top)

    if infraction and infraction.legal_reference:
        page.text(LEFT, top - 9 * mm, f"Texte applicable : {infraction.legal_reference}", size=8.5, color=MUTED)
    canvas.showPage()
    canvas.save()
    return buffer.getvalue()
