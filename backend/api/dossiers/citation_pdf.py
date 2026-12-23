"""The notice of infringement: one page, in plain words, with the pictures."""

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


def _checked_by(dossier) -> str:
    """Who confirmed the infringement, in words the owner understands."""
    decisions = [d for d in dossier.decisions.all() if d.outcome != "REJECTED"]
    if any(d.stage == "SUPERVISOR_REVIEW" for d in decisions):
        who = "Un agent et un superviseur habilités ont regardé ces images et confirmé"
    else:
        who = "Un agent habilité a regardé ces images et confirmé"
    day = f" le {timezone.localtime(max(d.created_at for d in decisions)):%d/%m/%Y}" if decisions else ""
    return f"{who} l'infraction{day}."


def build_citation_pdf(citation: "Citation") -> bytes:
    from .exports import _fetch_evidence_bytes

    dossier = citation.dossier
    vehicle, infraction, camera = dossier.matched_vehicle, dossier.infraction_type, dossier.camera
    label = infraction.label if infraction else dossier.get_category_display()
    law = infraction.legal_reference if infraction else ""
    seen_at, issued_at = timezone.localtime(dossier.event_timestamp), timezone.localtime(citation.issued_at)
    name = citation.recipient_name.removeprefix("[FICTIF]").strip()
    by_kind = {file.kind: file for file in dossier.evidence_files.all()}

    def photo(*kinds: str) -> Optional[bytes]:
        found = next((by_kind[kind] for kind in kinds if kind in by_kind), None)
        return _fetch_evidence_bytes(found) if found else None

    buffer = io.BytesIO()
    canvas = Canvas(buffer, pagesize=A4, pageCompression=1)
    canvas.setTitle(f"Avis de contravention {citation.number}")
    canvas.setAuthor(_plain(settings.CITATION_ISSUER))
    canvas.setSubject(_plain(f"{label} - {citation.plate_number}"))
    page = _Page(canvas)

    for i, color in enumerate(FLAG):
        canvas.setFillColor(color)
        canvas.rect(LEFT + i * 7 * mm, HEIGHT - 19 * mm, 7 * mm, 1.3 * mm, stroke=0, fill=1)
    page.text(LEFT, HEIGHT - 16 * mm, settings.CITATION_ISSUER, size=10, bold=True)
    page.text(RIGHT, HEIGHT - 16 * mm, citation.number, size=10, bold=True, align="right")
    if vehicle.is_synthetic:
        page.rule(17 * mm)
        page.text(LEFT, 12.5 * mm, "DÉMONSTRATION : données fictives, sans valeur légale.", size=7.5, bold=True)

    page.text(LEFT, HEIGHT - 38 * mm, "Avis de contravention", size=23, bold=True)
    page.text(LEFT, HEIGHT - 45 * mm, f"Émis le {issued_at:%d/%m/%Y}", size=9.5, color=MUTED)

    top = page.field(118 * mm, HEIGHT - 50 * mm, RIGHT - 118 * mm, "Propriétaire du véhicule", name)
    top = page.block(118 * mm, top - 1, RIGHT - 118 * mm, citation.recipient_address)
    top = page.block(
        LEFT,
        min(HEIGHT - 78 * mm, top - 6 * mm),
        CONTENT,
        "Une infraction a été constatée avec le véhicule enregistré à votre nom.",
        size=10.5,
    )

    # The facts, in one box.
    column = (CONTENT - 16 * mm) / 3
    x = [LEFT + 5 * mm + i * (column + 3 * mm) for i in range(3)]
    box_top, box_height = top - 4 * mm, (59 if law else 54) * mm
    canvas.setFillColor(SOFT)
    canvas.roundRect(LEFT, box_top - box_height, CONTENT, box_height, 7, stroke=0, fill=1)
    page.text(x[0], box_top - 8 * mm, "Infraction", size=7.5, color=MUTED)
    page.block(x[0], box_top - 9 * mm, CONTENT - 10 * mm, label, size=14, bold=True)
    row = box_top - 21 * mm
    if law:
        page.block(x[0], box_top - 17 * mm, CONTENT - 10 * mm, law, size=8.5, color=MUTED)
        row -= 5 * mm
    page.field(x[0], row, column, "Date et heure", f"{seen_at:%d/%m/%Y à %H:%M}")
    page.field(x[1], row, column * 2, "Lieu", camera.address_label)
    row -= 16 * mm
    page.field(x[0], row, column, "Plaque", citation.plate_number)
    page.field(x[1], row, column, "Véhicule", f"{vehicle.brand_model}, {vehicle.color.lower()}")
    page.field(x[2], row, column, "Montant de l'amende", _amount(citation.amount_fcfa) or "À fixer")

    # What the camera saw: the original pictures, without the marks of the software.
    top = box_top - box_height - 7 * mm
    height = max(30 * mm, min(67.5 * mm, top - 62 * mm))  # a very long address makes them smaller
    main_width, side = 120 * mm, CONTENT - 124 * mm
    side_x, plate_height = LEFT + main_width + 4 * mm, height * 0.3
    end = page.picture(
        photo("SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED"), LEFT, top, main_width, height, "Le véhicule au moment des faits"
    )
    page.picture(photo("RIDER_CROP"), side_x, top, side, height - plate_height - 6 * mm, "Détail")
    page.picture(photo("PLATE_CROP"), side_x, top - height + plate_height, side, plate_height, "Plaque")

    contact = f" Contact : {settings.CITATION_CONTACT}." if settings.CITATION_CONTACT else ""
    notes = (
        ("Vérifié par une personne", _checked_by(dossier)),
        (
            "Vous contestez ?",
            f"C'est votre droit. Écrivez au service qui a émis cet avis en rappelant son numéro.{contact}",
        ),
        (
            "Vous ne conduisiez pas ?",
            "Signalez-le au même service, ainsi que la vente ou le vol du véhicule.",
        ),
    )
    top = end - 6 * mm
    width = (CONTENT - 14 * mm) / 3
    for i, (title, body) in enumerate(notes):
        left = LEFT + i * (width + 7 * mm)
        page.text(left, top - 10, title, size=10, bold=True)
        page.block(left, top - 14, width, body, size=8.8, color=HexColor("#374151"))
    canvas.showPage()
    canvas.save()
    return buffer.getvalue()
