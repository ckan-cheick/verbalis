# Fiches Modèles & Licences — Surveillance Routière Intelligente (Mali) MVP

> **Avertissement fondamental** : Aucun modèle de ce pipeline ne constitue une preuve juridique ni un outil de sanction automatique. **L'IA signale, l'agent décide.** Toute décision requiert une validation humaine motivée, et tout déploiement réel au Mali exige l'autorisation préalable des autorités compétentes (protection des données personnelles, cadre légal de la vidéosurveillance et de la verbalisation).

---

## 1. Inventaire des modèles (sans AGPL-3.0)

| Rôle | Modèle / Fichier | Format | Licence | Usage dans le pipeline |
|---|---|---|---|---|
| **Détection véhicules, feux & téléphones** | `yolox_s.onnx` (Megvii YOLOX-S, v0.1.1rc0) | ONNX (FP32) | **Apache 2.0** | Détection frame par frame (`person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`, `traffic_light`, `cell_phone`) |
| **Suivi multi-objets** | ByteTrack (implémentation Python / NumPy / SciPy) | Algorithme CPU | **MIT** | Suivi temporel continu des motos et véhicules (Filtre de Kalman + association Hongroise à 2 niveaux) |
| **Classification port du casque** | `helmet_classifier.onnx` (`yomaestro/motorcycle-helmet-classifier`, backbone ConvNeXt-Tiny) | ONNX (FP32) | **CC-BY-4.0** (backbone `timm/convnext_tiny.fb_in22k_ft_in1k` : **Apache 2.0**) | **Piloté par événement** : appelé uniquement sur les motos suivies. Sortie multi-position `P0,D,P1,P2,P3` × (`absent`, `helmet`, `no_helmet`) |
| **Classification habitacle (ceinture & téléphone)** | `siglip2_vision_fp16.onnx` (`onnx-community/siglip2-base-patch16-224-ONNX`) + `siglip2_cabin_prompts.npz` | ONNX (FP16) | **Apache 2.0** | **Piloté par événement** : analyse zéro-shot des recadrages pare-brise (`NO_SEATBELT`, `PHONE_DRIVING`) avec porte de visibilité habitacle, fusionnée avec YOLOX classe 67 (`cell_phone`) |
| **Détection feu rouge (`RED_LIGHT`)** | Module géométrique & HSV (`red_light.py`) | OpenCV CPU | **Apache 2.0 / MIT** | Analyse HSV lissée du feu tricolore (zone ROI manuelle ou auto YOLOX) + franchissement de la ligne d'effet calibrée (`camera.roi_config`) |
| **Localisation plaque** | `yolo-v9-t-384-license-plates-end2end.onnx` (`ankandrew/open-image-models`) | ONNX (FP32) | **MIT** | **Piloté par événement** : appelé uniquement sur les motos suspectées d'absence de casque |
| **OCR plaque** | `rapidocr-onnxruntime` (PP-OCRv4 ONNX / PaddleOCR) | ONNX (CPU) | **Apache 2.0** | Lecture des caractères de la plaque recadrée + normalisation formats Mali (`LL CCC LL` / `LL CCCC MD`) |

### Attributions requises

- **YOLOX** : Megvii-BaseDetection/YOLOX, licence Apache 2.0.
- **ConvNeXt** : Liu et al. (2022), poids ImageNet via `timm`, licence Apache 2.0.
- **HELMET Dataset** (jeu d'entraînement du classifieur casque) :
  > Lin, H., Deng, J. D., Albers, D., & Siebert, F. W. (2020). *Helmet Use Detection of Tracked Motorcycles Using CNN-Based Multi-Task Learning*. IEEE Access, 8, 162073–162084. `https://doi.org/10.1109/ACCESS.2020.3021357` — Licence **CC BY 4.0** (`https://osf.io/4pwj8/`).
- **open-image-models** : `ankandrew/open-image-models`, licence MIT.
- **RapidOCR / PaddleOCR** : RapidAI / Baidu PaddleOCR, licence Apache 2.0.
- **SigLIP 2** : Google (`google/siglip2-base-patch16-224`, export ONNX `onnx-community/siglip2-base-patch16-224-ONNX`), licence Apache 2.0.

> **Pourquoi pas Ultralytics YOLOv8/v11 ?** Conformément au cahier des charges, Ultralytics étant distribué sous licence **AGPL-3.0**, ce MVP n'embarque ni `ultralytics` ni `torch` et repose intégralement sur **ONNX Runtime CPU** avec des modèles permissifs (Apache 2.0 / MIT / CC-BY-4.0).

---

## 2. Limites connues et risques opérationnels

1. **Biais de domaine (principal risque projet)** :
   - Le classifieur de casque a été entraîné sur des vidéos CCTV de Myanmar (2016), pas sur Bamako.
   - Sans jeu de données local annoté (motos *Jakarta/Sanili*, trafic dense, poussière d'Harmattan, casques ouverts/noirs, conduite nocturne), les performances réelles en production seront inférieures aux métriques de laboratoire.
2. **Confusions connues (cas limites)** :
   - **Casques noirs mats / sombres ou visières teintées** : peuvent être confondus avec des cheveux ou une tête nue, générant des faux positifs (d'où la validation humaine et la supervision obligatoire sous le seuil de confiance).
   - **Nuit / éblouissement phares / flou de mouvement** : chute de netteté pénalisant à la fois la classification casque et l'OCR de plaque.
   - **Poussière / contre-jour** : baisse de contraste dégradant la détection de plaque.
   - **Pas de classe « indéterminé »** : le classifieur choisit toujours entre `absent`, `helmet` et `no_helmet`, même si la tête est occultée.
3. **Plaque ≠ Conducteur** :
   - La lecture d'une plaque identifie un **véhicule** (et ici une fiche fictive), jamais la personne physique qui conduisait au moment des faits.
4. **Absence d'estimation de vitesse** :
   - Aucune vitesse opposable n'est déduite d'une vidéo monoculaire ; seul un instrument homologué est recevable.
5. **Matériel CPU** :
   - Sans GPU NVIDIA, le MVP traite des fichiers vidéo préenregistrés à faible cadence (pas de flux RTSP temps réel multi-caméras). Les modèles ONNX restent directement réutilisables avec TensorRT ou un futur boîtier périphérique (phase 3).
6. **Limites spécifiques multi-infractions** :
   - **`RED_LIGHT`** : requiert le calibrage de la **ligne d'effet** dans `Zones ROI` ; peut être perturbé par le soleil rasant sur un feu mal orienté.
   - **`NO_SEATBELT` & `PHONE_DRIVING`** : exigent une caméra **face pare-brise** (`FRONT_WINDSHIELD`). Les reflets solaires, vitres teintées, vêtements noirs (confusion sangle noire) et la nuit dégradent fortement la visibilité habitacle — la porte de visibilité et la **validation humaine obligatoire** restent indispensables.
7. **Cadre légal et vie privée** :
   - Collecte limitée, durées de conservation configurables (30 j par défaut, 7 j si rejeté, 90 j si validé), contrôle d'accès par rôles + 2FA TOTP, preuves verrouillées WORM + SHA-256 et journal d'audit chaîné en ajout seul.
