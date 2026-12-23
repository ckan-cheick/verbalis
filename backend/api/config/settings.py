import os
import sys
from datetime import timedelta
from pathlib import Path
from corsheaders.defaults import default_headers
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get(
    "DJANGO_SECRET_KEY",
    "mvp-dev-secret-key-change-me-in-production-mali-2026",
)
DEBUG = os.environ.get("DJANGO_DEBUG", "True").lower() in ("1", "true", "yes")
TESTING = (
    "pytest" in sys.modules
    or "test" in sys.argv
    or os.environ.get("PYTEST_CURRENT_TEST") is not None
)
ALLOWED_HOSTS = [
    h.strip()
    for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,api,*").split(",")
    if h.strip()
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.gis",
    "django.contrib.postgres",
    "rest_framework",
    "corsheaders",
    "drf_spectacular",
    "accounts",
    "cameras",
    "registry",
    "audit",
    "dossiers",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.contrib.gis.db.backends.postgis",
        "NAME": os.environ.get("POSTGRES_DB", "surveillance"),
        "USER": os.environ.get("POSTGRES_USER", "surveillance"),
        "PASSWORD": os.environ.get("POSTGRES_PASSWORD", "surveillance_mvp_pg_2026"),
        "HOST": os.environ.get("POSTGRES_HOST", "postgres"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
    }
}

AUTH_USER_MODEL = "accounts.User"

# Security: Argon2 password hashing first per cahier des charges
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
]

LANGUAGE_CODE = "fr-fr"
TIME_ZONE = "Africa/Bamako"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

CORS_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "CORS_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if o.strip()
]
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = [*default_headers, "range", "if-match", "if-none-match"]
CORS_EXPOSE_HEADERS = ["Content-Range", "Content-Length", "Accept-Ranges", "ETag"]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "accounts.authentication.SessionAwareJWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
        "accounts.permissions.IsMFAVerified",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": os.environ.get("THROTTLE_ANON", "120/min"),
        "user": os.environ.get("THROTTLE_USER", "600/min"),
        "login": os.environ.get("THROTTLE_LOGIN", "15/min"),
        "verify_2fa": os.environ.get("THROTTLE_VERIFY_2FA", "15/min"),
    },
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
}

# Account lockout & security headers
LOGIN_MAX_FAILED_ATTEMPTS = int(os.environ.get("LOGIN_MAX_FAILED_ATTEMPTS", "5"))
LOGIN_LOCKOUT_MINUTES = int(os.environ.get("LOGIN_LOCKOUT_MINUTES", "15"))
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
REFERRER_POLICY = "strict-origin-when-cross-origin"
if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=8),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=2),
    "AUTH_HEADER_TYPES": ("Bearer",),
    "SIGNING_KEY": SECRET_KEY,
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Surveillance Routière Intelligente (Mali) — API MVP",
    "DESCRIPTION": "L'IA signale, l'agent décide. API unique Django + PostGIS + MinIO WORM + Audit chaîné.",
    "VERSION": "1.0.0-mvp",
}

# MinIO (S3-compatible Object Lock WORM storage)
MINIO_ENDPOINT = os.environ.get("MINIO_ENDPOINT", "http://minio:9000")
MINIO_PUBLIC_ENDPOINT = os.environ.get("MINIO_PUBLIC_ENDPOINT", "http://localhost:9000")
MINIO_ROOT_USER = os.environ.get("MINIO_ROOT_USER", "minioadmin")
MINIO_ROOT_PASSWORD = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin_mvp_2026")
MINIO_BUCKET = os.environ.get("MINIO_BUCKET", "evidence")
MINIO_REGION = os.environ.get("MINIO_REGION", "us-east-1")

# Shared data directory & internal worker auth
DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
WORKER_API_TOKEN = os.environ.get("WORKER_API_TOKEN", "mvp-internal-worker-token-2026-local-only")

# Demo mode
DEMO_MODE = os.environ.get("DEMO_MODE", "true").lower() in ("1", "true", "yes")
DEMO_SHOW_TOTP_HELPER = os.environ.get("DEMO_SHOW_TOTP_HELPER", "true").lower() in ("1", "true", "yes")

# Outside debug, refuse to start on a demo secret (published in the repository) or an unfilled template value.
if not DEBUG and not TESTING:
    _secrets = {
        "DJANGO_SECRET_KEY": SECRET_KEY,
        "POSTGRES_PASSWORD": DATABASES["default"]["PASSWORD"],
        "MINIO_ROOT_USER": MINIO_ROOT_USER,
        "MINIO_ROOT_PASSWORD": MINIO_ROOT_PASSWORD,
        "WORKER_API_TOKEN": WORKER_API_TOKEN,
    }
    _unsafe = [
        name
        for name, value in _secrets.items()
        if not value or "mvp-" in value or "_mvp_" in value or value == "minioadmin" or value.startswith("REMPLACER")
    ]
    if _unsafe:
        raise ImproperlyConfigured(
            f"Secrets de démonstration ou non remplis en production : {', '.join(_unsafe)}. "
            "Définissez-les dans .env.prod."
        )

# Privacy & retention durations (days)
RETENTION_DAYS_DEFAULT = int(os.environ.get("RETENTION_DAYS_DEFAULT", "30"))
RETENTION_DAYS_REJECTED = int(os.environ.get("RETENTION_DAYS_REJECTED", "7"))
RETENTION_DAYS_VALIDATED = int(os.environ.get("RETENTION_DAYS_VALIDATED", "90"))

# Notices of infringement: who issues them, and the server that e-mails them (none by default).
CITATION_ISSUER = os.environ.get("CITATION_ISSUER", "Siraba, surveillance routière")
CITATION_CONTACT = os.environ.get("CITATION_CONTACT", "")
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "true").lower() in ("1", "true", "yes")
EMAIL_TIMEOUT = 10
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "ne-pas-repondre@siraba.local")

VIDEO_UPLOAD_MAX_MB = int(os.environ.get("VIDEO_UPLOAD_MAX_MB", "500"))
# The worker reports every 15 s: past this silence it is considered stopped.
VIDEO_JOB_STALE_SECONDS = int(os.environ.get("VIDEO_JOB_STALE_SECONDS", "90"))
VIDEO_JOB_MAX_ATTEMPTS = int(os.environ.get("VIDEO_JOB_MAX_ATTEMPTS", "3"))

# Supervision / QA thresholds
SUPERVISION_CONFIDENCE_THRESHOLD = float(os.environ.get("SUPERVISION_CONFIDENCE_THRESHOLD", "0.75"))
SUPERVISION_OCR_THRESHOLD = float(os.environ.get("SUPERVISION_OCR_THRESHOLD", "0.70"))
SUPERVISION_QA_SAMPLE_RATE = float(os.environ.get("SUPERVISION_QA_SAMPLE_RATE", "0.15"))

# Structured JSON logging
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "json": {
            "()": "config.logging_formatter.JsonFormatter",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "json",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": "INFO",
    },
    "loggers": {
        "django.request": {
            "handlers": ["console"],
            "level": "WARNING",
            "propagate": False,
        },
    },
}
