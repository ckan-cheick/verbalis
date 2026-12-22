from django.apps import AppConfig
from django.db import connection
from django.db.models.signals import post_migrate

TRIGGER_SQL = """
CREATE OR REPLACE FUNCTION prevent_auditlog_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'AuditLog is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_auditlog_immutable ON audit_auditlog;
CREATE TRIGGER trg_auditlog_immutable
BEFORE UPDATE OR DELETE ON audit_auditlog
FOR EACH ROW EXECUTE FUNCTION prevent_auditlog_mutation();
"""


def install_audit_trigger(sender, **kwargs):
    if connection.vendor != "postgresql":
        return
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT to_regclass('public.audit_auditlog');"
        )
        if cursor.fetchone()[0] is not None:
            cursor.execute(TRIGGER_SQL)


class AuditConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "audit"
    verbose_name = "Journal d'audit chaîné (Ajout seul)"

    def ready(self):
        post_migrate.connect(install_audit_trigger, sender=self)
