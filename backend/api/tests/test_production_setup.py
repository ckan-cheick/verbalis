import os
import subprocess
import sys

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command

from accounts.rbac import ALL_PERMISSION_CODES
from cameras.models import Camera, InfractionType, Region, Site
from registry.models import SyntheticVehicle

User = get_user_model()

PROD_SECRETS = {
    "DJANGO_DEBUG": "False",
    "DJANGO_SECRET_KEY": "k" * 64,
    "POSTGRES_PASSWORD": "pg-strong-password",
    "MINIO_ROOT_USER": "verbalis-storage",
    "MINIO_ROOT_PASSWORD": "minio-strong-password",
    "WORKER_API_TOKEN": "worker-strong-token",
}


@pytest.mark.django_db
def test_init_reference_creates_reference_data_without_demo_content():
    call_command("init_reference")

    assert Region.objects.count() == 20
    assert InfractionType.objects.count() == 8
    assert not User.objects.exists()
    assert not Site.objects.exists()
    assert not Camera.objects.exists()
    assert not SyntheticVehicle.objects.exists()


@pytest.mark.django_db
def test_init_mvp_creates_no_demo_account_outside_demo_mode(settings):
    settings.DEMO_MODE = False
    call_command("init_mvp")

    assert InfractionType.objects.count() == 8
    assert not User.objects.exists()


@pytest.mark.django_db
def test_createsuperuser_opens_a_full_administrator():
    call_command("init_reference")
    user = User.objects.create_superuser("chef", "chef@example.com", "Un-Mot-De-Passe-1")

    assert user.role == "ADMIN"
    assert user.role_ref.code == "ADMIN"
    assert set(user.get_permission_codes()) == set(ALL_PERMISSION_CODES)
    assert not user.totp_confirmed


def _load_settings(**env):
    return subprocess.run(
        [sys.executable, "-c", "import config.settings"],
        cwd=settings.BASE_DIR,
        env={**{k: v for k, v in os.environ.items() if k != "PYTEST_CURRENT_TEST"}, **PROD_SECRETS, **env},
        capture_output=True,
        text=True,
    )


@pytest.mark.parametrize(
    "name, value",
    [
        ("DJANGO_SECRET_KEY", "mvp-dev-secret-key-change-me-in-production-mali-2026"),
        ("POSTGRES_PASSWORD", "surveillance_mvp_pg_2026"),
        ("MINIO_ROOT_USER", "minioadmin"),
        ("MINIO_ROOT_PASSWORD", "REMPLACER_MOT_DE_PASSE_MINIO_FORT"),
        ("WORKER_API_TOKEN", ""),
    ],
)
def test_production_refuses_demo_or_unfilled_secrets(name, value):
    result = _load_settings(**{name: value})
    assert result.returncode != 0
    assert "ImproperlyConfigured" in result.stderr and name in result.stderr


def test_production_starts_with_real_secrets():
    result = _load_settings()
    assert result.returncode == 0, result.stderr
