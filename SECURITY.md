# Politique de sécurité / Security Policy

## Signaler une vulnérabilité / Reporting a Vulnerability

**Ne publiez pas de faille de sécurité dans une issue publique.**

Veuillez signaler toute vulnérabilité de manière privée via les avis de sécurité GitHub :

- 👉 **[Signaler une vulnérabilité (GitHub Security Advisory)](https://github.com/ckan-cheick/verbalis/security/advisories/new)**

Merci d'inclure, si possible :
- la description du problème et le composant concerné (`backend/api`, `backend/worker`, `frontend`, `deploy`, `landing`) ;
- les étapes pour reproduire la faille ;
- l'impact estimé (contournement d'authentification, altération des preuves/audit, fuite de données, etc.).

Nous accuserons réception dès que possible et travaillerons sur un correctif avant toute publication publique.

---

**Do not report security vulnerabilities through public GitHub issues.**

Please report them privately using GitHub Security Advisories:

- 👉 **[Report a vulnerability privately](https://github.com/ckan-cheick/verbalis/security/advisories/new)**

Please include the affected component, reproduction steps, and estimated impact. We will acknowledge your report and coordinate a fix before public disclosure.

---

## Périmètre critique / Security-Sensitive Areas

- Authentification et contrôle d'accès (Argon2, 2FA TOTP, JWT, RBAC, séparation des rôles « 4 yeux »)
- Intégrité cryptographique du journal d'audit (chaînage SHA-256 et trigger PostgreSQL en ajout seul)
- Verrouillage des preuves (MinIO S3 Object Lock WORM, URLs signées, purge automatique de rétention)
- Configuration de déploiement production (`deploy/docker-compose.prod.yml`, `deploy/Caddyfile`)

## Avertissement sur le mode démonstration / Demo Mode Notice

Les identifiants publiés dans le [`README.md`](README.md) (`agent1`, `superviseur1`, `admin1`, clés MinIO locales) sont **volontairement publics** pour tester la démonstration sur un poste local. Ils ne constituent pas une fuite de secrets : en production (`deploy/.env.prod.example`), l'API refuse de démarrer si un secret conserve sa valeur de démonstration.
