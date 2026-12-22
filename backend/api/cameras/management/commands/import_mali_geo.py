import json
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from django.conf import settings
from django.contrib.gis.geos import GEOSGeometry, MultiPolygon, Polygon
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from cameras.models import AdminDivision, Region

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_ID_ATTR = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
TEXT_TAG = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"

GEO_NAME_ALIASES = {
    "TAOUDENIT": "TAOUDENNI",
}


def normalize_name(value: str) -> str:
    if not value:
        return ""
    text = unicodedata.normalize("NFKD", str(value)).encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"\s+", " ", text.upper().strip())
    return GEO_NAME_ALIASES.get(text, text)


def clean_admin_label(value: str) -> str:
    if not value:
        return ""
    text = str(value).replace("\xa0", " ")
    text = re.sub(r"\s+", " ", text).strip()
    text = text.replace("Arrondissenrent", "Arrondissement")
    text = text.replace("Anondissement", "Arrondissement")
    text = text.replace("Arrondissemnt", "Arrondissement")
    return text


def _col_idx(cell_ref: str) -> int:
    idx = 0
    for ch in cell_ref:
        if ch.isalpha():
            idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return idx - 1


def read_xlsx_sheets(xlsx_path: Path, wanted_sheets: set[str]) -> dict[str, list[list[str]]]:
    result: dict[str, list[list[str]]] = {}
    with zipfile.ZipFile(xlsx_path) as zf:
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sst = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sst.findall("m:si", NS):
                shared_strings.append("".join(t.text or "" for t in si.iter(TEXT_TAG)))

        for sh in wb.findall(".//m:sheets/m:sheet", NS):
            name = sh.attrib["name"]
            if name not in wanted_sheets:
                continue
            rid = sh.attrib[REL_ID_ATTR]
            target = "xl/" + rel_map[rid].lstrip("/")
            root = ET.fromstring(zf.read(target))
            rows: list[list[str]] = []
            for row in root.findall(".//m:sheetData/m:row", NS):
                vals: dict[int, str] = {}
                for cell in row.findall("m:c", NS):
                    ctype = cell.attrib.get("t")
                    v_el = cell.find("m:v", NS)
                    is_el = cell.find("m:is", NS)
                    val = ""
                    if ctype == "s" and v_el is not None and v_el.text is not None:
                        val = shared_strings[int(v_el.text)]
                    elif ctype == "inlineStr" and is_el is not None:
                        val = "".join(t.text or "" for t in is_el.iter(TEXT_TAG))
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    vals[_col_idx(cell.attrib["r"])] = val
                if vals:
                    max_col = max(vals.keys())
                    rows.append([vals.get(i, "") for i in range(max_col + 1)])
            result[name] = rows
    return result


def to_multipolygon(geom_dict: dict) -> MultiPolygon:
    geom = GEOSGeometry(json.dumps(geom_dict), srid=4326)
    if not geom.valid:
        geom = geom.buffer(0)
        geom.srid = 4326
    if isinstance(geom, Polygon):
        geom = MultiPolygon(geom, srid=4326)
    elif not isinstance(geom, MultiPolygon):
        raise CommandError(f"Géométrie inattendue : {geom.geom_type}")
    return geom


