# Surveillance Routière Intelligente (Mali) — MVP

Plateforme de détection assistée par IA avec **validation humaine obligatoire**.

> **Principe fondamental** : *« L'IA signale, l'agent décide »*. Le système ne prononce aucune sanction automatique. Toutes les plaques, propriétaires et véhicules présents dans ce MVP sont **strictement fictifs et synthétiques**.

---

## 1. Démarrage rapide

Il faut [Docker Desktop](https://www.docker.com/products/docker-desktop/) (démarré), [Git](https://git-scm.com/), une connexion Internet et environ 10 Go libres.

```bash
git clone https://github.com/Cheickne-Kanoute/siraba-surveillance.git
cd siraba-surveillance
cp .env.example .env
docker compose up -d --build
```

Le premier démarrage télécharge aussi les modèles d'IA (155 Mo, empreintes contrôlées) et le fond de carte du Mali (200 Mo) dans `data/`. Les démarrages suivants ne téléchargent rien : `docker compose up -d` suffit.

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
2. Après une installation neuve, la file **« À examiner »** est vide. Ouvrez **Vidéos et analyse → Nouvelle analyse**, puis cliquez sur **Analyser** à côté de « Bamako — Sans casque (jour nominal) », ou envoyez votre propre vidéo. Le dossier apparaît dans la file quand l'analyse est finie.
3. Ouvrez un dossier :
   - Utilisez le lecteur vidéo (**Espace** lecture/pause, **← / →** image par image, vitesse `0.25× / 0.5× / 1×`).
   - Passez la souris sur l'image ou la vidéo : l'endroit pointé s'agrandit, sans cliquer. L'onglet **Plaque** règle aussi le contraste et la luminosité.
   - Cliquez sur **Valider** : si la plaque correspond exactement à un véhicule du registre, l'**avis de contravention** (PDF d'une page, avec les photos) est créé, verrouillé avec les preuves et envoyé par e-mail au propriétaire. S'il manque l'adresse e-mail ou le serveur d'envoi, l'avis reste « À envoyer ». Un dossier soumis à supervision ne donne un avis qu'après la seconde validation.
   - Cliquez sur **Vérifier l'intégrité** pour recalculer en direct les empreintes **SHA-256** et contrôler le verrou **Object Lock WORM** dans MinIO.
   - Vous pouvez aussi rejeter (motif obligatoire) ou escaladez vers la **Supervision (4 yeux)**.
4. Connectez-vous ensuite avec `superviseur1` pour tester la **seconde validation** (si le même compte tente la 2e validation, l'API renvoie **HTTP 403**).
5. Retournez dans **Vidéos et analyse** pour revoir la vidéo annotée.
6. Ouvrez **Journal d'audit** et cliquez sur **Vérifier la chaîne SHA-256** pour valider l'immuabilité cryptographique.
7. En `admin1`, ouvrez **Administration → Caméras**, puis **Tracer** sur la ligne de la caméra : **Trouver automatiquement** place le feu et la ligne d'arrêt, **Tester ce réglage** compte les passages sans créer de dossier, puis **Enregistrer**.
8. Ouvrez **Évaluation & Limites** pour consulter les métriques mesurées par condition, les cas d'erreur et les limites.

---

## 4. Commandes utiles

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

Des tests automatiques sont prêts pour GitHub (`.github/workflows/ci.yml`) : installation neuve, tous les tests et analyse d'une vraie vidéo. Ils sont désactivés pour l'instant ; pour les activer : `gh workflow enable ci.yml`.

---

## 5. Déploiement en production (HTTPS)

Sur le serveur, avec un nom de domaine qui pointe vers lui (les modèles d'IA et la carte se téléchargent au premier démarrage) :

```bash
# 1. Créer .env.prod, puis remplacer le domaine et chaque valeur REMPLACER_...
cp deploy/.env.prod.example .env.prod

# 2. Construire et démarrer (régions, infractions et rôles sont créés automatiquement)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod up -d --build

# 3. Créer le premier administrateur (le QR code 2FA s'affiche à sa première connexion)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod exec api python manage.py createsuperuser
```

L'API refuse de démarrer si un secret est resté à sa valeur de démonstration. Aucun compte ni donnée fictive n'est créé, et les volumes (`siraba-prod_*`) sont distincts de ceux de la démo.

Le service `retention` applique chaque jour les durées `RETENTION_DAYS_*` de `.env.prod` et **supprime définitivement** les preuves expirées, y compris celles des dossiers que personne n'a examinés à temps. La fiche du dossier, ses décisions et le journal d'audit restent. La démo ne lance pas ce service.

---

## 6. Architecture & licences

- **Vision (`backend/worker/`)** : Python, OpenCV, ONNX Runtime CPU — **YOLOX-S** (Apache 2.0), **ByteTrack** (MIT), **ConvNeXt-Tiny HELMET** (CC-BY-4.0 / Apache 2.0), **YOLOv9-T License Plates** (MIT), **RapidOCR / PP-OCRv4** (Apache 2.0). Aucune dépendance AGPL-3.0 (pas d'Ultralytics, pas de PyTorch). Voir [MODEL_CARDS.md](MODEL_CARDS.md).
- **Backend (`backend/api/`)** : Django 5 + DRF + GeoDjango (PostGIS), Argon2, 2FA TOTP, JWT, journal d'audit chaîné SHA-256 protégé par trigger PostgreSQL. Django est la **seule API**.
- **Preuves** : MinIO (S3) avec `Object Lock (GOVERNANCE)` et URLs signées courtes supportant `HTTP 206 Range`.
- **Interface (`frontend/`)** : Next.js 15, TypeScript, Tailwind CSS, composants type shadcn/ui, TanStack Query v5.
- **Données (`data/`)** : modèles ONNX, vidéos de test (`ground_truth.json`, `cvat_annotations.xml`), registre synthétique `plates_fictives.json`.

## Avis de contravention

- **Infractions** : Administration → Infractions permet d'en ajouter, de les modifier, de les désactiver (l'IA ne les signale plus) et de supprimer celles que vous avez ajoutées. Une infraction ajoutée n'est pas détectée par l'IA.
- **Montant** : Administration → Infractions. Aucun montant n'est fourni : sans valeur officielle, l'avis indique « À fixer ».
- **Adresse du propriétaire** : Administration → Véhicules, champ E-mail.
- **Envoi** : renseigner `EMAIL_HOST` et les variables voisines dans `.env` (voir `.env.example`), puis `docker compose up -d api`.
- **Émetteur et contact** : `CITATION_ISSUER` et `CITATION_CONTACT`.
- L'avis porte la mention « DÉMONSTRATION : données fictives, sans valeur légale » tant que le véhicule vient du registre fictif. Un usage réel exige l'accord des autorités compétentes, le vrai registre et un modèle d'avis validé par elles.
- Le PDF est supprimé avec les preuves du dossier à la fin de `RETENTION_DAYS_VALIDATED`.
