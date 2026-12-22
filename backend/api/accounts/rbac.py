from __future__ import annotations

import re
import unicodedata
from typing import Iterable

PERMISSION_CATALOG: list[dict[str, str]] = [
    # Dossiers
    {
        "code": "dossiers:view",
        "name": "Consulter les dossiers",
        "category": "Dossiers",
        "description": "Voir la file des signalements, les preuves et les fiches dossiers.",
    },
    {
        "code": "dossiers:decide",
        "name": "Examiner et décider",
        "category": "Dossiers",
        "description": "Valider, rejeter ou escalader un dossier au premier examen et corriger la plaque.",
    },
    {
        "code": "dossiers:supervise",
        "name": "Superviser (4 yeux)",
        "category": "Dossiers",
        "description": "Effectuer la seconde validation sur les dossiers en attente de supervision.",
    },
    {
        "code": "dossiers:verify_integrity",
        "name": "Vérifier l'intégrité WORM",
        "category": "Dossiers",
        "description": "Lancer la vérification SHA-256 et Object Lock des fichiers de preuve.",
    },
    # Vidéos & Direct
    {
        "code": "videos:submit",
        "name": "Analyser des vidéos",
        "category": "Vidéos et direct",
        "description": "Soumettre des vidéos à l'analyse IA et suivre les tâches de traitement.",
    },
    {
        "code": "cameras:stream",
        "name": "Piloter les flux en direct",
        "category": "Vidéos et direct",
        "description": "Démarrer, arrêter ou modifier l'URL de flux direct d'une caméra.",
    },
    # Territoire & Caméras
    {
        "code": "cameras:view",
        "name": "Consulter caméras et territoire",
        "category": "Territoire et caméras",
        "description": "Accéder à la carte, aux sites, aux caméras et au mur vidéo en lecture seule.",
    },
    {
        "code": "cameras:manage",
        "name": "Gérer les caméras et zones ROI",
        "category": "Territoire et caméras",
        "description": "Créer, modifier, activer/désactiver, supprimer des caméras et tracer les zones ROI.",
    },
    {
        "code": "sites:manage",
        "name": "Gérer les sites de contrôle",
        "category": "Territoire et caméras",
        "description": "Créer, modifier et supprimer les sites géographiques de contrôle.",
    },
    {
        "code": "infractions:manage",
        "name": "Configurer le catalogue d'infractions",
        "category": "Territoire et caméras",
        "description": "Modifier les libellés, statuts et seuils de supervision des infractions.",
    },
    # Registre véhicules
    {
        "code": "vehicles:view",
        "name": "Consulter le registre fictif",
        "category": "Registre véhicules",
        "description": "Lire les véhicules fictifs, leurs propriétaires et l'état de leurs documents.",
    },
    {
        "code": "vehicles:manage",
        "name": "Gérer les véhicules fictifs",
        "category": "Registre véhicules",
        "description": "Ajouter, modifier et supprimer des véhicules du registre fictif.",
    },
    {
        "code": "vehicle_docs:manage",
        "name": "Gérer les documents véhicules",
        "category": "Registre véhicules",
        "description": "Ajouter, modifier et supprimer assurance, visite technique, vignette et carte grise.",
    },
    # Audit & Statistiques
    {
        "code": "audit:view",
        "name": "Consulter le journal d'audit",
        "category": "Audit et statistiques",
        "description": "Consulter les traces chaînées SHA-256 et vérifier l'intégrité de la chaîne.",
    },
    {
        "code": "evaluation:view",
        "name": "Consulter l'évaluation IA",
        "category": "Audit et statistiques",
        "description": "Voir les campagnes d'évaluation, métriques par condition et limites connues.",
    },
    {
        "code": "stats:overview",
        "name": "Voir la vue d'ensemble admin",
        "category": "Audit et statistiques",
        "description": "Accéder aux tableaux de bord globaux d'activité et d'administration.",
    },
    # Administration
    {
        "code": "users:manage",
        "name": "Gérer les utilisateurs",
        "category": "Administration",
        "description": "Créer, modifier, désactiver des comptes, réinitialiser mots de passe et 2FA.",
    },
    {
        "code": "roles:manage",
        "name": "Gérer les rôles et permissions",
        "category": "Administration",
        "description": "Créer, modifier et supprimer des rôles personnalisés et leurs permissions.",
    },
]

ALL_PERMISSION_CODES: list[str] = [p["code"] for p in PERMISSION_CATALOG]