class Command(BaseCommand):
    help = "Importe les 20 régions/District GeoJSON du Mali et la hiérarchie administrative Excel 2025."

    def add_arguments(self, parser):
        parser.add_argument(
            "--geojson",
            type=str,
            default="",
            help="Chemin vers mali_regions_20.geojson",
        )
        parser.add_argument(
            "--xlsx",
            type=str,
            default="",
            help="Chemin vers mali_admin_circonscriptions_2025.xlsx",
        )

    def handle(self, *args, **options):
        geo_dir = Path(settings.DATA_DIR) / "geo"
        if not geo_dir.exists():
            geo_dir = Path("/data/geo")

        geojson_path = Path(options["geojson"]) if options["geojson"] else geo_dir / "mali_regions_20.geojson"
        xlsx_path = (
            Path(options["xlsx"]) if options["xlsx"] else geo_dir / "mali_admin_circonscriptions_2025.xlsx"
        )

        if not geojson_path.exists():
            raise CommandError(f"GeoJSON introuvable : {geojson_path}")
        if not xlsx_path.exists():
            raise CommandError(f"Fichier Excel introuvable : {xlsx_path}")

        geo_data = json.loads(geojson_path.read_text(encoding="utf-8"))
        features = geo_data.get("features", [])
        if len(features) != 20:
            self.stdout.write(
                self.style.WARNING(f"Attention : {len(features)} features dans le GeoJSON (20 attendues).")
            )

        geo_by_norm: dict[str, tuple[str, dict]] = {}
        for feat in features:
            props = feat.get("properties", {})
            raw_name = props.get("shapeName", "")
            norm = normalize_name(raw_name)
            geo_by_norm[norm] = (raw_name, feat["geometry"])

        sheets = read_xlsx_sheets(xlsx_path, {"Pop_Region", "Mali"})
        pop_rows = sheets.get("Pop_Region", [])
        mali_rows = sheets.get("Mali", [])
        if not mali_rows:
            raise CommandError("Feuille 'Mali' introuvable ou vide dans le fichier Excel.")

        # Join Pop_Region strictly by normalized region name (avoids duplicate ML15 typo & ML00 Bamako)
        pop_by_norm: dict[str, int] = {}
        for row in pop_rows[1:]:
            if len(row) < 3 or not str(row[1]).strip():
                continue
            r_norm = normalize_name(row[1])
            raw_pop = str(row[2]).strip()
            if not raw_pop:
                continue
            try:
                pop_by_norm[r_norm] = int(round(float(raw_pop)))
            except ValueError:
                continue

        # Parse full hierarchy from 'Mali' sheet
        # Columns: admin1Name(0), admin1Pcod(1), admin2Name(2), admin2Pcod(3),
        #          admin3Name(4), admin3Pcod(5), admin4Name(6), admin4Pcod(7),
        #          admin5Name(8), admin5Pcod(9)
        regions_meta: dict[str, str] = {}
        cercles_meta: dict[str, tuple[str, str]] = {}  # pcode -> (name, region_pcode)
        arrs_meta: dict[str, tuple[str, str, str | None]] = {}  # pcode -> (name, region_pcode, cercle_pcode|None)
        communes_meta: dict[str, tuple[str, str, str]] = {}  # pcode -> (name, region_pcode, arr_pcode)
        quartiers_meta: dict[str, tuple[str, str, str]] = {}  # pcode -> (name, region_pcode, arr_pcode)

        for row in mali_rows[1:]:
            row = row + [""] * max(0, 10 - len(row))
            a1_name, a1_code = clean_admin_label(row[0]), clean_admin_label(row[1])
            a2_name, a2_code = clean_admin_label(row[2]), clean_admin_label(row[3])
            a3_name, a3_code = clean_admin_label(row[4]), clean_admin_label(row[5])
            a4_name, a4_code = clean_admin_label(row[6]), clean_admin_label(row[7])
            a5_name, a5_code = clean_admin_label(row[8]), clean_admin_label(row[9])

            if not a1_code or not a1_name:
                continue
            regions_meta.setdefault(a1_code, a1_name)

            if a1_code == "ML20":
                # Bamako: District -> 7 Arrondissements (admin3) -> 102 Quartiers (admin5)
                if a3_code and a3_name:
                    arrs_meta.setdefault(a3_code, (a3_name, a1_code, None))
                if a5_code and a5_name and a3_code:
                    quartiers_meta.setdefault(a5_code, (a5_name, a1_code, a3_code))
            else:
                if a2_code and a2_name:
                    cercles_meta.setdefault(a2_code, (a2_name, a1_code))
                if a3_code and a3_name and a2_code:
                    arrs_meta.setdefault(a3_code, (a3_name, a1_code, a2_code))
                if a4_code and a4_name and a3_code:
                    communes_meta.setdefault(a4_code, (a4_name, a1_code, a3_code))

        # Validate that every Excel region maps to a GeoJSON polygon
        missing_geo = []
        for pcode, r_name in sorted(regions_meta.items()):
            if normalize_name(r_name) not in geo_by_norm:
                missing_geo.append(f"{pcode}:{r_name}")
        if missing_geo:
            raise CommandError(f"Régions sans polygone GeoJSON correspondant : {missing_geo}")

        with transaction.atomic():
            region_objs: dict[str, Region] = {}
            for pcode, r_name in sorted(regions_meta.items()):
                r_norm = normalize_name(r_name)
                raw_geo_name, geom_dict = geo_by_norm[r_norm]
                mp = to_multipolygon(geom_dict)
                centroid = mp.point_on_surface
                centroid.srid = 4326
                reg, _ = Region.objects.update_or_create(
                    pcode=pcode,
                    defaults={
                        "name": r_name,
                        "geojson_name": raw_geo_name,
                        "is_district": pcode == "ML20",
                        "population_2022": pop_by_norm.get(r_norm),
                        "geom": mp,
                        "centroid": centroid,
                    },
                )
                region_objs[pcode] = reg

            # Load existing AdminDivisions for idempotent upsert
            existing_divs: dict[tuple[str, str], AdminDivision] = {
                (d.level, d.pcode): d for d in AdminDivision.objects.all()
            }

            def upsert_division(level: str, pcode: str, name: str, region: Region, parent: AdminDivision | None):
                key = (level, pcode)
                obj = existing_divs.get(key)
                if obj is None:
                    obj = AdminDivision.objects.create(
                        level=level,
                        pcode=pcode,
                        name=name,
                        region=region,
                        parent=parent,
                    )
                    existing_divs[key] = obj
                else:
                    changed = False
                    if obj.name != name:
                        obj.name = name
                        changed = True
                    if obj.region_id != region.id:
                        obj.region = region
                        changed = True
                    parent_id = parent.id if parent else None
                    if obj.parent_id != parent_id:
                        obj.parent = parent
                        changed = True
                    if changed:
                        obj.save(update_fields=["name", "region", "parent"])
                return obj

            cercle_objs: dict[str, AdminDivision] = {}
            for pcode, (name, reg_pcode) in sorted(cercles_meta.items()):
                cercle_objs[pcode] = upsert_division(
                    AdminDivision.Level.CERCLE, pcode, name, region_objs[reg_pcode], None
                )

            arr_objs: dict[str, AdminDivision] = {}
            for pcode, (name, reg_pcode, cercle_pcode) in sorted(arrs_meta.items()):
                parent = cercle_objs.get(cercle_pcode) if cercle_pcode else None
                arr_objs[pcode] = upsert_division(
                    AdminDivision.Level.ARRONDISSEMENT, pcode, name, region_objs[reg_pcode], parent
                )

            # Batch create/update Communes & Quartiers
            to_create_communes = []
            to_update_communes = []
            for pcode, (name, reg_pcode, arr_pcode) in sorted(communes_meta.items()):
                region = region_objs[reg_pcode]
                parent = arr_objs.get(arr_pcode)
                key = (AdminDivision.Level.COMMUNE, pcode)
                obj = existing_divs.get(key)
                if obj is None:
                    to_create_communes.append(
                        AdminDivision(
                            level=AdminDivision.Level.COMMUNE,
                            pcode=pcode,
                            name=name,
                            region=region,
                            parent=parent,
                        )
                    )
                else:
                    parent_id = parent.id if parent else None
                    if obj.name != name or obj.region_id != region.id or obj.parent_id != parent_id:
                        obj.name = name
                        obj.region = region
                        obj.parent = parent
                        to_update_communes.append(obj)
            if to_create_communes:
                AdminDivision.objects.bulk_create(to_create_communes, batch_size=500)
            if to_update_communes:
                AdminDivision.objects.bulk_update(to_update_communes, ["name", "region", "parent"], batch_size=500)

            to_create_quartiers = []
            to_update_quartiers = []
            for pcode, (name, reg_pcode, arr_pcode) in sorted(quartiers_meta.items()):
                region = region_objs[reg_pcode]
                parent = arr_objs.get(arr_pcode)
                key = (AdminDivision.Level.QUARTIER, pcode)
                obj = existing_divs.get(key)
                if obj is None:
                    to_create_quartiers.append(
                        AdminDivision(
                            level=AdminDivision.Level.QUARTIER,
                            pcode=pcode,
                            name=name,
                            region=region,
                            parent=parent,
                        )
                    )
                else:
                    parent_id = parent.id if parent else None
                    if obj.name != name or obj.region_id != region.id or obj.parent_id != parent_id:
                        obj.name = name
                        obj.region = region
                        obj.parent = parent
                        to_update_quartiers.append(obj)
            if to_create_quartiers:
                AdminDivision.objects.bulk_create(to_create_quartiers, batch_size=500)
            if to_update_quartiers:
                AdminDivision.objects.bulk_update(to_update_quartiers, ["name", "region", "parent"], batch_size=500)

            # Update cached counts on each Region
            for pcode, reg in region_objs.items():
                if reg.is_district:
                    reg.cercles_count = 1
                    reg.arrondissements_count = reg.divisions.filter(
                        level=AdminDivision.Level.ARRONDISSEMENT
                    ).count()
                    reg.communes_count = reg.divisions.filter(
                        level=AdminDivision.Level.QUARTIER
                    ).count()
                else:
                    reg.cercles_count = reg.divisions.filter(
                        level=AdminDivision.Level.CERCLE
                    ).count()
                    reg.arrondissements_count = reg.divisions.filter(
                        level=AdminDivision.Level.ARRONDISSEMENT
                    ).count()
                    reg.communes_count = reg.divisions.filter(
                        level=AdminDivision.Level.COMMUNE
                    ).count()
                reg.save(update_fields=["cercles_count", "arrondissements_count", "communes_count"])

        total_divs = AdminDivision.objects.count()
        self.stdout.write(
            self.style.SUCCESS(
                f"Import Mali OK : {Region.objects.count()} régions/District, "
                f"{len(cercle_objs)} cercles, {len(arr_objs)} arrondissements, "
                f"{len(communes_meta)} communes, {len(quartiers_meta)} quartiers Bamako "
                f"(total {total_divs} divisions)."
            )
        )
