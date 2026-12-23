from datetime import timedelta
from pathlib import Path

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from audit.services import record_audit
from dossiers.minio_client import delete_object_if_unlocked
from dossiers.models import Dossier, VideoJob
from dossiers.retention import align_evidence_lock


class Command(BaseCommand):
    help = (
        "Politique de conservation : aligne les verrous sur les décisions, puis supprime les preuves "
        "expirées, les vidéos annotées et les vidéos envoyées dont la durée de garde est passée."
    )

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Lister sans rien modifier.")

    def handle(self, *args, **options):
        self.dry_run = options["dry_run"]
        now = timezone.now()
        counts = {
            "locks_failed": self._align_locks(now),
            **self._purge_dossiers(now),
            **self._purge_videos(now),
            "deleted_setup_images": self._purge_setup_images(now),
        }
        record_audit(
            action="RETENTION_PURGE",
            actor=None,
            actor_username_override="retention-job",
            actor_role_override="SYSTEM",
            target_type="RETENTION",
            target_id=now.isoformat(),
            reason=(
                f"Exécution politique de rétention (dry_run={self.dry_run}, "
                f"dossiers_expirés={counts['expired_dossiers']}, purgés={counts['purged_objects']}, "
                f"bloqués_worm={counts['blocked_worm']}, vidéos_supprimées={counts['deleted_videos']})"
            ),
            metadata={"dry_run": self.dry_run, **counts},
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"Rétention OK: {counts['expired_dossiers']} dossiers expirés, "
                f"{counts['purged_objects']} fichiers purgés, {counts['blocked_worm']} protégés WORM, "
                f"{counts['deleted_videos']} vidéos supprimées, {counts['locks_failed']} verrous à revoir."
            )
        )

    def _align_locks(self, now) -> int:
        """Catch up on the decisions whose locks could not be moved at the time."""
        if self.dry_run:
            return 0
        decided = Dossier.objects.prefetch_related("evidence_files").filter(
            status__in=[Dossier.Status.VALIDATED, Dossier.Status.REJECTED],
            evidence_purged_at__isnull=True,
            expires_at__gt=now,
        )
        return sum(not align_evidence_lock(dossier) for dossier in decided.iterator(chunk_size=200))

    def _purge_dossiers(self, now) -> dict[str, int]:
        expired = Dossier.objects.prefetch_related("evidence_files").filter(
            expires_at__lt=now, evidence_purged_at__isnull=True
        )
        counts = {"expired_dossiers": 0, "purged_objects": 0, "blocked_worm": 0}
        for dossier in expired.iterator(chunk_size=200):
            counts["expired_dossiers"] += 1
            complete = True
            for evidence in dossier.evidence_files.all():
                if self.dry_run:
                    self.stdout.write(f"[DRY-RUN] Expiré : {dossier.reference} -> {evidence.object_key}")
                elif self._delete(evidence.bucket, evidence.object_key):
                    counts["purged_objects"] += 1
                else:
                    counts["blocked_worm"] += 1
                    complete = False
            if complete and not self.dry_run:
                dossier.evidence_purged_at = now
                dossier.save(update_fields=["evidence_purged_at"])
        return counts

    def _purge_videos(self, now) -> dict[str, int]:
        """The uploaded videos and their annotated copies show every road user, not only the reported one."""
        uploads = (settings.DATA_DIR / "videos" / "uploads").resolve()
        ended = VideoJob.objects.filter(
            status__in=[VideoJob.Status.COMPLETED, VideoJob.Status.FAILED],
            completed_at__lt=now - timedelta(days=settings.RETENTION_DAYS_DEFAULT),
        )
        deleted = 0
        for job in ended.exclude(annotated_video_key=""):
            if self.dry_run:
                self.stdout.write(f"[DRY-RUN] Vidéo annotée : {job.annotated_video_key}")
            elif self._delete(settings.MINIO_BUCKET, job.annotated_video_key):
                job.annotated_video_key = ""
                job.save(update_fields=["annotated_video_key"])
                deleted += 1
        # The test videos sit next to this folder and stay.
        for job in ended.filter(video_path__contains="/uploads/"):
            source = Path(job.video_path).resolve()
            if source.parent != uploads:
                continue
            if self.dry_run:
                self.stdout.write(f"[DRY-RUN] Vidéo envoyée : {source.name}")
                continue
            existed = source.exists()
            source.unlink(missing_ok=True)
            job.video_path = ""
            job.save(update_fields=["video_path"])
            deleted += existed
        return {"deleted_videos": deleted}

    def _purge_setup_images(self, now) -> int:
        """The pictures taken to set up a red light show passers-by too."""
        limit = (now - timedelta(days=settings.RETENTION_DAYS_REJECTED)).timestamp()
        old = [p for p in (settings.DATA_DIR / "live").glob("*.calibration.jpg") if p.stat().st_mtime < limit]
        for path in old:
            if self.dry_run:
                self.stdout.write(f"[DRY-RUN] Image de réglage : {path.name}")
            else:
                path.unlink(missing_ok=True)
        return 0 if self.dry_run else len(old)

    def _delete(self, bucket: str, key: str) -> bool:
        try:
            return delete_object_if_unlocked(bucket, key)
        except (BotoCoreError, ClientError) as exc:
            self.stderr.write(f"Suppression impossible de {key} : {exc}")
            return False
