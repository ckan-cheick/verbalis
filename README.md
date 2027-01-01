**Français** · [English](README.en.md)

# Verbalis — Surveillance routière IA open source (Mali)

[![Installation et tests](https://github.com/ckan-cheick/verbalis/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ckan-cheick/verbalis/actions/workflows/ci.yml)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Sans AGPL](https://img.shields.io/badge/licences%20IA-Apache%202.0%20%2F%20MIT%20(sans%20AGPL)-145c42)](MODEL_CARDS.md)
![Python Django 5](https://img.shields.io/badge/Python-Django%205%20%2B%20PostGIS-0C4B33)
![Next.js 15](https://img.shields.io/badge/Next.js-15-black)
![ONNX Runtime CPU](https://img.shields.io/badge/IA-ONNX%20Runtime%20CPU-005CED)
![Docker Compose](https://img.shields.io/badge/Docker-Self--Hosted-2496ED)

Verbalis est un prototype **open source** et **auto-hébergé** de **surveillance routière assistée par IA** et de **lecture automatique de plaques d'immatriculation (LAPI / ALPR)** conçu pour le Mali. Il analyse des vidéos de circulation **sur processeur uniquement (CPU via ONNX Runtime, sans GPU et sans dépendance AGPL-3.0 / Ultralytics)**, repère les infractions (moto sans casque, feu rouge, sens interdit), lit la plaque et prépare un dossier avec ses preuves verrouillées. **Un agent humain décide toujours** (*human-in-the-loop*) : aucune sanction n'est automatique.

> **In English:** Verbalis is an open-source, self-hosted AI traffic violation detection and ALPR/ANPR road-safety prototype for Mali. It runs on CPU via ONNX Runtime (MIT / Apache 2.0, zero AGPL / no Ultralytics), detects helmet, red-light, and wrong-way violations, reads license plates, and builds tamper-evident case files for mandatory human review. **[Read the full English README →](README.en.md)** · **[Live overview (EN)](https://verbalis-system.vercel.app)**

**Voir la présentation en ligne : [verbalis-system.vercel.app/fr](https://verbalis-system.vercel.app/fr)** ([English version](https://verbalis-system.vercel.app))

![Dossier d'infraction Verbalis : détection IA, lecture de plaque LAPI/ALPR, preuves et décision de l'agent](docs/images/dossier.png)

| File des dossiers | Carte des caméras (Mali / PostGIS) |
|---|---|
| ![File des dossiers d'infractions à examiner](docs/images/dossiers.png) | ![Carte des caméras de surveillance routière au Mali](docs/images/carte.png) |

### Fonctionnalités principales

- **Vision par ordinateur sur CPU, sans carte graphique ni AGPL** : YOLOX-S, suivi multi-objets ByteTrack, classifieur de port du casque ConvNeXt-Tiny, détection de plaque YOLOv9-T et OCR RapidOCR (PP-OCRv4), le tout exécuté avec **ONNX Runtime CPU** et uniquement sous licences permissives (pas d'Ultralytics, pas de PyTorch).
- **Validation humaine obligatoire (*human-in-the-loop*)** : un agent valide ou rejette chaque dossier avec motif, et un superviseur différent confirme les cas délicats (contrôle « 4 yeux » appliqué côté serveur).
- **Preuves infalsifiables** : empreintes cryptographiques **SHA-256**, stockage verrouillé WORM (**MinIO Object Lock**) et journal d'audit chaîné en ajout seul, protégé par un trigger PostgreSQL.
- **Sécurité & contrôle d'accès** : mots de passe **Argon2**, double authentification **2FA TOTP**, JWT, rôles et permissions modifiables.
- **Vie privée & rétention** : durées de conservation réglables et suppression automatique des preuves expirées.

```mermaid
flowchart LR
  V[Vidéo ou caméra] --> W[Worker IA<br/>Python, ONNX CPU]
  W -->|dossier| A[API Django + PostGIS]
  W -->|images, clips| M[(MinIO S3<br/>preuves WORM)]
  A --> P[(PostgreSQL + PostGIS)]
  A --> M
  A --> F[Interface Next.js]
  F --> H{Agent}
  H -->|valide| C[Avis de contravention PDF]
  H -->|rejette| R[Dossier classé]
  H -->|cas délicat| S[Superviseur 4 yeux]
```

### État du projet et limites connues

C'est un **prototype de démonstration open source**, pas un produit en service. Sur les 8 infractions du catalogue, 3 sont détectées aujourd'hui :

| Infraction | Détection par l'IA |
|---|---|
| Absence de casque (moto) | Fonctionne, contrôlée sur 4 courtes vidéos de synthèse |
| Feu rouge (motos, vélos, voitures, bus, camions) | Fonctionne après réglage du feu et de la ligne d'arrêt, essayée seulement sur une vidéo de synthèse |
| Sens interdit (mêmes véhicules) | Fonctionne après réglage de la ligne et du sens autorisé, essayée seulement sur une vidéo de synthèse |
| Ceinture, téléphone | **À venir.** Désactivées : la ceinture a échoué à son contrôle sur caméras jamais vues, les photos de téléphone viennent de trop peu de caméras pour un contrôle fiable |
| Ligne d'arrêt, stationnement interdit, excès de vitesse | **À venir.** Pas encore développées : elles existent seulement dans le catalogue |

Ces essais sont trop peu nombreux pour prédire les résultats sur une vraie route. Voir les limites complètes dans [MODEL_CARDS.md](MODEL_CARDS.md) et les mesures dans [latest.json](data/eval_reports/latest.json).

Toutes les plaques, propriétaires et véhicules sont **fictifs**. Un usage réel exige l'accord des autorités compétentes.

---

## 1. Démarrage rapide (Docker Compose)

Il faut [Docker Desktop](https://www.docker.com/products/docker-desktop/) (démarré), [Git](https://git-scm.com/), une connexion Internet et environ 10 Go libres.

```bash
git clone https://github.com/ckan-cheick/verbalis.git
cd verbalis
cp .env.example .env
docker compose up -d --build
```

Le premier démarrage télécharge aussi les modèles d'IA ONNX (155 Mo, empreintes contrôlées) et le fond de carte du Mali (200 Mo) dans `data/`. Les démarrages suivants ne téléchargent rien : `docker compose up -d` suffit.

Au tout premier démarrage, l'API met une à deux minutes à créer la base : si la connexion à l'application échoue, patientez un peu.

Si la connexion coupe, relancez la même commande : les modèles reprennent là où ils se sont arrêtés. Pour suivre : `docker compose logs -f models map`.

Services accessibles :
| Service | URL | Rôle |
|---|---|---|
| **Interface Agent & Supervision (Next.js)** | http://localhost:3000 | File « À examiner », lecteur image par image, zoom plaque, supervision 4 yeux, audit, évaluation |
| **API & Admin Django (PostGIS)** | http://localhost:8000/admin/ | API unique DRF, swagger `/api/docs/`, santé `/api/health/` |
| **Console MinIO (S3 Object Lock WORM)** | http://localhost:9001 | Preuves immuables (`minioadmin` / `minioadmin_mvp_2026`) |
| **PostgreSQL + PostGIS** | `localhost:5440` | Base `surveillance` (port hôte 5440 pour éviter les conflits locaux) |

---

## 2. Comptes de démonstration (Argon2 + 2FA TOTP)

> Ces identifiants sont publics et ne servent qu'à la démo sur votre ordinateur. Ne mettez jamais cette configuration en ligne : pour un serveur, suivez la section 5.

L'authentification s'effectue en 2 étapes : mot de passe haché **Argon2** puis code **TOTP 6 chiffres**.
En mode démo (`NEXT_PUBLIC_DEMO_MODE=true`), l'écran de connexion affiche une aide TOTP en direct (qui passe tout de même par la **vraie** validation serveur `pyotp`).

| Identifiant | Mot de passe | Rôle | Secret TOTP (Base32) |
|---|---|---|---|
| `agent1` | `AgentMVP!2026` | `AGENT` | `JBSWY3DPEHPK3PXP` |
| `superviseur1` | `SuperMVP!2026` | `SUPERVISOR` | `KRSXG5CTMVRXEZLU` |
| `admin1` | `AdminMVP!2026` | `ADMIN` | `MFRGGZDFMZTWQ2LK` |

---

## 3. Tester le parcours complet

1. Ouvrez **http://localhost:3000** et connectez-vous avec `agent1` + validation 2FA.
2. Deux caméras de démonstration tournent en direct avec des vidéos de synthèse : un feu rouge (`CAM-BKO-04`) et un sens interdit (`CAM-BKO-03`). Leurs dossiers arrivent dans la file **« À examiner »** au bout de quelques minutes, ou d'une vingtaine de minutes pour le feu rouge si l'ordinateur est très chargé. Une vidéo rejouée en boucle ne redonne pas les mêmes dossiers, sauf après un redémarrage du worker. Pour analyser une autre vidéo, ouvrez **Vidéos et analyse → Nouvelle analyse**, puis cliquez sur **Analyser** à côté de « Bamako — Sans casque (jour nominal) », ou envoyez votre propre vidéo. Le dossier apparaît dans la file quand l'analyse est finie.
3. Ouvrez un dossier :
   - Utilisez le lecteur vidéo (**Espace** lecture/pause, **← / →** image par image, vitesse `0.25× / 0.5× / 1×`).
   - Passez la souris sur l'image ou la vidéo : l'endroit pointé s'agrandit, sans cliquer. L'onglet **Plaque** règle aussi le contraste et la luminosité.
   - Cliquez sur **Valider** : si la plaque correspond exactement à un véhicule du registre, l'**avis de contravention** (PDF d'une page, avec les photos) est créé, verrouillé avec les preuves et envoyé par e-mail au propriétaire. S'il manque l'adresse e-mail ou le serveur d'envoi, l'avis reste « À envoyer ». Un dossier soumis à supervision ne donne un avis qu'après la seconde validation.
   - Cliquez sur **Vérifier l'intégrité** pour recalculer en direct les empreintes **SHA-256** et contrôler le verrou **Object Lock WORM** dans MinIO.
   - Vous pouvez aussi rejeter (motif obligatoire) ou escalader vers la **Supervision (4 yeux)**.
4. Connectez-vous ensuite avec `superviseur1` pour tester la **seconde validation** (si le même compte tente la 2e validation, l'API renvoie **HTTP 403**).
5. Retournez dans **Vidéos et analyse** pour revoir la vidéo annotée.
6. Ouvrez **Journal d'audit** et cliquez sur **Vérifier la chaîne SHA-256** pour valider l'immuabilité cryptographique.
7. En `admin1`, ouvrez **Administration → Caméras**, puis **Tracer** sur la ligne de la caméra : **Trouver automatiquement** place le feu et la ligne d'arrêt (onglet **Feu rouge**) ou la ligne et le sens autorisé (onglet **Sens interdit**), **Tester ce réglage** compte les passages sans créer de dossier, puis **Enregistrer**.
8. Ouvrez **Évaluation & Limites** pour consulter les métriques mesurées par condition, les cas d'erreur et les limites.

---

## 4. Tests, évaluation et commandes utiles

```bash
# Exécuter la suite de tests backend (Argon2, 2FA, 4 yeux, trigger PostgreSQL, MinIO WORM, Range 206)
docker compose exec api pytest -v

# Tests du worker (direct, reprise d'une analyse interrompue)
docker compose exec worker python -m unittest discover -s tests -t .

# Entraîner et contrôler la détection ceinture / téléphone (voir MODEL_CARDS.md, § 3)
docker compose run --rm models python scripts/download_models.py --cabin
docker compose exec worker python -m eval.train_cabin /data/datasets/ceinture /data/datasets/occupation

# Relancer le banc d'évaluation réel sur les vidéos de test
docker compose exec worker python -m eval.benchmark

# Tester une vidéo en ligne de commande dans le worker
docker compose exec worker python main.py --video /data/videos/01_bamako_sans_casque_nominal.mp4

# Voir ce que la politique de conservation supprimerait (sans --dry-run : suppression définitive)
docker compose exec api python manage.py purge_expired_evidence --dry-run

# Consulter les logs structurés JSON du worker
docker compose logs -f worker
```

À chaque envoi sur `main` et à chaque pull request, GitHub refait une installation neuve, lance tous les tests et analyse une vraie vidéo ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

---

## 5. Déploiement auto-hébergé en production (HTTPS)

Sur le serveur, avec un nom de domaine qui pointe vers lui (les modèles d'IA et la carte se téléchargent au premier démarrage) :

```bash
# 1. Créer .env.prod, puis remplacer le domaine et chaque valeur REMPLACER_...
cp deploy/.env.prod.example .env.prod

# 2. Construire et démarrer (régions, infractions et rôles sont créés automatiquement)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod up -d --build

# 3. Créer le premier administrateur (le QR code 2FA s'affiche à sa première connexion)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod exec api python manage.py createsuperuser
```

L'API refuse de démarrer si un secret est resté à sa valeur de démonstration. Aucun compte ni donnée fictive n'est créé, et les volumes (`verbalis-prod_*`) sont distincts de ceux de la démo.

Le service `retention` applique chaque jour les durées `RETENTION_DAYS_*` de `.env.prod` et **supprime définitivement** les preuves expirées, y compris celles des dossiers que personne n'a examinés à temps. La fiche du dossier, ses décisions et le journal d'audit restent. La démo ne lance pas ce service.

---

## 6. Architecture technique & licences permissives (ONNX, Django, PostGIS, Next.js)

- **Vision IA & LAPI/ALPR (`backend/worker/`)** : Python, OpenCV, ONNX Runtime CPU — **YOLOX-S** (Apache 2.0), **ByteTrack** (MIT), **ConvNeXt-Tiny HELMET** (CC-BY-4.0 / Apache 2.0), **YOLOv9-T License Plates** (MIT), **RapidOCR / PP-OCRv4** (Apache 2.0). **Aucune dépendance AGPL-3.0** (pas d'Ultralytics, pas de PyTorch). Voir [MODEL_CARDS.md](MODEL_CARDS.md).
- **Backend (`backend/api/`)** : Django 5 + Django REST Framework + GeoDjango (PostGIS), Argon2, 2FA TOTP, JWT, journal d'audit chaîné SHA-256 protégé par trigger PostgreSQL. Django est la **seule API**.
- **Preuves immuables** : MinIO (S3) avec `Object Lock (GOVERNANCE)` et URLs signées courtes supportant `HTTP 206 Range`.
- **Interface (`frontend/`)** : Next.js 15, TypeScript, Tailwind CSS, MapLibre GL + PMTiles, composants Keyframery et shadcn/ui, TanStack Query v5.
- **Page de présentation (`landing/`)** : site séparé bilingue FR/EN, Next.js 16, Three.js et GSAP. Voir [landing/README.md](landing/README.md).
- **Données (`data/`)** : modèles ONNX, vidéos de test (`ground_truth.json`, `cvat_annotations.xml`), registre synthétique `plates_fictives.json`.

## Avis de contravention

- **Infractions** : Administration → Infractions permet d'en ajouter, de les modifier, de les désactiver (l'IA ne les signale plus) et de supprimer celles que vous avez ajoutées. Une infraction ajoutée n'est pas détectée par l'IA.
- **Montant** : Administration → Infractions. Aucun montant n'est fourni : sans valeur officielle, l'avis indique « À fixer ».
- **Adresse du propriétaire** : Administration → Véhicules, champ E-mail.
- **Envoi** : renseigner `EMAIL_HOST` et les variables voisines dans `.env` (voir `.env.example`), puis `docker compose up -d api`.
- **Émetteur et contact** : `CITATION_ISSUER` et `CITATION_CONTACT`.
- L'avis porte la mention « DÉMONSTRATION : données fictives, sans valeur légale » tant que le véhicule vient du registre fictif. Un usage réel exige l'accord des autorités compétentes, le vrai registre et un modèle d'avis validé par elles.
- Le PDF est supprimé avec les preuves du dossier à la fin de `RETENTION_DAYS_VALIDATED`.

---

## Contribuer, sécurité & citation

- **Contribuer** : consultez [CONTRIBUTING.md](CONTRIBUTING.md), ouvrez une [issue](https://github.com/ckan-cheick/verbalis/issues), rejoignez les [Discussions](https://github.com/ckan-cheick/verbalis/discussions) ou proposez une pull request. Ne joignez jamais de vraie plaque, de vrai visage ni de donnée personnelle.
- **Sécurité** : pour signaler une vulnérabilité en privé, voir [SECURITY.md](SECURITY.md).
- **Code de conduite** : [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Citer ce projet** : métadonnées académiques dans [CITATION.cff](CITATION.cff).

## Licence

Code sous licence [MIT](LICENSE), © 2026 Cheicknè Kanouté. Certains fichiers viennent d'autres auteurs et gardent leur licence (composants d'interface, une vidéo sous CC BY-SA 4.0, données géographiques) : voir [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
