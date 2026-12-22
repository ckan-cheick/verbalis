import json
from datetime import date
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.gis.geos import Point, Polygon
from django.core.management import call_command
from django.core.management.base import BaseCommand

from accounts.rbac import ensure_rbac_catalog
from audit.services import record_audit
from cameras.models import AdminDivision, Camera, InfractionType, Region, Site, Zone
from dossiers.minio_client import ensure_worm_bucket
from dossiers.models import Dossier
from registry.models import SyntheticOwner, SyntheticVehicle, VehicleDocument, normalize_plate

User = get_user_model()

# Deterministic documented Base32 TOTP secrets ONLY for local MVP demonstration accounts.
DEMO_USERS = [
    {
        "username": "agent1",
        "password": "AgentMVP!2026",
        "role": "AGENT",
        "first_name": "Amadou",
        "last_name": "Coulibaly (Démo)",
        "email": "agent1@demo.surveillance.ml",
        "badge_number": "ML-AGT-001",
        "totp_secret": "JBSWY3DPEHPK3PXP",
        "is_staff": False,
        "is_superuser": False,
    },
    {
        "username": "superviseur1",
        "password": "SuperMVP!2026",
        "role": "SUPERVISOR",
        "first_name": "Aïssa",
        "last_name": "Diakité (Démo)",
        "email": "superviseur1@demo.surveillance.ml",
        "badge_number": "ML-SUP-001",
        "totp_secret": "KRSXG5CTMVRXEZLU",
        "is_staff": True,
        "is_superuser": False,
    },
    {
        "username": "admin1",
        "password": "AdminMVP!2026",
        "role": "ADMIN",
        "first_name": "Ousmane",
        "last_name": "Konaté (Démo)",
        "email": "admin1@demo.surveillance.ml",
        "badge_number": "ML-ADM-001",
        "totp_secret": "MFRGGZDFMZTWQ2LK",
        "is_staff": True,
        "is_superuser": True,
    },
]

DEMO_ZONES = [
    {
        "code": "BKO-C4",
        "name": "Commune IV — Lafiabougou / ACI 2000",
        "city": "Bamako",
        "description": "Axe résidentiel et administratif ouest de Bamako (données de démonstration).",
        "poly": Polygon(((-8.06, 12.61), (-8.01, 12.61), (-8.01, 12.66), (-8.06, 12.66), (-8.06, 12.61)), srid=4326),
    },
    {
        "code": "BKO-C3",
        "name": "Commune III — Centre & Pont des Martyrs",
        "city": "Bamako",
        "description": "Corridor central à fort trafic deux-roues (données de démonstration).",
        "poly": Polygon(((-8.02, 12.62), (-7.98, 12.62), (-7.98, 12.66), (-8.02, 12.66), (-8.02, 12.62)), srid=4326),
    },
    {
        "code": "BKO-C5",
        "name": "Commune V — Badalabougou / Quartier du Mali",
        "city": "Bamako",
        "description": "Rive droite sud, accès ponts (données de démonstration).",
        "poly": Polygon(((-8.03, 12.57), (-7.97, 12.57), (-7.97, 12.62), (-8.03, 12.62), (-8.03, 12.57)), srid=4326),
    },
]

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