AGENT_PERMISSIONS: list[str] = [
    "dossiers:view",
    "dossiers:decide",
    "dossiers:verify_integrity",
    "videos:submit",
    "cameras:view",
    "vehicles:view",
    "audit:view",
    "evaluation:view",
]

SUPERVISOR_PERMISSIONS: list[str] = AGENT_PERMISSIONS + ["dossiers:supervise"]

DEFAULT_ROLES: list[dict] = [
    {
        "code": "AGENT",
        "name": "Agent vérificateur",
        "description": "Examen initial des signalements IA, soumission vidéo et consultation du registre.",
        "is_system": True,
        "permissions": AGENT_PERMISSIONS,
    },
    {
        "code": "SUPERVISOR",
        "name": "Superviseur",
        "description": "Droits agent et seconde validation humaine selon le principe des 4 yeux.",
        "is_system": True,
        "permissions": SUPERVISOR_PERMISSIONS,
    },
    {
        "code": "ADMIN",
        "name": "Administrateur",
        "description": "Accès complet à l'administration, aux comptes, aux rôles et à la configuration.",
        "is_system": True,
        "permissions": ALL_PERMISSION_CODES,
    },
]

DEFAULT_ROLE_MAP: dict[str, dict] = {r["code"]: r for r in DEFAULT_ROLES}
ADMIN_LOCKED_PERMISSIONS: set[str] = {"roles:manage", "users:manage"}


def normalize_role_code(raw: str) -> str:
    """Convert arbitrary French label or code into uppercase ASCII SNAKE_CASE (max 40 chars)."""
    text = unicodedata.normalize("NFKD", (raw or "").strip())
    ascii_text = text.encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", ascii_text).strip("_").upper()
    return cleaned[:40]


def ensure_rbac_catalog() -> dict[str, int]:
    """
    Idempotently seed Permission rows, missing system Role rows, and User.role_ref links.
    Never overwrites manual permission changes an admin already saved on an existing Role.
    """
    from accounts.models import Permission, Role, User

    perm_map: dict[str, Permission] = {}
    created_perms = 0
    for item in PERMISSION_CATALOG:
        perm, created = Permission.objects.update_or_create(
            code=item["code"],
            defaults={
                "name": item["name"],
                "category": item["category"],
                "description": item["description"],
            },
        )
        perm_map[perm.code] = perm
        if created:
            created_perms += 1

    created_roles = 0
    role_map: dict[str, Role] = {}
    for role_def in DEFAULT_ROLES:
        role, created = Role.objects.get_or_create(
            code=role_def["code"],
            defaults={
                "name": role_def["name"],
                "description": role_def["description"],
                "is_system": role_def["is_system"],
            },
        )
        if created:
            role.permissions.set([perm_map[c] for c in role_def["permissions"] if c in perm_map])
            created_roles += 1
        role_map[role.code] = role

    # Link any user missing role_ref or whose role_ref code diverges from role string
    linked_users = 0
    for user in User.objects.select_related("role_ref").all():
        target = role_map.get(user.role)
        if target is None:
            target = Role.objects.filter(code=user.role).first()
        if target is not None and user.role_ref_id != target.id:
            user.role_ref = target
            user.save(update_fields=["role_ref"])
            linked_users += 1

    return {
        "permissions_total": len(perm_map),
        "permissions_created": created_perms,
        "roles_created": created_roles,
        "users_linked": linked_users,
    }


def invalidate_user_perm_cache(user) -> None:
    if hasattr(user, "_rbac_perm_cache"):
        delattr(user, "_rbac_perm_cache")


def get_user_permissions(user) -> set[str]:
    """Return effective permission codes for a user, cached on the instance per request."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    cached = getattr(user, "_rbac_perm_cache", None)
    if cached is not None:
        return cached

    from accounts.models import Role

    perms: set[str] | None = None
    role_ref = getattr(user, "role_ref", None)
    if role_ref is not None and role_ref.code == user.role:
        perms = set(role_ref.permissions.values_list("code", flat=True))
    else:
        role_obj = Role.objects.prefetch_related("permissions").filter(code=user.role).first()
        if role_obj is not None:
            perms = {p.code for p in role_obj.permissions.all()}
        elif user.role in DEFAULT_ROLE_MAP:
            perms = set(DEFAULT_ROLE_MAP[user.role]["permissions"])
        else:
            perms = set()

    user._rbac_perm_cache = perms
    return perms


def user_has_permission(user, code: str) -> bool:
    return code in get_user_permissions(user)


def user_has_any_permission(user, codes: Iterable[str]) -> bool:
    perms = get_user_permissions(user)
    return any(code in perms for code in codes)
