# Fiches Modèles & Licences — Surveillance Routière Intelligente (Mali) MVP

> **Avertissement fondamental** : Aucun modèle de ce pipeline ne constitue une preuve juridique ni un outil de sanction automatique. **L'IA signale, l'agent décide.** Toute décision requiert une validation humaine motivée, et tout déploiement réel au Mali exige l'autorisation préalable des autorités compétentes (protection des données personnelles, cadre légal de la vidéosurveillance et de la verbalisation).

---

## 1. Inventaire des modèles (sans AGPL-3.0)

| Rôle | Modèle / Fichier | Format | Licence | Usage dans le pipeline |
|---|---|---|---|---|
| **Détection véhicules, feux & téléphones** | `yolox_s.onnx` (Megvii YOLOX-S, v0.1.1rc0) | ONNX (FP32) | **Apache 2.0** | Détection frame par frame (`person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`, `traffic_light`, `cell_phone`) |
| **Suivi multi-objets** | ByteTrack (implémentation Python / NumPy / SciPy) | Algorithme CPU | **MIT** | Suivi temporel continu des motos et véhicules (Filtre de Kalman + association Hongroise à 2 niveaux) |
| **Classification port du casque** | `helmet_classifier.onnx` (`yomaestro/motorcycle-helmet-classifier`, backbone ConvNeXt-Tiny) | ONNX (FP32) | **CC-BY-4.0** (backbone `timm/convnext_tiny.fb_in22k_ft_in1k` : **Apache 2.0**) | **Piloté par événement** : appelé uniquement sur les motos suivies. Sortie multi-position `P0,D,P1,P2,P3` × (`absent`, `helmet`, `no_helmet`) |
| **Classification habitacle (ceinture & téléphone)** | `siglip2_vision_fp16.onnx` (`onnx-community/siglip2-base-patch16-224-ONNX`) + `cabin_head.npz` (à entraîner, voir § 3) | ONNX (FP16) + NumPy | **Apache 2.0** (le fichier entraîné suit la licence des photos utilisées) | **Désactivé tant que le modèle n'a pas réussi son contrôle.** SigLIP 2 décrit le pare-brise, un petit modèle entraîné sur des photos annotées décide (`NO_SEATBELT`, `PHONE_DRIVING`), avec l'aide de YOLOX classe 67 (`cell_phone`) pour le téléphone |
| **Détection feu rouge (`RED_LIGHT`)** | Module géométrique & HSV (`red_light.py`) | OpenCV CPU | **Apache 2.0 / MIT** | Analyse HSV lissée du feu tricolore (zone ROI manuelle ou auto YOLOX) + franchissement de la ligne d'effet calibrée (`camera.roi_config`) |
| **Détection sens interdit (`WRONG_WAY`)** | Module géométrique (`wrong_way.py`), sans modèle propre | NumPy CPU | **MIT** | Un véhicule suivi qui franchit la ligne réglée dans le sens contraire au sens autorisé (`camera.roi_config`) est signalé une seule fois |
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
   - **`RED_LIGHT`** : requiert une **caméra fixe** et le réglage du feu et de la ligne d'arrêt (`Administration → Caméras → Tracer`, automatique puis vérifié par un humain) ; peut être perturbé par le soleil rasant sur un feu mal orienté. Réglage automatique essayé sur des scènes de synthèse, pas encore sur un vrai carrefour de Bamako.
   - **`WRONG_WAY`** : requiert une **caméra fixe** et une ligne placée seulement sur des voies de même sens. Une marche arrière franche, un demi-tour ou un véhicule autorisé (secours) peut être signalé : l'agent doit regarder la vidéo. Essayée sur une seule vidéo de synthèse montrant une moto, dans les deux réglages : 1 alerte à contresens, 0 dans le bon sens.
   - **`NO_SEATBELT` & `PHONE_DRIVING`** : exigent une caméra **face pare-brise** (`FRONT_WINDSHIELD`). Les reflets solaires, vitres teintées, vêtements noirs (confusion sangle noire) et la nuit dégradent fortement la visibilité. Au moins 3 images nettes du même véhicule doivent être d'accord, et la **validation humaine obligatoire** reste indispensable. Le modèle dit si une ceinture est visible derrière le pare-brise : il ne sait pas qui, du conducteur ou du passager, la porte.
7. **Cadre légal et vie privée** :
   - Collecte limitée, durées de conservation configurables (30 j par défaut, 7 j si rejeté, 90 j si validé), contrôle d'accès par rôles + 2FA TOTP, preuves verrouillées WORM + SHA-256 et journal d'audit chaîné en ajout seul.

---

## 3. Ceinture et téléphone : entraînement et contrôle

La première version comparait l'image à des phrases, sans entraînement ni mesure ; ses scores restaient proches de 0,5. Elle a été retirée.

1. Déposer des photos annotées dans `data/datasets/<nom>` (export « YOLOv8 » : `data.yaml`, `images/`, `labels/`), avec les classes pare-brise (`windshield`) ou personne (`person`), et ceinture (`seatbelt`) et/ou téléphone (`mobile`, `phone`).
2. Lancer `docker compose exec worker python -m eval.train_cabin /data/datasets/<nom> [/data/datasets/<autre> …]`, puis `docker compose restart worker`.
3. Le modèle regarde la moitié de la cabine où se trouve le conducteur (volant à gauche). Au plus deux copies d'une même photo sont utilisées.
4. **Le contrôle se fait sur des caméras jamais vues** : chacune est tour à tour retirée de l'apprentissage et des réglages. Les photos d'une même source sont reconnues à leur nom, chiffres mis à part ; il faut au moins 3 sources montrant chacune 10 personnes en infraction et 10 en règle.
5. Une infraction n'est mise en service que si toutes ces conditions sont remplies, sinon la raison est écrite dans `data/eval_reports/cabin.json` :
   - au moins **95 %** d'alertes justes **sur la route**, calculées en supposant 30 % de conducteurs sans ceinture et 3 % au téléphone (hypothèses à remplacer par un comptage local, `ROAD_SHARE`) ;
   - au moins **20** alertes au contrôle ;
   - au plus **5 %** d'accusations à tort chez ceux qui commettent seulement l'autre infraction, sur au moins 20 photos.

Pourquoi des caméras jamais vues : dans les photos publiques, une caméra montre presque uniquement des gens attachés, une autre presque uniquement des gens sans ceinture. Un modèle qui reconnaît la caméra semble alors reconnaître la ceinture, et se trompe dès qu'on l'installe ailleurs.

**Résultat du 23/12/2026 : contrôle raté, les deux détections restent désactivées.** Photos : « seat_belt and mobile » (aiactive20092009) et « seatbelt-vehicleoccupancy » (seatbeltdet), Roboflow Universe, CC BY 4.0 ; 2 668 personnes, 1 802 scènes, 19 sources.

| | Caméras contrôlées | Infractions trouvées | Conducteurs en règle accusés | Décision |
|---|---|---|---|---|
| Ceinture | 9 | 2,4 % | 2,4 % | Refusée : pas mieux que le hasard sur une caméra jamais vue |
| Téléphone | 2 (il en faut 3) | non mesuré | non mesuré | Refusée : pas assez de sources |

Prochaine étape : des photos prises par les caméras qui seront réellement utilisées, avec sur chacune des conducteurs attachés, non attachés et au téléphone.