DEMO_SITES = [
    {
        "code": "SITE-BKO-001",
        "name": "Carrefour Lafiabougou",
        "site_type": Site.SiteType.CARREFOUR_FEUX,
        "region_pcode": "ML20",
        "circonscription_pcode": "ML200104",
        "locality_label": "Lafiabougou",
        "address_label": "Avenue du Mali, 4e Arrondissement, District de Bamako",
        "lon": -8.0325,
        "lat": 12.6342,
    },
    {
        "code": "SITE-BKO-002",
        "name": "Rond-point Monument de l'Indépendance",
        "site_type": Site.SiteType.ROND_POINT,
        "region_pcode": "ML20",
        "circonscription_pcode": "ML200103",
        "locality_label": "Centre-Ville",
        "address_label": "Boulevard de l'Indépendance, 3e Arrondissement, District de Bamako",
        "lon": -8.0029,
        "lat": 12.6392,
    },
    {
        "code": "SITE-BKO-003",
        "name": "Accès Pont Fahd — Badalabougou",
        "site_type": Site.SiteType.PONT,
        "region_pcode": "ML20",
        "circonscription_pcode": "ML200105",
        "locality_label": "Badalabougou",
        "address_label": "Avenue de l'OUA, 5e Arrondissement, District de Bamako",
        "lon": -7.9912,
        "lat": 12.6085,
    },
    {
        "code": "SITE-BKO-004",
        "name": "Carrefour ACI 2000 — Place CAN",
        "site_type": Site.SiteType.CARREFOUR_FEUX,
        "region_pcode": "ML20",
        "circonscription_pcode": "ML200104",
        "locality_label": "Hamdallaye",
        "address_label": "Hamdallaye ACI 2000, 4e Arrondissement, District de Bamako",
        "lon": -8.0218,
        "lat": 12.6275,
    },
    {
        "code": "SITE-SEG-001",
        "name": "Rond-point de l'Indépendance — Ségou",
        "site_type": Site.SiteType.ROND_POINT,
        "region_pcode": "ML04",
        "circonscription_pcode": "ML0401",
        "locality_label": "Ségou",
        "address_label": "RN6 Centre-ville, Cercle de Ségou, Région de Ségou",
        "lon": -6.2633,
        "lat": 13.4408,
    },
    {
        "code": "SITE-SIK-001",
        "name": "Carrefour Route de Bobo — Sikasso",
        "site_type": Site.SiteType.CARREFOUR_FEUX,
        "region_pcode": "ML03",
        "circonscription_pcode": "ML0301",
        "locality_label": "Sikasso",
        "address_label": "RN7 Route de Bobo-Dioulasso, Cercle de Sikasso, Région de Sikasso",
        "lon": -5.6665,
        "lat": 11.3175,
    },
]

DEMO_CAMERAS = [
    {
        "code": "CAM-BKO-01",
        "name": "Avenue du Mali — Lafiabougou",
        "zone_code": "BKO-C4",
        "site_code": "SITE-BKO-001",
        "camera_role": Camera.CameraRole.REAR_PLATE,
        "infraction_codes": ["NO_HELMET_MOTO", "RED_LIGHT", "STOP_LINE"],
        "lon": -8.0325,
        "lat": 12.6342,
        "address_label": "Carrefour Lafiabougou, 4e Arrondissement, Bamako",
        "direction": "Ouest-Est",
        "fps_nominal": 15.0,
    },
    {
        "code": "CAM-BKO-02",
        "name": "Rond-point Monument de l'Indépendance",
        "zone_code": "BKO-C3",
        "site_code": "SITE-BKO-002",
        "camera_role": Camera.CameraRole.FRONT_WINDSHIELD,
        "infraction_codes": ["NO_HELMET_MOTO", "NO_SEATBELT", "PHONE_DRIVING"],
        "lon": -8.0029,
        "lat": 12.6392,
        "address_label": "Boulevard de l'Indépendance, 3e Arrondissement, Bamako",
        "direction": "Sud-Nord",
        "fps_nominal": 15.0,
    },
    {
        "code": "CAM-BKO-03",
        "name": "Avenue de l'OUA — Badalabougou",
        "zone_code": "BKO-C5",
        "site_code": "SITE-BKO-003",
        "camera_role": Camera.CameraRole.RADAR_COUPLED,
        "infraction_codes": ["NO_HELMET_MOTO", "WRONG_WAY", "EXCESS_SPEED"],
        "lon": -7.9912,
        "lat": 12.6085,
        "address_label": "Accès Pont Fahd, 5e Arrondissement, Bamako",
        "direction": "Nord-Sud",
        "fps_nominal": 15.0,
    },
    {
        "code": "CAM-BKO-04",
        "name": "Carrefour ACI 2000 — Place CAN",
        "zone_code": "BKO-C4",
        "site_code": "SITE-BKO-004",
        "camera_role": Camera.CameraRole.OVERVIEW_INTERSECTION,
        "infraction_codes": ["NO_HELMET_MOTO", "RED_LIGHT", "PHONE_DRIVING"],
        "lon": -8.0218,
        "lat": 12.6275,
        "address_label": "Hamdallaye ACI 2000, 4e Arrondissement, Bamako",
        "direction": "Est-Ouest",
        "fps_nominal": 15.0,
    },
    {
        "code": "CAM-SEG-01",
        "name": "Axe RN6 — Rond-point Indépendance Ségou",
        "zone_code": None,
        "site_code": "SITE-SEG-001",
        "camera_role": Camera.CameraRole.OVERVIEW_INTERSECTION,
        "infraction_codes": ["NO_HELMET_MOTO", "RED_LIGHT"],
        "lon": -6.2633,
        "lat": 13.4408,
        "address_label": "RN6 Centre-ville, Ségou",
        "direction": "Ouest-Est",
        "fps_nominal": 15.0,
    },
    {
        "code": "CAM-SIK-01",
        "name": "RN7 — Carrefour Route de Bobo Sikasso",
        "zone_code": None,
        "site_code": "SITE-SIK-001",
        "camera_role": Camera.CameraRole.REAR_PLATE,
        "infraction_codes": ["NO_HELMET_MOTO", "NO_SEATBELT", "RED_LIGHT"],
        "lon": -5.6665,
        "lat": 11.3175,
        "address_label": "RN7 Route de Bobo-Dioulasso, Sikasso",
        "direction": "Sud-Nord",
        "fps_nominal": 15.0,
    },
]


