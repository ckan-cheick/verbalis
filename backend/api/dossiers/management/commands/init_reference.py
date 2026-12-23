from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand

from accounts.rbac import ensure_rbac_catalog
from cameras.models import AdminDivision, InfractionType, Region
from dossiers.minio_client import ensure_worm_bucket

INFRACTION_CATALOG = [
    {
        "code": "NO_HELMET_MOTO",
        "label": "Absence de casque sur moto",
        "short_label": "Casque moto",
        "category_group": InfractionType.CategoryGroup.SECURITE_USAGER,
        "target_vehicles": "Motos & deux-roues",
        "legal_reference": "Code de la route du Mali (port obligatoire du casque)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "RIDER_CROP", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.ACTIVE_MVP,
        "requires_roi": False,
        "default_supervision_threshold": 0.75,
    },
    {
        "code": "RED_LIGHT",
        "label": "Franchissement de feu tricolore au rouge",
        "short_label": "Feu rouge",
        "category_group": InfractionType.CategoryGroup.SIGNALISATION,
        "target_vehicles": "Tous véhicules",
        "legal_reference": "Code de la route du Mali (respect des feux tricolores)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.ACTIVE_MVP,
        "requires_roi": True,
        "default_supervision_threshold": 0.80,
    },
    {
        "code": "NO_SEATBELT",
        "label": "Non-port de la ceinture de sécurité",
        "short_label": "Ceinture",
        "category_group": InfractionType.CategoryGroup.SECURITE_USAGER,
        "target_vehicles": "Voitures & utilitaires",
        "legal_reference": "Code de la route du Mali (port obligatoire de la ceinture)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "RIDER_CROP", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.ACTIVE_MVP,
        "requires_roi": False,
        "default_supervision_threshold": 0.80,
    },
    {
        "code": "PHONE_DRIVING",
        "label": "Usage du téléphone tenu en main au volant",
        "short_label": "Téléphone",
        "category_group": InfractionType.CategoryGroup.SECURITE_USAGER,
        "target_vehicles": "Voitures & utilitaires",
        "legal_reference": "Code de la route du Mali (interdiction du téléphone au volant)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "RIDER_CROP", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.ACTIVE_MVP,
        "requires_roi": False,
        "default_supervision_threshold": 0.82,
    },
    {
        "code": "STOP_LINE",
        "label": "Franchissement de la ligne d'effet / stop",
        "short_label": "Ligne d'effet",
        "category_group": InfractionType.CategoryGroup.SIGNALISATION,
        "target_vehicles": "Tous véhicules",
        "legal_reference": "Code de la route du Mali (marquage au sol et arrêt obligatoire)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.SCHEMA_READY,
        "requires_roi": True,
        "default_supervision_threshold": 0.78,
    },
    {
        "code": "WRONG_WAY",
        "label": "Circulation à contresens / sens interdit",
        "short_label": "Sens interdit",
        "category_group": InfractionType.CategoryGroup.CIRCULATION,
        "target_vehicles": "Tous véhicules",
        "legal_reference": "Code de la route du Mali (sens de circulation)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.SCHEMA_READY,
        "requires_roi": True,
        "default_supervision_threshold": 0.78,
    },
    {
        "code": "FORBIDDEN_PARKING",
        "label": "Arrêt ou stationnement interdit / gênant",
        "short_label": "Stationnement",
        "category_group": InfractionType.CategoryGroup.CIRCULATION,
        "target_vehicles": "Tous véhicules",
        "legal_reference": "Code de la route du Mali (stationnement réglementé)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.SCHEMA_READY,
        "requires_roi": True,
        "default_supervision_threshold": 0.75,
    },
    {
        "code": "EXCESS_SPEED",
        "label": "Excès de vitesse constaté par cinémomètre",
        "short_label": "Vitesse",
        "category_group": InfractionType.CategoryGroup.VITESSE,
        "target_vehicles": "Tous véhicules",
        "legal_reference": "Code de la route du Mali (limitations de vitesse)",
        "required_evidence_kinds": ["CLIP_MP4", "SNAPSHOT_RAW", "SNAPSHOT_ANNOTATED", "PLATE_CROP"],
        "pipeline_status": InfractionType.PipelineStatus.SCHEMA_READY,
        "requires_roi": False,
        "default_supervision_threshold": 0.85,
    },
]


class Command(BaseCommand):
    help = (
        "Données de référence idempotentes, sans compte ni donnée de démonstration : "
        "stockage WORM, découpage du Mali, catalogue d'infractions, rôles et permissions."
    )

    def handle(self, *args, **options):
        # 1. MinIO WORM bucket
        try:
            res = ensure_worm_bucket()
            self.stdout.write(self.style.SUCCESS(f"MinIO WORM OK: {res}"))
        except Exception as exc:
            self.stdout.write(self.style.WARNING(f"MinIO init warning: {exc}"))

        # 2. Mali GeoJSON & Excel administrative hierarchy
        geo_dir = Path(settings.DATA_DIR) / "geo"
        if not geo_dir.exists():
            geo_dir = Path("/data/geo")
        if Region.objects.count() < 20 or AdminDivision.objects.count() == 0:
            if (geo_dir / "mali_regions_20.geojson").exists():
                call_command("import_mali_geo", stdout=self.stdout)
            else:
                self.stdout.write(self.style.WARNING(f"Découpage du Mali introuvable dans {geo_dir}."))

        # 3. National multi-infraction catalog (never overwrites an administrator's edits)
        for item in INFRACTION_CATALOG:
            inf_obj, created = InfractionType.objects.get_or_create(
                code=item["code"],
                defaults={**{k: v for k, v in item.items() if k != "code"}, "is_active": True},
            )
            if (
                not created
                and item["pipeline_status"] == InfractionType.PipelineStatus.ACTIVE_MVP
                and inf_obj.pipeline_status == InfractionType.PipelineStatus.SCHEMA_READY
            ):
                inf_obj.pipeline_status = InfractionType.PipelineStatus.ACTIVE_MVP
                inf_obj.save(update_fields=["pipeline_status"])
        self.stdout.write(
            self.style.SUCCESS(f"Catalogue infractions OK: {len(INFRACTION_CATALOG)} types structurés.")
        )

        # 4. RBAC catalog
        rbac_info = ensure_rbac_catalog()
        self.stdout.write(
            self.style.SUCCESS(
                f"RBAC OK: {rbac_info['permissions_total']} permissions, "
                f"{rbac_info['roles_created']} rôle(s) système créé(s), "
                f"{rbac_info['users_linked']} compte(s) relié(s)."
            )
        )
