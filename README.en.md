[Français](README.md) · **English**

# Verbalis — Open-Source AI Traffic Violation Detection & ALPR (Mali)

[![Install and Tests](https://github.com/ckan-cheick/verbalis/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ckan-cheick/verbalis/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![No AGPL](https://img.shields.io/badge/AI%20licenses-Apache%202.0%20%2F%20MIT%20(no%20AGPL)-145c42)](MODEL_CARDS.md)
![Python Django 5](https://img.shields.io/badge/Python-Django%205%20%2B%20PostGIS-0C4B33)
![Next.js 15](https://img.shields.io/badge/Next.js-15-black)
![ONNX Runtime CPU](https://img.shields.io/badge/AI-ONNX%20Runtime%20CPU-005CED)
![Docker Compose](https://img.shields.io/badge/Docker-Self--Hosted-2496ED)

Verbalis is an **open-source**, **self-hosted** **AI traffic violation detection** and **Automatic License Plate Recognition (ALPR / ANPR)** road-safety prototype designed for Mali. It analyzes traffic video **entirely on CPU using ONNX Runtime (no GPU, zero AGPL-3.0 / Ultralytics dependencies)**, detects violations (no motorcycle helmet, red-light running, wrong-way driving), reads license plates, and builds tamper-evident case files. **A human officer always decides** (*human-in-the-loop*): no fine is ever issued automatically.

**Live interactive overview: [verbalis-system.vercel.app/en](https://verbalis-system.vercel.app/en)** ([Version française](https://verbalis-system.vercel.app))

![Verbalis case file: AI detection, ALPR license plate reading, evidence viewer, and human officer decision](docs/images/dossier.png)

| Officer Review Queue | Camera Map (Mali / PostGIS) |
|---|---|
| ![Queue of flagged traffic violation case files](docs/images/dossiers.png) | ![Interactive PostGIS map of monitored cameras across Mali](docs/images/carte.png) |

### Key Features

- **CPU-only computer vision, no GPU and no AGPL-3.0**: YOLOX-S object detection, ByteTrack multi-object tracking, ConvNeXt-Tiny motorcycle helmet classifier, YOLOv9-T license plate localization, and RapidOCR (PP-OCRv4) plate OCR — all running on **ONNX Runtime CPU** with permissive licenses only (no Ultralytics, no PyTorch).
- **Mandatory human-in-the-loop review**: an officer validates or rejects every case file with a mandatory reason; borderline cases are escalated to a second distinct supervisor (**four-eyes supervision**, enforced server-side).
- **Tamper-evident forensic evidence**: **SHA-256** hashes on media, **MinIO S3 Object Lock (WORM)** immutable storage, and an append-only **SHA-256 hash-chained audit log** protected by a PostgreSQL trigger.
- **Security & access control**: **Argon2** password hashing, **TOTP 2FA**, JWT sessions, and editable RBAC roles and permissions.
- **Privacy & data retention**: configurable retention windows and automated daily purging of expired media.

```mermaid
flowchart LR
  V[Video or Camera] --> W[AI Worker<br/>Python, ONNX CPU]
  W -->|case file| A[Django API + PostGIS]
  W -->|images, clips| M[(MinIO S3<br/>WORM evidence)]
  A --> P[(PostgreSQL + PostGIS)]
  A --> M
  A --> F[Next.js Web UI]
  F --> H{Officer}
  H -->|validate| C[PDF Citation Notice]
  H -->|reject| R[Case Closed]
  H -->|borderline| S[Supervisor Four-Eyes]
```

### Project Status & Known Limitations

Verbalis is an **open-source demonstration prototype**, not a deployed enforcement system. Out of 8 violation types in the catalog, 3 are currently active:

| Violation Type | AI Detection Status |
|---|---|
| No motorcycle helmet | Working; evaluated on 4 short synthetic test videos |
| Red-light running (motorcycles, bicycles, cars, buses, trucks) | Working after traffic-light and stop-line calibration; tested on 1 synthetic video only |
| Wrong-way driving (same vehicle classes) | Working after line and allowed-direction calibration; tested on 1 synthetic video only |
| Seatbelt, phone while driving | **Planned / Disabled.** Seatbelt failed unseen-camera evaluation; phone datasets had too few camera sources for reliable validation |
| Stop-line encroachment, illegal parking, speeding | **Planned.** Catalog entries only (speeding cannot be legally inferred from a single uncalibrated camera) |

These tests are far too small to predict real-road accuracy. Read full model details, failure modes, and unseen-camera test results in [MODEL_CARDS.md](MODEL_CARDS.md) and [latest.json](data/eval_reports/latest.json).

All license plates, owners, and vehicles are **fictional**. Real-world use requires authorization from the competent authorities.

---

## 1. Quick Start (Self-Hosted Docker Compose)

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running), [Git](https://git-scm.com/), an Internet connection, and ~10 GB of free disk space.

```bash
git clone https://github.com/ckan-cheick/verbalis.git
cd verbalis
cp .env.example .env
docker compose up -d --build
```

The first startup downloads the ONNX AI models (155 MB, SHA-256 verified) and the Mali vector basemap (200 MB) into `data/`. Subsequent starts download nothing: `docker compose up -d` is enough.

On first boot, the Django API takes 1–2 minutes to initialize the database. If the connection drops during downloads, re-run the same command to resume; monitor progress with `docker compose logs -f models map`.

Available services:

| Service | URL | Purpose |
|---|---|---|
| **Officer & Supervisor UI (Next.js)** | http://localhost:3000 | Review queue, frame-by-frame player, plate magnifier, four-eyes supervision, audit log, evaluation metrics |
| **Django API & Admin (PostGIS)** | http://localhost:8000/admin/ | Single DRF API, OpenAPI docs `/api/docs/`, health check `/api/health/` |
| **MinIO Console (S3 Object Lock WORM)** | http://localhost:9001 | Immutable evidence storage (`minioadmin` / `minioadmin_mvp_2026`) |
| **PostgreSQL + PostGIS** | `localhost:5440` | `surveillance` database (host port 5440 avoids local PostgreSQL conflicts) |

---

## 2. Demo Accounts (Argon2 + TOTP 2FA)

> These credentials are intentionally public for local demo use only. Never expose this configuration online — follow Section 5 for production.

Authentication uses 2 steps: **Argon2** hashed password + **6-digit TOTP** code. In demo mode (`NEXT_PUBLIC_DEMO_MODE=true`), the login screen displays a live TOTP helper that still goes through real server-side `pyotp` validation.

| Username | Password | Role | TOTP Secret (Base32) |
|---|---|---|---|
| `agent1` | `AgentMVP!2026` | `AGENT` | `JBSWY3DPEHPK3PXP` |
| `superviseur1` | `SuperMVP!2026` | `SUPERVISOR` | `KRSXG5CTMVRXEZLU` |
| `admin1` | `AdminMVP!2026` | `ADMIN` | `MFRGGZDFMZTWQ2LK` |

---

## 3. End-to-End Walkthrough

1. Open **http://localhost:3000** and sign in as `agent1` with 2FA.
2. Two synthetic demo cameras stream automatically: red-light (`CAM-BKO-04`) and wrong-way (`CAM-BKO-03`). You can also launch an on-demand analysis on the bundled Bamako helmet video or upload your own synthetic clip.
3. Open a case file:
   - Step frame-by-frame (**Space**, **← / →**, `0.25× / 0.5× / 1×`).
   - Hover the snapshot or video to magnify; use the **Plaque** tab to adjust contrast/brightness or fix an OCR error.
   - Click **Validate** to generate a single-page PDF citation notice (locked alongside the evidence) when the plate matches a registry vehicle, or **Reject** (reason required), or escalate to **Four-Eyes Supervision**.
   - Click **Verify integrity** to recompute **SHA-256** hashes live and verify the **MinIO Object Lock WORM** lock.
4. Sign in as `superviseur1` to confirm an escalated case (attempting self-confirmation with the same account returns **HTTP 403**).
5. Open the **Audit Log** and run **Verify SHA-256 chain** to validate cryptographic immutability.
6. Sign in as `admin1` to calibrate camera traffic lights, stop lines, and one-way direction lines (auto-detect + dry-run test + save).
7. Open **Evaluation & Limits** to inspect benchmark metrics, error cases, and model limitations.

---

## 4. Testing, Evaluation & Useful Commands

```bash
# Run Django backend test suite (Argon2, 2FA, four-eyes, PostgreSQL trigger, MinIO WORM, HTTP Range 206)
docker compose exec api pytest -v

# Run AI worker unit tests (live loop, interrupted job resume)
docker compose exec worker python -m unittest discover -s tests -t .

# Train & evaluate seatbelt/phone cabin classifier on unseen cameras (see MODEL_CARDS.md § 3)
docker compose run --rm models python scripts/download_models.py --cabin
docker compose exec worker python -m eval.train_cabin /data/datasets/ceinture /data/datasets/occupation

# Re-run the benchmark suite on test videos
docker compose exec worker python -m eval.benchmark

# Run CLI video analysis directly in the worker
docker compose exec worker python main.py --video /data/videos/01_bamako_sans_casque_nominal.mp4

# Preview expired evidence cleanup (omit --dry-run to permanently purge)
docker compose exec api python manage.py purge_expired_evidence --dry-run

# Stream structured JSON logs from the worker
docker compose logs -f worker
```

Every push to `main` and every pull request runs a clean-room installation, the full backend/worker test suites, and a real video inference pass in GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

---

## 5. Self-Hosted Production Deployment (HTTPS)

On a Linux server with a domain pointing to it (models and map download automatically on first start):

```bash
# 1. Create .env.prod and replace the domain and every placeholder secret
cp deploy/.env.prod.example .env.prod

# 2. Build and start (regions, violation catalog, and roles are seeded automatically)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod up -d --build

# 3. Create the initial administrator (2FA QR code is displayed at first sign-in)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml --env-file .env.prod exec api python manage.py createsuperuser
```

The API refuses to boot if any secret remains set to its demo value. No demo accounts or synthetic data are created, volumes (`verbalis-prod_*`) are isolated, and a daily `retention` service purges expired evidence media while preserving case records and the audit log.

---

## 6. Architecture & Permissive Licenses (Zero AGPL-3.0)

- **Computer Vision & ALPR (`backend/worker/`)**: Python, OpenCV, ONNX Runtime CPU — **YOLOX-S** (Apache 2.0), **ByteTrack** (MIT), **ConvNeXt-Tiny HELMET** (CC-BY-4.0 / Apache 2.0), **YOLOv9-T License Plates** (MIT), **RapidOCR / PP-OCRv4** (Apache 2.0). **Zero AGPL-3.0 dependencies** (no Ultralytics, no PyTorch). See [MODEL_CARDS.md](MODEL_CARDS.md).
- **Backend (`backend/api/`)**: Django 5 + DRF + GeoDjango (PostGIS), Argon2, TOTP 2FA, JWT, append-only SHA-256 hash-chained audit log enforced by a PostgreSQL trigger. Django is the **single API**.
- **Immutable Evidence Storage**: MinIO (S3) with `Object Lock (GOVERNANCE)` and short-lived presigned URLs supporting `HTTP 206 Range`.
- **Web Interface (`frontend/`)**: Next.js 15, TypeScript, Tailwind CSS, MapLibre GL + PMTiles, Keyframery & shadcn/ui, TanStack Query v5.
- **Interactive Landing Page (`landing/`)**: standalone bilingual FR/EN showcase built with Next.js 16, Three.js, and GSAP. See [landing/README.md](landing/README.md).
- **Data (`data/`)**: ONNX models, test videos (`ground_truth.json`, `cvat_annotations.xml`), synthetic registry `plates_fictives.json`.

---

## Contributing, Security & Citation

- **Contributing**: see [CONTRIBUTING.md](CONTRIBUTING.md), open an [issue](https://github.com/ckan-cheick/verbalis/issues), join [GitHub Discussions](https://github.com/ckan-cheick/verbalis/discussions), or submit a pull request. Never upload real license plates, faces, or personal data.
- **Security**: report vulnerabilities privately via [SECURITY.md](SECURITY.md).
- **Code of Conduct**: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Citation**: academic citation metadata is available in [CITATION.cff](CITATION.cff).

## License

Code is licensed under the [MIT License](LICENSE), © 2026 Cheicknè Kanouté. Third-party components, geographic data, and sample media retain their respective licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