class Command(BaseCommand):
    help = "Initialisation idempotente du MVP (PostGIS, GeoJSON Mali, multi-infractions, MinIO WORM, comptes démo)."

    def handle(self, *args, **options):
        # 1. MinIO WORM bucket
        try:
            res = ensure_worm_bucket()
            self.stdout.write(self.style.SUCCESS(f"MinIO WORM OK: {res}"))
        except Exception as exc:
            self.stdout.write(self.style.WARNING(f"MinIO init warning: {exc}"))

        # 2. Import Mali GeoJSON & Excel administrative hierarchy if needed
        geo_dir = Path(settings.DATA_DIR) / "geo"
        if not geo_dir.exists():
            geo_dir = Path("/data/geo")
        if (geo_dir / "mali_regions_20.geojson").exists() and (
            Region.objects.count() < 20 or AdminDivision.objects.count() == 0
        ):
            call_command("import_mali_geo")

        # 3. Legacy Zones (kept for backward compatibility)
        zones_map = {}
        for z in DEMO_ZONES:
            zone, _ = Zone.objects.get_or_create(
                code=z["code"],
                defaults={
                    "name": z["name"],
                    "city": z["city"],
                    "description": z["description"],
                    "area": z["poly"],
                },
            )
            zones_map[z["code"]] = zone

        # 4. National Multi-Infraction Catalog
        inf_map = {}
        for item in INFRACTION_CATALOG:
            inf_obj, created = InfractionType.objects.get_or_create(
                code=item["code"],
                defaults={
                    "label": item["label"],
                    "short_label": item["short_label"],
                    "category_group": item["category_group"],
                    "target_vehicles": item["target_vehicles"],
                    "legal_reference": item["legal_reference"],
                    "required_evidence_kinds": item["required_evidence_kinds"],
                    "pipeline_status": item["pipeline_status"],
                    "requires_roi": item["requires_roi"],
                    "default_supervision_threshold": item["default_supervision_threshold"],
                    "is_active": True,
                },
            )
            if (
                not created
                and item["pipeline_status"] == InfractionType.PipelineStatus.ACTIVE_MVP
                and inf_obj.pipeline_status == InfractionType.PipelineStatus.SCHEMA_READY
            ):
                inf_obj.pipeline_status = InfractionType.PipelineStatus.ACTIVE_MVP
                inf_obj.save(update_fields=["pipeline_status"])
            inf_map[item["code"]] = inf_obj
        self.stdout.write(self.style.SUCCESS(f"Catalogue infractions OK: {len(inf_map)} types structurés."))

        # 5. Operational Sites linked to Mali Regions & AdminDivisions
        regions_by_pcode = {r.pcode: r for r in Region.objects.all()}
        # Demo records are only created in an empty table: this command runs at every start,
        # and must neither undo an administrator's edits nor bring deleted records back.
        seed_sites = not Site.objects.exists()
        for s in DEMO_SITES if seed_sites else []:
            region = regions_by_pcode.get(s["region_pcode"])
            if not region:
                continue
            circonscription = AdminDivision.objects.filter(
                region=region, pcode=s["circonscription_pcode"]
            ).first()
            site, _ = Site.objects.get_or_create(
                code=s["code"],
                defaults={
                    "name": s["name"],
                    "site_type": s["site_type"],
                    "region": region,
                    "circonscription": circonscription,
                    "locality_label": s["locality_label"],
                    "address_label": s["address_label"],
                    "location": Point(s["lon"], s["lat"], srid=4326),
                    "is_active": True,
                },
            )

        # 6. Cameras linked to Sites & InfractionTypes
        seed_cameras = not Camera.objects.exists()
        for c in DEMO_CAMERAS if seed_cameras else []:
            zone = zones_map.get(c["zone_code"]) if c["zone_code"] else None
            site = Site.objects.filter(code=c["site_code"]).first()
            cam, _ = Camera.objects.get_or_create(
                code=c["code"],
                defaults={
                    "name": c["name"],
                    "zone": zone,
                    "site": site,
                    "camera_role": c["camera_role"],
                    "location": Point(c["lon"], c["lat"], srid=4326),
                    "address_label": c["address_label"],
                    "direction": c["direction"],
                    "fps_nominal": c["fps_nominal"],
                    "is_active": True,
                },
            )
            inf_objs = [inf_map[code] for code in c.get("infraction_codes", []) if code in inf_map]
            if inf_objs:
                cam.infraction_types.set(inf_objs)
        self.stdout.write(
            self.style.SUCCESS(
                f"PostGIS OK: {Zone.objects.count()} zones historiques, {Site.objects.count()} sites, {Camera.objects.count()} caméras."
            )
        )

        # 7. Backfill infraction_type on existing Dossiers
        backfilled = 0
        for d in Dossier.objects.filter(infraction_type__isnull=True):
            inf_obj = inf_map.get(d.category) or inf_map.get("NO_HELMET_MOTO")
            if inf_obj:
                d.infraction_type = inf_obj
                d.save(update_fields=["infraction_type"])
                backfilled += 1
        if backfilled:
            self.stdout.write(self.style.SUCCESS(f"Dossiers mis à jour avec InfractionType: {backfilled}"))

        # 8. Synthetic Mali vehicles & owners
        plates_path = Path(settings.DATA_DIR) / "plates_fictives.json"
        if not plates_path.exists():
            plates_path = Path("/data/plates_fictives.json")
        if plates_path.exists():
            payload = json.loads(plates_path.read_text(encoding="utf-8"))
            records = payload.get("records", [])
            if not SyntheticVehicle.objects.exists():
                for item in records:
                    owner_data = item["owner"]
                    owner, _ = SyntheticOwner.objects.get_or_create(
                        full_name=owner_data["full_name"],
                        defaults={
                            "address": owner_data["address"],
                            "commune": owner_data["commune"],
                            "phone_synthetic": owner_data["phone_synthetic"],
                        },
                    )
                    SyntheticVehicle.objects.get_or_create(
                        plate_number=item["plate_number"],
                        defaults={
                            "plate_format": item.get("plate_format", "MALI_NEW"),
                            "vehicle_type": item.get("vehicle_type", "MOTO"),
                            "brand_model": item.get("brand_model", "Moto 110cc"),
                            "color": item.get("color", "Noir"),
                            "year": item.get("year", 2023),
                            "registration_region": item.get("registration_region", "BKO A1"),
                            "owner": owner,
                            "notes": item.get("notes", "[FICTIF]"),
                        },
                    )

            # Backfill missing VehicleDocument entries on existing vehicles (idempotent, never overwrites edits)
            docs_by_plate = {
                normalize_plate(item["plate_number"]): item.get("documents", [])
                for item in records
            }
            created_docs = 0
            for vehicle in SyntheticVehicle.objects.all():
                for doc_data in docs_by_plate.get(vehicle.plate_normalized, []):
                    issued_raw = doc_data.get("issued_at")
                    expires_raw = doc_data.get("expires_at")
                    _, was_created = VehicleDocument.objects.get_or_create(
                        vehicle=vehicle,
                        doc_type=doc_data["doc_type"],
                        defaults={
                            "reference_number": doc_data.get("reference_number", ""),
                            "issuer": doc_data.get("issuer", ""),
                            "issued_at": date.fromisoformat(issued_raw) if issued_raw else None,
                            "expires_at": date.fromisoformat(expires_raw) if expires_raw else None,
                            "admin_status": doc_data.get("admin_status", VehicleDocument.AdminStatus.ACTIVE),
                            "grace_days": doc_data.get("grace_days", 7),
                            "source_system": doc_data.get("source_system", "FVA-MALI-SIMULE"),
                            "notes": doc_data.get("notes", "[FICTIF] Donnée synthétique de démonstration."),
                        },
                    )
                    if was_created:
                        created_docs += 1
            if created_docs:
                self.stdout.write(
                    self.style.SUCCESS(f"Documents véhicules fictifs ajoutés : {created_docs}")
                )
        self.stdout.write(
            self.style.SUCCESS(
                f"Base fictive Mali OK: {SyntheticVehicle.objects.count()} véhicules synthétiques, "
                f"{VehicleDocument.objects.count()} documents fictifs."
            )
        )

        # 9. RBAC catalog & demo users (Argon2 hashed passwords + TOTP secrets)
        rbac_info = ensure_rbac_catalog()
        self.stdout.write(
            self.style.SUCCESS(
                f"RBAC OK: {rbac_info['permissions_total']} permissions, "
                f"{rbac_info['roles_created']} rôle(s) système créé(s), "
                f"{rbac_info['users_linked']} compte(s) relié(s)."
            )
        )
        created_users = 0
        for u in DEMO_USERS:
            user = User.objects.filter(username=u["username"]).first()
            if user is None:
                user = User(
                    username=u["username"],
                    first_name=u["first_name"],
                    last_name=u["last_name"],
                    email=u["email"],
                    role=u["role"],
                    badge_number=u["badge_number"],
                    totp_secret=u["totp_secret"],
                    totp_confirmed=True,
                    is_staff=u["is_staff"],
                    is_superuser=u["is_superuser"],
                    is_active=True,
                )
                user.set_password(u["password"])
                user.save()
                created_users += 1
            else:
                changed = False
                if not user.password.startswith("argon2$"):
                    user.set_password(u["password"])
                    changed = True
                if not user.totp_secret:
                    user.totp_secret = u["totp_secret"]
                    changed = True
                if changed:
                    user.save()
        self.stdout.write(
            self.style.SUCCESS(f"Comptes démo OK ({len(DEMO_USERS)} prêts, {created_users} créés, hash Argon2).")
        )

        # 10. Initial audit entry if empty
        from audit.models import AuditLog

        if not AuditLog.objects.exists():
            record_audit(
                action="SYSTEM_INITIALIZED",
                actor=None,
                actor_username_override="system-bootstrap",
                actor_role_override="SYSTEM",
                target_type="SYSTEM",
                target_id="MVP-MALI-2026",
                reason="Initialisation du MVP Siraba (PostGIS Mali 20 régions, catalogue multi-infractions, MinIO WORM, comptes démo 2FA).",
                metadata={
                    "regions": Region.objects.count(),
                    "sites": Site.objects.count(),
                    "cameras": len(DEMO_CAMERAS),
                    "infraction_types": len(inf_map),
                    "synthetic_vehicles": SyntheticVehicle.objects.count(),
                },
            )
        self.stdout.write(self.style.SUCCESS("Bootstrap Siraba terminé avec succès."))
