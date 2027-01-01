# Contribuer à Verbalis / Contributing to Verbalis

Merci de votre intérêt pour Verbalis. Les signalements de bugs, améliorations de code, traductions, tests et idées sont les bienvenus.

Thank you for your interest in Verbalis. Bug reports, code improvements, translations, tests, and ideas are welcome.

---

## Règles essentielles / Core Rules

1. **Aucune donnée personnelle / No personal data** : ne joignez jamais de vraie plaque d'immatriculation, de vrai visage, de vidéo réelle non anonymisée ni d'information personnelle dans une issue, une pull request ou un commit.
2. **Licences permissives uniquement / Permissive licenses only** : Verbalis est sous licence **MIT** et n'inclut **aucune dépendance AGPL-3.0** (pas d'Ultralytics, pas de dépendances copyleft incompatibles). Tout modèle ou bibliothèque ajouté doit être compatible (MIT, Apache 2.0, BSD, CC-BY-4.0) et documenté dans [`MODEL_CARDS.md`](MODEL_CARDS.md) et [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
3. **Validation humaine obligatoire / Human-in-the-loop always** : aucune fonctionnalité ne doit permettre l'émission automatique d'une sanction sans décision humaine tracée.
4. **Honnêteté sur les métriques / Honest evaluation** : toute nouvelle détection IA doit être évaluée sur des caméras ou scènes jamais vues et documenter ses limites réelles dans [`MODEL_CARDS.md`](MODEL_CARDS.md).

---

## Comment contribuer / How to Contribute

### Signaler un bug ou proposer une idée / Report a Bug or Suggest a Feature

- Ouvrez une [issue](https://github.com/ckan-cheick/verbalis/issues) en utilisant les modèles fournis.
- Pour les questions générales ou discussions d'architecture, utilisez [GitHub Discussions](https://github.com/ckan-cheick/verbalis/discussions).

### Proposer du code / Submit a Pull Request

1. Forkez le dépôt et créez une branche dédiée :
   ```bash
   git checkout -b fix/ma-correction
   ```
2. Démarrez la pile locale :
   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```
3. Faites vos modifications en restant fidèle au style existant (code clair, sans sur-ingénierie).
4. Lancez les vérifications avant d'ouvrir la PR :
   ```bash
   # Tests backend Django (Argon2, 2FA, 4 yeux, trigger PostgreSQL, MinIO WORM, Range 206)
   docker compose exec api pytest -v

   # Tests du worker IA
   docker compose exec worker python -m unittest discover -s tests -t .

   # Vérifier que la page de présentation compile sans erreur (si modifiée)
   cd landing && npm run lint && npm run build
   ```
5. Ouvrez une Pull Request vers `main` en décrivant clairement le problème résolu, les tests exécutés et l'impact éventuel sur la documentation.

---

## Pistes de contribution utiles / Helpful Areas to Contribute

- **Amélioration de la vision sur CPU (ONNX)** : précision OCR sur plaques maliennes, robustesse nuit/poussière d'Harmattan, suivi multi-objets.
- **Évaluation & jeux de données synthétiques / ouverts** : nouvelles scènes de test libres de droits pour valider `RED_LIGHT`, `WRONG_WAY`, `NO_SEATBELT` ou `PHONE_DRIVING` sur des caméras variées.
- **Interface & accessibilité** : améliorations UX de l'application (`frontend/`) et du site de présentation (`landing/`).
- **Documentation & internationalisation** : guides de déploiement, traductions, fiches modèles.

---

## Code de conduite / Code of Conduct

Toute participation au projet implique le respect du [Code de conduite](CODE_OF_CONDUCT.md).
