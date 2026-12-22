from __future__ import annotations

import hashlib
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError


class EvidenceUploader:
    """
    Uploads evidence files to MinIO with SHA-256 checksum metadata and S3 Object Lock (GOVERNANCE).
    """

    def __init__(self):
        self.endpoint = os.environ.get("MINIO_ENDPOINT", "http://minio:9000")
        self.access_key = os.environ.get("MINIO_ROOT_USER", "minioadmin")
        self.secret_key = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin_mvp_2026")
        self.bucket = os.environ.get("MINIO_BUCKET", "evidence")
        self.region = os.environ.get("MINIO_REGION", "us-east-1")
        self.retention_days = int(os.environ.get("RETENTION_DAYS_DEFAULT", "30"))
        self.client = boto3.client(
            "s3",
            endpoint_url=self.endpoint,
            aws_access_key_id=self.access_key,
            aws_secret_access_key=self.secret_key,
            region_name=self.region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def ensure_bucket(self) -> None:
        try:
            self.client.head_bucket(Bucket=self.bucket)
        except ClientError:
            self.client.create_bucket(Bucket=self.bucket, ObjectLockEnabledForBucket=True)

    def upload_bytes(
        self,
        data: bytes,
        object_key: str,
        content_type: str,
        kind: str,
    ) -> Dict[str, object]:
        sha256_hex = hashlib.sha256(data).hexdigest()
        retain_until = datetime.now(timezone.utc) + timedelta(days=self.retention_days)
        self.client.put_object(
            Bucket=self.bucket,
            Key=object_key,
            Body=data,
            ContentType=content_type,
            ObjectLockMode="GOVERNANCE",
            ObjectLockRetainUntilDate=retain_until,
            Metadata={"sha256": sha256_hex, "evidence_kind": kind},
        )
        return {
            "kind": kind,
            "bucket": self.bucket,
            "object_key": object_key,
            "content_type": content_type,
            "size_bytes": len(data),
            "sha256": sha256_hex,
            "object_lock_mode": "GOVERNANCE",
            "retain_until": retain_until.isoformat(),
        }

    def upload_file(self, path: Path, object_key: str, content_type: str, kind: str) -> Dict[str, object]:
        return self.upload_bytes(path.read_bytes(), object_key=object_key, content_type=content_type, kind=kind)
