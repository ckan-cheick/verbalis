from django.core.management.base import BaseCommand
from django.utils import timezone

from audit.services import record_audit
from dossiers.minio_client import delete_object_if_unlocked
from dossiers.models import Dossier


class Command(BaseCommand):
    help = "Contrôle de la durée de conservation (vie privée) et purge des preuves expirées non verrouillées."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Lister sans supprimer.")

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        now = timezone.now()
        expired = Dossier.objects.prefetch_related("evidence_files").filter(expires_at__lt=now)
        count = expired.count()
        purged = 0
        blocked_worm = 0

        for dossier in expired:
            for ev in dossier.evidence_files.all():
                if dry_run:
                    self.stdout.write(f"[DRY-RUN] Expired: {dossier.reference} -> {ev.object_key}")
                    continue
                if delete_object_if_unlocked(ev.bucket, ev.object_key):
                    purged += 1
                else:
                    blocked_worm += 1

        record_audit(
            action="RETENTION_PURGE",
            actor=None,
            actor_username_override="retention-job",
            actor_role_override="SYSTEM",
            target_type="RETENTION",
            target_id=now.isoformat(),
            reason=f"Exécution politique de rétention (dry_run={dry_run}, dossiers_expirés={count}, purgés={purged}, bloqués_worm={blocked_worm})",
            metadata={"dry_run": dry_run, "expired_dossiers": count, "purged_objects": purged, "blocked_worm": blocked_worm},
        )
        self.stdout.write(
            self.style.SUCCESS(f"Rétention OK: {count} dossiers expirés, {purged} purgés, {blocked_worm} protégés WORM.")
        )
