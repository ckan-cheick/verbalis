# Surveillance Routière Intelligente (Mali) — MVP

Plateforme de détection assistée par IA avec **validation humaine obligatoire**.

> **Principe fondamental** : *« L'IA signale, l'agent décide »*. Le système ne prononce aucune sanction automatique. Toutes les plaques, propriétaires et véhicules présents dans ce MVP sont **strictement fictifs et synthétiques**.

---

## 1. Démarrage rapide

Prérequis : Docker Desktop en cours d'exécution.

```bash
cd siraba
docker compose up -d --no-build
```

Services accessibles :
| Service | URL | Rôle |
|---|---|---|
| **Interface Agent & Supervision (Next.js)** | http://localhost:3000 | File « À examiner », lecteur image par image, zoom plaque, supervision 4 yeux, audit, évaluation |
| **API & Admin Django (PostGIS)** | http://localhost:8000/admin/ | API unique DRF, swagger `/api/docs/`, santé `/api/health/` |
| **Console MinIO (S3 Object Lock WORM)** | http://localhost:9001 | Preuves immuables (`minioadmin` / `minioadmin_mvp_2026`) |
| **PostgreSQL + PostGIS** | `localhost:5440` | Base `surveillance` (port hôte 5440 pour éviter les conflits locaux) |

---

## 2. Comptes de démonstration (Argon2 + 2FA TOTP)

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
2. Consultez la **File « À examiner »** : les dossiers créés par le worker ONNX sur les vidéos Bamako préchargées sont prêts à examiner.
3. Ouvrez un dossier :
   - Utilisez le lecteur vidéo (**Espace** lecture/pause, **← / →** image par image, vitesse `0.25× / 0.5× / 1×`).
   - Ouvrez l'onglet **Zoom plaque** (`1×` à `4×`, contraste, luminosité).
   - Cliquez sur **Vérifier l'intégrité** pour recalculer en direct les empreintes **SHA-256** et contrôler le verrou **Object Lock WORM** dans MinIO.
   - Validez, rejetez (motif obligatoire) ou escaladez vers la **Supervision (4 yeux)**.
4. Connectez-vous ensuite avec `superviseur1` pour tester la **seconde validation** (si le même compte tente la 2e validation, l'API renvoie **HTTP 403**).
5. Ouvrez **Vidéos & Analyse IA** pour soumettre une vidéo `.mp4` ou relancer l'une des 5 vidéos de test et visionner la vidéo annotée.
6. Ouvrez **Journal d'audit** et cliquez sur **Vérifier la chaîne SHA-256** pour valider l'immuabilité cryptographique.
7. Ouvrez **Évaluation & Limites** pour consulter les métriques mesurées par condition, les cas d'erreur et les limites.

---

## 4. Commandes utiles

```bash
# Exécuter la suite de tests backend (Argon2, 2FA, 4 yeux, trigger PostgreSQL, MinIO WORM, Range 206)
docker compose exec api pytest -v

# Relancer le banc d'évaluation réel sur les vidéos de test
docker compose exec worker python -m eval.benchmark

# Tester une vidéo en ligne de commande dans le worker
docker compose exec worker python main.py --video /data/videos/01_bamako_sans_casque_nominal.mp4

# Vérifier la politique de conservation (vie privée)
docker compose exec api python manage.py purge_expired_evidence --dry-run

# Consulter les logs structurés JSON du worker
docker compose logs -f worker
```

---

## 5. Déploiement en production (HTTPS)

Sur le serveur, avec un nom de domaine qui pointe vers lui et les modèles ONNX présents dans `data/models/` :

```bash
# 1. Créer .env.prod, puis remplacer le domaine et chaque valeur REMPLACER_...
cp deploy/.env.prod.example .env.prod

# 2. Construire et démarrer (régions, infractions et rôles sont créés automatiquement)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod up -d --build

# 3. Créer le premier administrateur (le QR code 2FA s'affiche à sa première connexion)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod exec api python manage.py createsuperuser
```

L'API refuse de démarrer si un secret est resté à sa valeur de démonstration. Aucun compte ni donnée fictive n'est créé, et les volumes (`siraba-prod_*`) sont distincts de ceux de la démo.

---

## 6. Architecture & licences

- **Vision (`backend/worker/`)** : Python, OpenCV, ONNX Runtime CPU — **YOLOX-S** (Apache 2.0), **ByteTrack** (MIT), **ConvNeXt-Tiny HELMET** (CC-BY-4.0 / Apache 2.0), **YOLOv9-T License Plates** (MIT), **RapidOCR / PP-OCRv4** (Apache 2.0). Aucune dépendance AGPL-3.0 (pas d'Ultralytics, pas de PyTorch). Voir [MODEL_CARDS.md](MODEL_CARDS.md).
- **Backend (`backend/api/`)** : Django 5 + DRF + GeoDjango (PostGIS), Argon2, 2FA TOTP, JWT, journal d'audit chaîné SHA-256 protégé par trigger PostgreSQL. Django est la **seule API**.
- **Preuves** : MinIO (S3) avec `Object Lock (GOVERNANCE)` et URLs signées courtes supportant `HTTP 206 Range`.
- **Interface (`frontend/`)** : Next.js 15, TypeScript, Tailwind CSS, composants type shadcn/ui, TanStack Query v5.
- **Données (`data/`)** : modèles ONNX, vidéos de test (`ground_truth.json`, `cvat_annotations.xml`), registre synthétique `plates_fictives.json`.
