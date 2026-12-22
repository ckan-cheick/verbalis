from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List


def export_cvat_xml(videos_meta: List[Dict[str, Any]], output_path: Path) -> Path:
    """
    Generate a valid CVAT 1.1 annotations XML file describing the ground-truth
    motorcycle helmet & plate scenarios so teams can extend/re-annotate in CVAT.
    """
    root = ET.Element("annotations")
    version = ET.SubElement(root, "version")
    version.text = "1.1"

    meta = ET.SubElement(root, "meta")
    task = ET.SubElement(meta, "task")
    ET.SubElement(task, "name").text = "Surveillance_Routiere_Mali_MVP_Casque"
    ET.SubElement(task, "mode").text = "interpolation"
    labels = ET.SubElement(task, "labels")
    for lbl_name in ("motorcycle_no_helmet", "motorcycle_helmet", "license_plate"):
        lbl = ET.SubElement(labels, "label")
        ET.SubElement(lbl, "name").text = lbl_name
        ET.SubElement(lbl, "type").text = "rectangle"

    for vid in videos_meta:
        track = ET.SubElement(
            root,
            "track",
            id=str(vid.get("track_id", 0)),
            label="motorcycle_no_helmet" if vid.get("has_no_helmet_violation") else "motorcycle_helmet",
            source="ground_truth_mvp",
        )
        bbox = vid.get("moto_bbox_ref", [380, 180, 780, 660])
        box = ET.SubElement(
            track,
            "box",
            frame="0",
            outside="0",
            occluded="0",
            keyframe="1",
            xtl=f"{bbox[0]:.1f}",
            ytl=f"{bbox[1]:.1f}",
            xbr=f"{bbox[2]:.1f}",
            ybr=f"{bbox[3]:.1f}",
            z_order="0",
        )
        ET.SubElement(box, "attribute", name="video").text = vid["filename"]
        ET.SubElement(box, "attribute", name="condition").text = vid.get("condition", "")
        ET.SubElement(box, "attribute", name="plate").text = vid.get("plate_number", "")
        ET.SubElement(box, "attribute", name="has_violation").text = str(bool(vid.get("has_no_helmet_violation")))

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tree = ET.ElementTree(root)
    ET.indent(tree, space="  ")
    tree.write(output_path, encoding="utf-8", xml_declaration=True)
    return output_path
